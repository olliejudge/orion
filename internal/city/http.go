package city

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
)

// Routes, under Prefix. See docs/city/feed.md.
const (
	Prefix = "/api/city/"

	pingEvery  = 20 * time.Second
	maxStreams = 256
)

// Handler serves the city API. The server calls ServeCity after its Host
// check, for every path under Prefix, saying whether the request already
// carries Orion's own token (owner), and how to check an Origin.
type Handler struct {
	Feed *Feed
	Auth *Auth

	streams atomic.Int64
}

// Request is what the server knows about a request.
type Request struct {
	Owner    bool              // it carries Orion's token
	OriginOK func(string) bool // the server's Origin check
}

func noStore(w http.ResponseWriter) {
	w.Header().Set("Cache-Control", "no-store")
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	noStore(w)
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, code int, msg string) {
	writeJSON(w, code, map[string]string{"error": msg})
}

// ServeCity routes one request.
func (h *Handler) ServeCity(w http.ResponseWriter, r *http.Request, req Request) {
	path := strings.TrimPrefix(r.URL.Path, strings.TrimSuffix(Prefix, "/"))
	get := r.Method == http.MethodGet || r.Method == http.MethodHead
	// A browser sends Origin on cross-origin requests and on every POST.
	// Only Orion's own origins may use the session cookie.
	originOK := func() bool {
		o := r.Header.Get("Origin")
		return o == "" || req.OriginOK(o)
	}
	switch {
	case path == "/public/snapshot" && get:
		writeJSON(w, http.StatusOK, h.Feed.Snapshot(false))
	case path == "/public/stream" && get:
		h.stream(w, r, false, nil)
	case (path == "/private/snapshot" || path == "/private/stream") && get:
		if !originOK() {
			writeErr(w, http.StatusForbidden, "forbidden origin")
			return
		}
		sid := sessionID(r)
		if !req.Owner && !h.Auth.Valid(sid) {
			writeErr(w, http.StatusUnauthorized, "log in first")
			return
		}
		if path == "/private/snapshot" {
			writeJSON(w, http.StatusOK, h.Feed.Snapshot(true))
			return
		}
		var still func() bool
		if !req.Owner {
			still = func() bool { return h.Auth.Valid(sid) }
		}
		h.stream(w, r, true, still)
	case path == "/session" && get:
		writeJSON(w, http.StatusOK, map[string]bool{
			"private":       req.Owner || h.Auth.Valid(sessionID(r)),
			"loginEnabled":  h.Auth.HasPassword(),
			"reportEnabled": h.Auth.HasReporters(),
			// The star map at /stars takes Orion's token only, not a city login.
			"starMap": req.Owner,
		})
	case path == "/login" && r.Method == http.MethodPost:
		if !originOK() {
			writeErr(w, http.StatusForbidden, "forbidden origin")
			return
		}
		h.login(w, r)
	case path == "/logout" && r.Method == http.MethodPost:
		if !originOK() {
			writeErr(w, http.StatusForbidden, "forbidden origin")
			return
		}
		h.Auth.Logout(sessionID(r))
		setSession(w, r, "", -1)
		noStore(w)
		w.WriteHeader(http.StatusNoContent)
	case path == "/report" && r.Method == http.MethodPost:
		h.report(w, r)
	case path == "/public/snapshot" || path == "/public/stream" || path == "/private/snapshot" ||
		path == "/private/stream" || path == "/session" || path == "/login" || path == "/logout" || path == "/report":
		writeErr(w, http.StatusMethodNotAllowed, "method not allowed")
	default:
		writeErr(w, http.StatusNotFound, "not found")
	}
}

func sessionID(r *http.Request) string {
	c, err := r.Cookie(SessionCookie)
	if err != nil {
		return ""
	}
	return c.Value
}

// secure reports whether the browser reached us over https (directly, or
// through a TLS-terminating proxy such as tailscale serve).
func secure(r *http.Request) bool {
	return r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https") ||
		strings.HasPrefix(r.Header.Get("Origin"), "https://")
}

func setSession(w http.ResponseWriter, r *http.Request, sid string, maxAge int) {
	http.SetCookie(w, &http.Cookie{
		Name: SessionCookie, Value: sid, Path: strings.TrimSuffix(Prefix, "/"), MaxAge: maxAge,
		HttpOnly: true, Secure: secure(r), SameSite: http.SameSiteStrictMode,
	})
}

func (h *Handler) login(w http.ResponseWriter, r *http.Request) {
	if !h.Auth.HasPassword() {
		writeErr(w, http.StatusServiceUnavailable, "no city password is set on this server")
		return
	}
	var body struct {
		Password string `json:"password"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 4096)).Decode(&body); err != nil {
		writeErr(w, http.StatusBadRequest, `send {"password": "..."}`)
		return
	}
	sid, err := h.Auth.Login(body.Password)
	switch {
	case errors.Is(err, errRateLimited):
		w.Header().Set("Retry-After", "60")
		writeErr(w, http.StatusTooManyRequests, err.Error())
	case err != nil:
		writeErr(w, http.StatusUnauthorized, "wrong password")
	default:
		setSession(w, r, sid, int(sessionTTL/time.Second))
		noStore(w)
		w.WriteHeader(http.StatusNoContent)
	}
}

func (h *Handler) report(w http.ResponseWriter, r *http.Request) {
	tok, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	name, valid := h.Auth.Reporter(strings.TrimSpace(tok))
	if !ok || !valid {
		writeErr(w, http.StatusUnauthorized, "bad or missing reporter token")
		return
	}
	var rep Report
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxReportBytes))
	if err := dec.Decode(&rep); err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			writeErr(w, http.StatusRequestEntityTooLarge, "report too large")
			return
		}
		writeErr(w, http.StatusBadRequest, "report is not JSON: "+clip(err.Error(), 200))
		return
	}
	if err := h.Feed.Report(rep, name); err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	noStore(w)
	w.WriteHeader(http.StatusNoContent)
}

// stream sends Server-Sent Events: a snapshot, then deltas, with a comment
// line as a heartbeat. If the subscriber is dropped for falling behind, it
// gets a fresh snapshot. still, if set, is checked at each heartbeat and
// ends the stream when it turns false (a session that logged out).
func (h *Handler) stream(w http.ResponseWriter, r *http.Request, private bool, still func() bool) {
	fl, ok := w.(http.Flusher)
	if !ok {
		writeErr(w, http.StatusInternalServerError, "streaming unsupported")
		return
	}
	if h.streams.Add(1) > maxStreams {
		h.streams.Add(-1)
		writeErr(w, http.StatusServiceUnavailable, "too many streams")
		return
	}
	defer h.streams.Add(-1)
	noStore(w)
	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)
	ctx := r.Context()
	rc := http.NewResponseController(w)
	write := func(event string, msg Message) bool {
		_ = rc.SetWriteDeadline(time.Now().Add(10 * time.Second))
		var b strings.Builder
		if event != "" {
			b.WriteString("event: " + event + "\nid: " + strconv.FormatUint(msg.Seq, 10) + "\ndata: ")
			b.Write(msg.Data)
			b.WriteString("\n\n")
		} else {
			b.WriteString(": ping\n\n")
		}
		if _, err := io.WriteString(w, b.String()); err != nil {
			return false
		}
		fl.Flush()
		return true
	}
	if _, err := io.WriteString(w, "retry: 3000\n\n"); err != nil {
		return
	}
	ping := time.NewTicker(pingEvery)
	defer ping.Stop()
	for ctx.Err() == nil {
		snap, ch, cancel := h.Feed.Subscribe(private)
		if !write("snapshot", snap) {
			cancel()
			return
		}
		done := func() bool {
			defer cancel()
			for {
				select {
				case <-ctx.Done():
					return true
				case msg, ok := <-ch:
					if !ok {
						return false
					}
					if !write("delta", msg) {
						return true
					}
				case <-ping.C:
					if still != nil && !still() {
						return true
					}
					if !write("", Message{}) {
						return true
					}
				}
			}
		}()
		if done {
			return
		}
		select { // the feed stopped or dropped us: don't spin
		case <-ctx.Done():
			return
		case <-time.After(200 * time.Millisecond):
		}
	}
}

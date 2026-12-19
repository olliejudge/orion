// Package server serves the embedded UI and streams model patches over a
// WebSocket, guarded by a token and Host/Origin checks. The city page and
// the built UI's files need no token (see publicFile); every route that
// carries data does.
package server

import (
	"context"
	"crypto/subtle"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	"net/url"
	"os"
	"path"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/olliejudge/orion/internal/city"
	"github.com/olliejudge/orion/internal/model"
	"github.com/olliejudge/orion/internal/version"
)

// cookiePrefix + PORT names the auth cookie. Browsers scope cookies by host,
// not port, so a per-port name stops a second orion on a fallback port from
// overwriting the first one's cookie.
const cookiePrefix = "orion_t_"

// cookieMaxAge keeps the auth cookie across browser restarts (Chrome caps
// cookie lifetimes at 400 days), so a bookmarked http://127.0.0.1:PORT/
// keeps working while the token is stable.
const cookieMaxAge = 400 * 24 * 60 * 60

// VitePort is the Vite dev server's port. With Options.Dev the browser page
// comes from there and Vite proxies /ws to us, so its origin is allowed too.
const VitePort = 5173

// builtinFallback is served when Assets has neither index.html nor fallback.html.
const builtinFallback = `<!doctype html><meta charset="utf-8"><title>orion</title>` +
	`<p>The orion UI is not built. Run <code>make web</code> and rebuild.</p>`

// Source is what the server streams: a snapshot plus a patch subscription.
type Source interface {
	Snapshot() model.Snapshot
	Subscribe() (<-chan model.Patch, func())
}

// Options configures Start. Port 0 picks any free port. Dev serves only /ws
// (Vite serves the UI on VitePort and proxies /ws). Assets is the built UI;
// when it has no index.html, its fallback.html (or a built-in page) is served.
// Token is the auth token (see LoadToken); empty means a random one per run.
// AllowHosts are extra hostnames (see CheckAllowHost) that the Host check
// accepts on any port, and the Origin check on the scheme's default port,
// besides loopback, e.g. a tailnet name a reverse proxy forwards. The token is
// still required for everything but the city page and the UI's files (see
// publicFile). City, if set, serves /api/city/ (see internal/city):
// its public routes need no token, and its private ones take either Orion's
// token or a city login.
type Options struct {
	Port       int
	Dev        bool
	Assets     fs.FS
	Token      string
	AllowHosts []string
	City       *city.Handler
}

// Server is a running orion HTTP server.
type Server struct {
	URL string // http://127.0.0.1:PORT/?t=TOKEN

	ctx      context.Context
	src      Source
	opt      Options
	port     string
	token    string
	cookie   string // cookiePrefix + port
	hasUI    bool
	fallback []byte
	http     *http.Server
	done     chan struct{}
	err      error

	mu      sync.Mutex
	closing bool
	conns   sync.WaitGroup
}

// Start listens on 127.0.0.1 (with port fallback) and serves until ctx is done.
func Start(ctx context.Context, src Source, opt Options) (*Server, error) {
	hosts := make([]string, len(opt.AllowHosts))
	for i, h := range opt.AllowHosts {
		var err error
		if hosts[i], err = CheckAllowHost(h); err != nil {
			return nil, err
		}
	}
	opt.AllowHosts = hosts
	ln, err := openListener(opt.Port)
	if err != nil {
		return nil, err
	}
	tok := opt.Token
	if tok == "" {
		if tok, err = newToken(); err != nil {
			_ = ln.Close()
			return nil, err
		}
	}
	s := &Server{
		ctx:   ctx,
		src:   src,
		opt:   opt,
		port:  strconv.Itoa(ln.Addr().(*net.TCPAddr).Port),
		token: tok,
		done:  make(chan struct{}),
	}
	s.cookie = cookiePrefix + s.port
	s.URL = "http://127.0.0.1:" + s.port + "/?t=" + s.token
	s.hasUI, s.fallback = inspectAssets(opt.Assets)
	s.http = &http.Server{
		Handler:           s,
		ReadHeaderTimeout: 10 * time.Second,
		BaseContext:       func(net.Listener) context.Context { return ctx },
	}
	go func() {
		err := s.http.Serve(ln)
		if errors.Is(err, http.ErrServerClosed) {
			err = nil
		}
		s.err = err
		s.markClosing()
		close(s.done)
	}()
	go func() {
		<-ctx.Done()
		s.markClosing()
		sctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = s.http.Shutdown(sctx)
	}()
	return s, nil
}

// systemdSocket is the socket systemd passed this process, if any (see
// inherited; fd 3 per sd_listen_fds(3)). Tests replace it.
var systemdSocket = func() (net.Listener, bool, error) {
	return inherited(os.Getenv, os.Unsetenv, os.Getpid(), 3)
}

// openListener uses the socket systemd passed (see systemdSocket), which must
// be on `port` unless port is 0, and otherwise binds 127.0.0.1:port (see
// listen). An error about the passed socket is returned as is: falling back
// to binding a port would defeat systemd holding it.
func openListener(port int) (net.Listener, error) {
	ln, ok, err := systemdSocket()
	if err != nil {
		return nil, err
	}
	if !ok {
		return listen(port)
	}
	if got := ln.Addr().(*net.TCPAddr).Port; port != 0 && port != got {
		_ = ln.Close()
		return nil, fmt.Errorf("--port %d does not match the systemd socket's port %d", port, got)
	}
	return ln, nil
}

// Wait blocks until the server has stopped and every WebSocket has closed.
func (s *Server) Wait() error {
	<-s.done
	s.conns.Wait()
	return s.err
}

func (s *Server) markClosing() {
	s.mu.Lock()
	s.closing = true
	s.mu.Unlock()
}

func inspectAssets(a fs.FS) (bool, []byte) {
	if a != nil {
		if _, err := fs.Stat(a, "index.html"); err == nil {
			return true, nil
		}
		if b, err := fs.ReadFile(a, "fallback.html"); err == nil {
			return false, b
		}
	}
	return false, []byte(builtinFallback)
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if r.URL.Path == "/healthz" {
		s.serveHealth(w, r)
		return
	}
	if !s.loopback(r.Host) && !s.allowed(r.Host) {
		http.Error(w, "forbidden host", http.StatusForbidden)
		return
	}
	if strings.HasPrefix(r.URL.Path, city.Prefix) {
		if s.opt.City == nil {
			// The feed is off: its routes do not exist, token or not.
			w.Header().Set("Cache-Control", "no-store")
			http.Error(w, "the city feed is off: run orion with --city", http.StatusNotFound)
			return
		}
		s.opt.City.ServeCity(w, r, city.Request{Owner: s.authorized(r), OriginOK: s.originOK})
		return
	}
	// A tokenised link to one of the UI's pages (the city at /, the star map
	// at /stars) swaps the token for a cookie and lands on that page.
	if (r.URL.Path == "/" || r.URL.Path == "/stars") && s.validToken(r.URL.Query().Get("t")) {
		http.SetCookie(w, &http.Cookie{
			Name: s.cookie, Value: s.token, Path: "/", MaxAge: cookieMaxAge,
			HttpOnly: true, SameSite: http.SameSiteStrictMode,
		})
		http.Redirect(w, r, r.URL.Path, http.StatusFound)
		return
	}
	if s.publicFile(r) {
		s.serveStatic(w, r)
		return
	}
	if !s.authorized(r) {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	switch {
	case r.URL.Path == "/ws":
		s.serveWS(w, r)
	case s.opt.Dev:
		http.Error(w, "orion --dev: the UI is served by the Vite dev server", http.StatusNotFound)
	default:
		s.serveStatic(w, r)
	}
}

// forwardHeaders are set by reverse proxies (tailscale serve among them),
// whose clients may claim a loopback Host.
var forwardHeaders = []string{"X-Forwarded-For", "X-Forwarded-Host", "Forwarded", "Tailscale-User-Login"}

// serveHealth answers GET /healthz without a token, for supervisors checking
// that orion is up: 200 and "orion VERSION". Start runs after the engine has
// built its first snapshot, so a server that answers has state to serve. Only
// a loopback Host is accepted, and no proxied request, so a page on another
// origin or a client behind a proxy cannot probe it.
func (s *Server) serveHealth(w http.ResponseWriter, r *http.Request) {
	for _, hdr := range forwardHeaders {
		if r.Header.Get(hdr) != "" {
			http.Error(w, "forbidden host", http.StatusForbidden)
			return
		}
	}
	if !s.loopback(r.Host) {
		http.Error(w, "forbidden host", http.StatusForbidden)
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	_, _ = io.WriteString(w, "orion "+version.Version+"\n")
}

// publicFile reports whether r may be answered without Orion's token: a GET
// or HEAD for the city page at / or for one of the built UI's own files
// (scripts, styles, icons). They are this repository's front end and carry
// no data: the city reads its data from /api/city/, whose public routes are
// redacted, and the star map from /ws, which needs the token. Every other
// path stays behind the token, the star map's page at /stars and the other
// routes the UI's index.html answers for among them. In Dev the UI comes
// from Vite, so nothing here is public.
func (s *Server) publicFile(r *http.Request) bool {
	if s.opt.Dev || (r.Method != http.MethodGet && r.Method != http.MethodHead) {
		return false
	}
	if r.URL.Path == "/" {
		return true
	}
	if !s.hasUI {
		return false
	}
	name := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
	if name == "index.html" || !fs.ValidPath(name) {
		return false
	}
	for _, part := range strings.Split(name, "/") {
		if strings.HasPrefix(part, ".") {
			return false
		}
	}
	fi, err := fs.Stat(s.opt.Assets, name)
	return err == nil && fi.Mode().IsRegular()
}

func (s *Server) validToken(t string) bool {
	return t != "" && subtle.ConstantTimeCompare([]byte(t), []byte(s.token)) == 1
}

func (s *Server) authorized(r *http.Request) bool {
	if s.validToken(r.URL.Query().Get("t")) {
		return true
	}
	c, err := r.Cookie(s.cookie)
	return err == nil && s.validToken(c.Value)
}

// loopback reports whether hostport is 127.0.0.1:PORT or localhost:PORT, or
// (Dev only) the same hosts on VitePort.
func (s *Server) loopback(hostport string) bool {
	h, p, err := net.SplitHostPort(hostport)
	if err != nil || (h != "127.0.0.1" && h != "localhost") {
		return false
	}
	return p == s.port || (s.opt.Dev && p == strconv.Itoa(VitePort))
}

// allowed reports whether hostport's host, with any port or none, is one of
// Options.AllowHosts. Hostnames are case-insensitive and may end in a dot.
func (s *Server) allowed(hostport string) bool {
	h := hostport
	if host, _, err := net.SplitHostPort(hostport); err == nil {
		h = host
	}
	h = strings.TrimSuffix(strings.ToLower(h), ".")
	for _, a := range s.opt.AllowHosts {
		if h == a {
			return true
		}
	}
	return false
}

// originOK accepts a bare http origin on a loopback host, or an http or https
// origin (a proxy such as tailscale serve may add TLS) on an allowed host's
// default port. Cookies are not port-isolated, so another app on the same
// name at another port must not be able to open /ws with orion's cookie.
func (s *Server) originOK(origin string) bool {
	u, err := url.Parse(origin)
	if err != nil || u.Path != "" || u.RawQuery != "" || u.User != nil {
		return false
	}
	allowed := u.Port() == "" && s.allowed(u.Host)
	switch u.Scheme {
	case "http":
		return s.loopback(u.Host) || allowed
	case "https":
		return allowed
	}
	return false
}

// CheckAllowHost validates an --allow-host value and returns it lowercased:
// an exact hostname or IPv4 address, without scheme, port or wildcard.
func CheckAllowHost(h string) (string, error) {
	h = strings.ToLower(h)
	if h == "" || len(h) > 253 || strings.HasPrefix(h, ".") || strings.HasSuffix(h, ".") || strings.Contains(h, "..") {
		return "", fmt.Errorf("%q is not a hostname", h)
	}
	for _, label := range strings.Split(h, ".") {
		if len(label) > 63 || strings.HasPrefix(label, "-") || strings.HasSuffix(label, "-") {
			return "", fmt.Errorf("%q is not a hostname", h)
		}
		for _, c := range label {
			if (c < 'a' || c > 'z') && (c < '0' || c > '9') && c != '-' {
				return "", fmt.Errorf("%q is not a hostname: give an exact name, without scheme, port or wildcard", h)
			}
		}
	}
	return h, nil
}

func (s *Server) serveStatic(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if !s.hasUI {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		_, _ = w.Write(s.fallback)
		return
	}
	name := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")
	if name == "" {
		name = "index.html"
	}
	if fi, err := fs.Stat(s.opt.Assets, name); err != nil || fi.IsDir() {
		if path.Ext(name) != "" {
			http.NotFound(w, r)
			return
		}
		name = "index.html" // SPA route
	}
	http.ServeFileFS(w, r, s.opt.Assets, name)
}

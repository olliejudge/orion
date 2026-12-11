package server

import (
	"context"
	"net/http"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"

	"github.com/olliejudge/orion/internal/version"
	"github.com/olliejudge/orion/internal/view"
)

const writeTimeout = 10 * time.Second

func (s *Server) serveWS(w http.ResponseWriter, r *http.Request) {
	if !s.originOK(r.Header.Get("Origin")) {
		http.Error(w, "forbidden origin", http.StatusForbidden)
		return
	}
	s.mu.Lock()
	if s.closing {
		s.mu.Unlock()
		http.Error(w, "shutting down", http.StatusServiceUnavailable)
		return
	}
	s.conns.Add(1)
	s.mu.Unlock()
	defer s.conns.Done()

	// Origin was verified above against the exact loopback host:port or an
	// allowed host; the library's own same-host check would reject Vite's
	// origin in --dev, and a proxy's https origin.
	//
	// Compression shrinks a snapshot's repetitive JSON several times over,
	// which matters over a slow link (a tailnet, say). No context takeover:
	// connections are long-lived but written to rarely, so a per-connection
	// 32 KB window and flate writer would mostly sit idle.
	c, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		InsecureSkipVerify: true,
		CompressionMode:    websocket.CompressionNoContextTakeover,
	})
	if err != nil {
		return
	}
	defer func() { _ = c.CloseNow() }()
	c.SetReadLimit(readLimit)
	// ?summary=1: the client lays out a summarized view and opens folders as
	// it needs them (see internal/view). Without it, the full state, for
	// pages loaded from an older orion.
	var v *view.View
	if r.URL.Query().Get("summary") == "1" {
		v = view.New(0)
	}
	s.stream(c, v)
}

// readLimit bounds one client message: an open request lists folder paths,
// and the client sends them in batches well under this.
const readLimit = 256 << 10

// clientMsg is a message from the client: {"type":"resync"}, or
// {"type":"open","paths":[...]} in summary mode.
type clientMsg struct {
	Type  string   `json:"type"`
	Paths []string `json:"paths,omitempty"`
}

// stream sends a snapshot, then every newer patch, until the client goes away
// or the server shuts down. {"type":"resync"} from the client, or the source
// dropping our subscription, triggers a fresh snapshot. With a View, the
// client gets its summarized projection instead, and {"type":"open"} opens
// folders in it.
func (s *Server) stream(c *websocket.Conn, v *view.View) {
	resync := make(chan struct{}, 1)
	opens := make(chan []string, 16)
	gone := make(chan struct{})
	defer func() { <-gone }() // runs after stopRead: Wait also covers the reader
	readCtx, stopRead := context.WithCancel(context.Background())
	defer stopRead()
	go func() {
		defer close(gone)
		for {
			var m clientMsg
			if err := wsjson.Read(readCtx, c, &m); err != nil {
				return
			}
			switch {
			case m.Type == "resync":
				select {
				case resync <- struct{}{}:
				default:
				}
			case m.Type == "open" && v != nil && len(m.Paths) > 0:
				select {
				case opens <- m.Paths:
				case <-readCtx.Done():
					return
				}
			}
		}
	}()

	ch, unsub := s.src.Subscribe()
	defer func() { unsub() }()
	last, err := s.sendSnapshot(c, v)
	if err != nil {
		return
	}
	for {
		select {
		case <-s.ctx.Done():
			_ = c.Close(websocket.StatusGoingAway, "orion is shutting down")
			return
		case <-gone:
			return
		case <-resync:
			if last, err = s.sendSnapshot(c, v); err != nil {
				return
			}
		case paths := <-opens:
			if p, ok := v.Open(paths); ok {
				if err := write(c, p); err != nil {
					return
				}
			}
		case p, ok := <-ch:
			if !ok { // dropped as a slow subscriber: start over
				unsub()
				ch, unsub = s.src.Subscribe()
				if last, err = s.sendSnapshot(c, v); err != nil {
					return
				}
				continue
			}
			if p.Seq <= last {
				continue // already covered by the snapshot we sent
			}
			last = p.Seq
			if v != nil {
				var send bool
				if p, send = v.Patch(p); !send {
					continue
				}
			}
			if err := write(c, p); err != nil {
				return
			}
		}
	}
}

// sendSnapshot sends the source's snapshot (through v, when set) and
// returns the source seq it covers.
func (s *Server) sendSnapshot(c *websocket.Conn, v *view.View) (uint64, error) {
	snap := s.src.Snapshot()
	snap.Version = version.Version
	last := snap.Seq
	if v != nil {
		snap = v.Snapshot(snap)
	}
	return last, write(c, snap)
}

func write(c *websocket.Conn, v any) error {
	ctx, cancel := context.WithTimeout(context.Background(), writeTimeout)
	defer cancel()
	return wsjson.Write(ctx, c, v)
}

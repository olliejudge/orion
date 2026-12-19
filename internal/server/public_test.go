package server

import (
	"net/http"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/olliejudge/orion/internal/city"
)

// The city page and the built UI's files answer without Orion's token, so a
// phone on the tailnet can open the public city; every route with data, and
// the star map's page, still needs the token.

func TestCityPageAndAssetsNeedNoToken(t *testing.T) {
	h := startServer(t, Options{Assets: uiFS, AllowHosts: []string{"box.tailnet.test"}})
	for _, host := range []string{h.host, "box.tailnet.test"} {
		onHost := func(r *http.Request) { r.Host = host }
		for path, body := range map[string]string{
			"/":               "<h1>orion app</h1>",
			"/?shot=x":        "<h1>orion app</h1>",
			"/assets/app.js":  "console.log(1)",
			"/assets/app.css": "body{}",
			"/favicon.svg":    "<svg/>",
		} {
			r := h.get(t, path, "", onHost)
			if r.StatusCode != http.StatusOK || r.Body != body {
				t.Errorf("Host %s GET %s without token: %d %q, want 200 %q", host, path, r.StatusCode, r.Body, body)
			}
			if len(r.Cookies) != 0 {
				t.Errorf("Host %s GET %s without token set cookies %v", host, path, r.Cookies)
			}
		}
	}
}

func TestStarMapAndDataStayBehindToken(t *testing.T) {
	h := startServer(t, Options{Assets: uiFS, City: cityHandler(t), AllowHosts: []string{"box.tailnet.test"}})
	onBox := func(r *http.Request) { r.Host = "box.tailnet.test" }
	for _, path := range []string{
		"/stars",
		"/stars/",
		"/stars?t=wrong",
		"/ws",
		"/index.html",
		"/some/deep/link",
		"/.gitkeep",
		"/assets/missing.js",
	} {
		if r := h.get(t, path, "", onBox); r.StatusCode != http.StatusForbidden {
			t.Errorf("GET %s without token: %d, want 403", path, r.StatusCode)
		}
	}
	// Only GET and HEAD are public.
	req, err := http.NewRequest(http.MethodPost, h.base+"/", http.NoBody)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusForbidden {
		t.Errorf("POST / without token: %d, want 403", resp.StatusCode)
	}
	// The token still opens all of it, by cookie and by query.
	if r := h.get(t, "/stars", h.token, onBox); r.StatusCode != http.StatusOK {
		t.Errorf("GET /stars with the cookie: %d", r.StatusCode)
	}
	if r := h.get(t, "/stars?t="+h.token, "", onBox); r.StatusCode != http.StatusFound {
		t.Errorf("GET /stars?t=TOKEN: %d, want 302", r.StatusCode)
	}
}

func TestPublicPagesStillCheckHost(t *testing.T) {
	h := startServer(t, Options{Assets: uiFS, AllowHosts: []string{"box.tailnet.test"}})
	for _, host := range []string{"evil.example", "evil.example:" + h.port, "127.0.0.1:1", "attacker.localhost:" + h.port} {
		for _, path := range []string{"/", "/assets/app.js", "/favicon.svg"} {
			if r := h.get(t, path, "", func(r *http.Request) { r.Host = host }); r.StatusCode != http.StatusForbidden {
				t.Errorf("Host %q GET %s: %d, want 403", host, path, r.StatusCode)
			}
		}
	}
}

func TestUnbuiltUIServesOnlyItsFallbackPublicly(t *testing.T) {
	h := startServer(t, Options{Assets: fstest.MapFS{"fallback.html": {Data: []byte("<p>run make web</p>")}}})
	if r := h.get(t, "/", "", nil); r.StatusCode != http.StatusOK || r.Body != "<p>run make web</p>" {
		t.Errorf("GET / without token, UI not built: %d %q", r.StatusCode, r.Body)
	}
	if r := h.get(t, "/fallback.html", "", nil); r.StatusCode != http.StatusForbidden {
		t.Errorf("GET /fallback.html without token: %d, want 403", r.StatusCode)
	}
}

func TestDevModeServesNothingPublicly(t *testing.T) {
	h := startServer(t, Options{Dev: true, Assets: uiFS})
	for _, path := range []string{"/", "/assets/app.js"} {
		if r := h.get(t, path, "", nil); r.StatusCode != http.StatusForbidden {
			t.Errorf("dev GET %s without token: %d, want 403", path, r.StatusCode)
		}
	}
}

// A phone on the tailnet opens the public city at https://NAME/ (tailscale
// serve terminates TLS and forwards to Orion over http), logs in, and gets a
// Secure session cookie that opens the private view but not the star map.
func TestCityLoginThroughHTTPSProxy(t *testing.T) {
	const pw = "a long enough password"
	auth, err := city.LoadAuth(city.SecretSource{Env: city.PasswordEnv}, city.SecretSource{}, func(k string) string {
		if k == city.PasswordEnv {
			return pw
		}
		return ""
	})
	if err != nil {
		t.Fatal(err)
	}
	h := startServer(t, Options{Assets: uiFS, City: &city.Handler{Feed: city.New(city.Options{}), Auth: auth}, AllowHosts: []string{"box.tailnet.test"}})
	proxied := func(r *http.Request) {
		r.Host = "box.tailnet.test"
		r.Header.Set("X-Forwarded-For", "100.64.0.2")
		r.Header.Set("Tailscale-User-Login", "someone@example.test")
	}
	if r := h.get(t, "/", "", proxied); r.StatusCode != http.StatusOK {
		t.Fatalf("city page through the proxy: %d", r.StatusCode)
	}
	req, err := http.NewRequest(http.MethodPost, h.base+"/api/city/login", strings.NewReader(`{"password":"`+pw+`"}`))
	if err != nil {
		t.Fatal(err)
	}
	proxied(req)
	req.Header.Set("Origin", "https://box.tailnet.test")
	req.Header.Set("Content-Type", "application/json")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	_ = resp.Body.Close()
	var sess *http.Cookie
	for _, c := range resp.Cookies() {
		if c.Name == city.SessionCookie {
			sess = c
		}
	}
	if resp.StatusCode != http.StatusNoContent || sess == nil || !sess.Secure || !sess.HttpOnly {
		t.Fatalf("login through the proxy: %d cookie %+v, want 204 and a Secure HttpOnly session", resp.StatusCode, sess)
	}
	withSession := func(r *http.Request) {
		proxied(r)
		r.AddCookie(&http.Cookie{Name: city.SessionCookie, Value: sess.Value})
	}
	if r := h.get(t, "/api/city/session", "", withSession); !strings.Contains(r.Body, `"private":true`) || !strings.Contains(r.Body, `"starMap":false`) {
		t.Errorf("session after login: %d %s", r.StatusCode, r.Body)
	}
	if r := h.get(t, "/api/city/private/snapshot", "", withSession); r.StatusCode != http.StatusOK {
		t.Errorf("private snapshot with the session: %d", r.StatusCode)
	}
	if r := h.get(t, "/stars", "", withSession); r.StatusCode != http.StatusForbidden {
		t.Errorf("star map with only a city session: %d, want 403", r.StatusCode)
	}
}

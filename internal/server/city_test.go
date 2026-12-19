package server

import (
	"net/http"
	"strings"
	"testing"

	"github.com/olliejudge/orion/internal/city"
)

func cityHandler(t *testing.T) *city.Handler {
	t.Helper()
	auth, err := city.LoadAuth(city.SecretSource{}, city.SecretSource{}, func(string) string { return "" })
	if err != nil {
		t.Fatal(err)
	}
	return &city.Handler{Feed: city.New(city.Options{}), Auth: auth}
}

func TestCityPublicNeedsNoTokenButAllowedHost(t *testing.T) {
	h := startServer(t, Options{Assets: uiFS, City: cityHandler(t), AllowHosts: []string{"box.tailnet.test"}})
	if r := h.get(t, "/api/city/public/snapshot", "", nil); r.StatusCode != 200 {
		t.Errorf("public snapshot without token: %d", r.StatusCode)
	}
	if r := h.get(t, "/api/city/public/snapshot", "", func(r *http.Request) { r.Host = "box.tailnet.test" }); r.StatusCode != 200 {
		t.Errorf("public snapshot on an allowed host: %d", r.StatusCode)
	}
	if r := h.get(t, "/api/city/public/snapshot", "", func(r *http.Request) { r.Host = "evil.example" }); r.StatusCode != 403 {
		t.Errorf("public snapshot on a foreign host: %d", r.StatusCode)
	}
	if r := h.get(t, "/api/city/private/snapshot", "", nil); r.StatusCode != 401 {
		t.Errorf("private snapshot without token or login: %d", r.StatusCode)
	}
	if r := h.get(t, "/api/city/private/snapshot", h.token, nil); r.StatusCode != 200 {
		t.Errorf("private snapshot with Orion's token: %d", r.StatusCode)
	}
	// The city page opens on the allowed host without the token; the star map does not.
	onBox := func(r *http.Request) { r.Host = "box.tailnet.test" }
	if r := h.get(t, "/", "", onBox); r.StatusCode != 200 || r.Body != "<h1>orion app</h1>" {
		t.Errorf("city page on an allowed host without token: %d %q", r.StatusCode, r.Body)
	}
	if r := h.get(t, "/stars", "", onBox); r.StatusCode != 403 {
		t.Errorf("star map on an allowed host without token: %d", r.StatusCode)
	}
}

func TestCitySessionSaysWhetherTheStarMapOpens(t *testing.T) {
	h := startServer(t, Options{Assets: uiFS, City: cityHandler(t)})
	if r := h.get(t, "/api/city/session", "", nil); r.StatusCode != 200 || !strings.Contains(r.Body, `"starMap":false`) {
		t.Errorf("session without token: %d %s", r.StatusCode, r.Body)
	}
	if r := h.get(t, "/api/city/session", h.token, nil); r.StatusCode != 200 || !strings.Contains(r.Body, `"starMap":true`) {
		t.Errorf("session with Orion's token: %d %s", r.StatusCode, r.Body)
	}
}

func TestNoCityWithoutOption(t *testing.T) {
	h := startServer(t, Options{Assets: uiFS})
	for _, cookie := range []string{"", h.token} {
		r := h.get(t, "/api/city/session", cookie, nil)
		if r.StatusCode != http.StatusNotFound || r.Header.Get("Cache-Control") != "no-store" {
			t.Errorf("city route with the feed off (token %v): %d, want 404", cookie != "", r.StatusCode)
		}
	}
	if r := h.get(t, "/api/city/session", "", func(r *http.Request) { r.Host = "evil.example" }); r.StatusCode != 403 {
		t.Errorf("city route with the feed off on a foreign host: %d, want 403", r.StatusCode)
	}
}

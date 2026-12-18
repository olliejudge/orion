package server

import (
	"net/http"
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
	// The map itself still needs the token.
	if r := h.get(t, "/", "", nil); r.StatusCode != 403 {
		t.Errorf("map without token: %d", r.StatusCode)
	}
}

func TestNoCityWithoutOption(t *testing.T) {
	h := startServer(t, Options{Assets: uiFS})
	if r := h.get(t, "/api/city/public/snapshot", "", nil); r.StatusCode != 403 {
		t.Errorf("city route with the feed off: %d, want 403", r.StatusCode)
	}
}

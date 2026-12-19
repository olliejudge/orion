package city

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

const (
	testPassword = "correct-horse-battery"
	sharedToken  = "0123456789abcdef0123456789abcdef"
	atticToken   = "fedcba9876543210fedcba9876543210"
)

func testHandler(t *testing.T, owner bool) (*Handler, *httptest.Server) {
	t.Helper()
	dir := t.TempDir()
	tokens := filepath.Join(dir, "tokens")
	if err := os.WriteFile(tokens, []byte("# reporters\n"+sharedToken+"\nattic "+atticToken+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	auth, err := LoadAuth(SecretSource{Env: "PW"}, SecretSource{File: tokens},
		func(k string) string { return map[string]string{"PW": testPassword}[k] })
	if err != nil {
		t.Fatal(err)
	}
	h := &Handler{Feed: New(Options{}), Auth: auth}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h.ServeCity(w, r, Request{Owner: owner, OriginOK: func(o string) bool { return o == "http://good.test" }})
	}))
	t.Cleanup(srv.Close)
	return h, srv
}

// res is a fully read response.
type res struct {
	StatusCode int
	Header     http.Header
	Body       *bytes.Reader
	cookies    []*http.Cookie
}

func (r res) Cookies() []*http.Cookie { return r.cookies }

func do(t *testing.T, method, url, body string, hdr map[string]string) res {
	t.Helper()
	req, err := http.NewRequest(method, url, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	for k, v := range hdr {
		req.Header.Set(k, v)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }()
	b, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatal(err)
	}
	return res{StatusCode: resp.StatusCode, Header: resp.Header, Body: bytes.NewReader(b), cookies: resp.Cookies()}
}

func reportBody(t *testing.T, name string) string {
	t.Helper()
	r := simpleReport(name, "working", time.Now().UnixMilli())
	r.Workspaces[0].Agents[0].Task = mk("pushed-task")
	b, err := json.Marshal(r)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestReportEndpoint(t *testing.T) {
	h, srv := testHandler(t, false)
	u := srv.URL + Prefix + "report"
	for _, tc := range []struct {
		name, auth string
		want       int
	}{
		{"none", "", 401},
		{"wrong", "Bearer " + strings.Repeat("x", 32), 401},
		{"not bearer", sharedToken, 401},
		{"shared", "Bearer " + sharedToken, 204},
	} {
		if got := do(t, "POST", u, reportBody(t, "harbour"), map[string]string{"Authorization": tc.auth}).StatusCode; got != tc.want {
			t.Errorf("%s: status %d, want %d", tc.name, got, tc.want)
		}
	}
	// A per-machine token names the machine, whatever the report says.
	if got := do(t, "POST", u, reportBody(t, "harbour"), map[string]string{"Authorization": "Bearer " + atticToken}).StatusCode; got != 204 {
		t.Fatalf("attic token: %d", got)
	}
	names := map[string]bool{}
	for _, m := range h.Feed.Snapshot(false).Machines {
		names[m.Name] = true
	}
	if !names["attic"] || !names["harbour"] || len(names) != 2 {
		t.Errorf("machines = %v", names)
	}
	if got := do(t, "POST", u, "{not json", map[string]string{"Authorization": "Bearer " + sharedToken}).StatusCode; got != 400 {
		t.Errorf("bad json: %d", got)
	}
	if got := do(t, "GET", u, "", nil).StatusCode; got != 405 {
		t.Errorf("GET report: %d", got)
	}
}

func TestPrivateNeedsLogin(t *testing.T) {
	_, srv := testHandler(t, false)
	base := srv.URL + Prefix
	do(t, "POST", base+"report", reportBody(t, "harbour"), map[string]string{"Authorization": "Bearer " + sharedToken})

	resp := do(t, "GET", base+"public/snapshot", "", nil)
	var pub Snapshot
	if err := json.NewDecoder(resp.Body).Decode(&pub); err != nil || resp.StatusCode != 200 || pub.View != ViewPublic || len(pub.Agents) != 1 {
		t.Fatalf("public snapshot: %d %v %+v", resp.StatusCode, err, pub)
	}
	if resp.Header.Get("Cache-Control") != "no-store" {
		t.Error("public snapshot is cacheable")
	}
	for _, p := range []string{"private/snapshot", "private/stream"} {
		if got := do(t, "GET", base+p, "", nil).StatusCode; got != 401 {
			t.Errorf("%s without login: %d", p, got)
		}
	}
	if got := do(t, "POST", base+"login", `{"password":"nope"}`, nil).StatusCode; got != 401 {
		t.Errorf("wrong password: %d", got)
	}
	if got := do(t, "POST", base+"login", `{"password":"`+testPassword+`"}`, map[string]string{"Origin": "http://evil.test"}).StatusCode; got != 403 {
		t.Errorf("cross-origin login: %d", got)
	}
	resp = do(t, "POST", base+"login", `{"password":"`+testPassword+`"}`, map[string]string{"Origin": "http://good.test", "X-Forwarded-Proto": "https"})
	if resp.StatusCode != 204 {
		t.Fatalf("login: %d", resp.StatusCode)
	}
	var cookie *http.Cookie
	for _, c := range resp.Cookies() {
		if c.Name == SessionCookie {
			cookie = c
		}
	}
	if cookie == nil || !cookie.HttpOnly || !cookie.Secure || cookie.SameSite != http.SameSiteStrictMode || cookie.Path != "/api/city" {
		t.Fatalf("session cookie = %+v", cookie)
	}
	withCookie := map[string]string{"Cookie": SessionCookie + "=" + cookie.Value}
	resp = do(t, "GET", base+"private/snapshot", "", withCookie)
	var priv Snapshot
	if err := json.NewDecoder(resp.Body).Decode(&priv); err != nil || priv.View != ViewPrivate || priv.Agents[0].Private == nil ||
		priv.Agents[0].Private.Task != mk("pushed-task") {
		t.Fatalf("private snapshot: %v %+v", err, priv.Agents)
	}
	evil := map[string]string{"Cookie": withCookie["Cookie"], "Origin": "http://evil.test"}
	if got := do(t, "GET", base+"private/snapshot", "", evil).StatusCode; got != 403 {
		t.Errorf("cross-origin private read: %d", got)
	}
	if got := do(t, "POST", base+"logout", "", withCookie).StatusCode; got != 204 {
		t.Errorf("logout: %d", got)
	}
	if got := do(t, "GET", base+"private/snapshot", "", withCookie).StatusCode; got != 401 {
		t.Errorf("after logout: %d", got)
	}
}

func TestOwnerTokenOpensPrivate(t *testing.T) {
	_, srv := testHandler(t, true)
	if got := do(t, "GET", srv.URL+Prefix+"private/snapshot", "", nil).StatusCode; got != 200 {
		t.Errorf("owner private snapshot: %d", got)
	}
	resp := do(t, "GET", srv.URL+Prefix+"session", "", nil)
	var s map[string]bool
	_ = json.NewDecoder(resp.Body).Decode(&s)
	if !s["private"] || !s["loginEnabled"] || !s["reportEnabled"] {
		t.Errorf("session = %v", s)
	}
}

func TestLoginRateLimit(t *testing.T) {
	_, srv := testHandler(t, false)
	for range loginFails {
		do(t, "POST", srv.URL+Prefix+"login", `{"password":"nope"}`, nil)
	}
	if got := do(t, "POST", srv.URL+Prefix+"login", `{"password":"`+testPassword+`"}`, nil).StatusCode; got != 429 {
		t.Errorf("login after %d failures: %d, want 429", loginFails, got)
	}
}

func TestPublicStream(t *testing.T) {
	h, srv := testHandler(t, false)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, "GET", srv.URL+Prefix+"public/stream", nil)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = resp.Body.Close() }()
	if ct := resp.Header.Get("Content-Type"); !strings.HasPrefix(ct, "text/event-stream") {
		t.Fatalf("content type %q", ct)
	}
	sc := bufio.NewScanner(resp.Body)
	sc.Buffer(nil, 1<<20)
	var events []string
	reported := false
	for sc.Scan() && len(events) < 2 {
		line := sc.Text()
		if ev, ok := strings.CutPrefix(line, "event: "); ok {
			events = append(events, ev)
		}
		if data, ok := strings.CutPrefix(line, "data: "); ok {
			if strings.Contains(data, marker) || strings.Contains(data, `"private"`) {
				t.Errorf("public stream leaks: %.200s", data)
			}
			if !reported {
				reported = true
				_ = h.Feed.Report(simpleReport("harbour", "working", 0), "")
			}
		}
	}
	if strings.Join(events, ",") != "snapshot,delta" {
		t.Errorf("events = %v", events)
	}
}

func TestLoadAuthRejectsWeakSecrets(t *testing.T) {
	dir := t.TempDir()
	open := filepath.Join(dir, "open")
	if err := os.WriteFile(open, []byte(sharedToken), 0o644); err != nil {
		t.Fatal(err)
	}
	none := func(string) string { return "" }
	if _, err := LoadAuth(SecretSource{}, SecretSource{File: open}, none); err == nil {
		t.Error("a world-readable token file was accepted")
	}
	short := filepath.Join(dir, "short")
	if err := os.WriteFile(short, []byte("tooshort\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadAuth(SecretSource{}, SecretSource{File: short}, none); err == nil {
		t.Error("a short token was accepted")
	}
	if _, err := LoadAuth(SecretSource{Env: "P"}, SecretSource{}, func(string) string { return "short" }); err == nil {
		t.Error("a short password was accepted")
	}
	// The systemd credentials directory is used when no file is named.
	if err := os.WriteFile(filepath.Join(dir, PasswordCredential), []byte(testPassword+"\n"), 0o400); err != nil {
		t.Fatal(err)
	}
	a, err := LoadAuth(SecretSource{Credential: PasswordCredential}, SecretSource{},
		func(k string) string { return map[string]string{"CREDENTIALS_DIRECTORY": dir}[k] })
	if err != nil || !a.HasPassword() || a.HasReporters() {
		t.Errorf("credential: %v %v", err, a)
	}
	if _, err := a.Login(testPassword); err != nil {
		t.Errorf("login with the credential's password (newline trimmed): %v", err)
	}
}

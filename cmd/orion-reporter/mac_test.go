package main

import (
	"bytes"
	"context"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/olliejudge/orion/internal/city"
)

// These tests cover the reporter on a Mac: where it finds Orca, what it
// reports when Orca is closed, and how it rides out an unreachable server.
// The fixtures in testdata/mac are shaped like a Mac's `orca --json` output.

func noEnv(string) string { return "" }

func TestOrcaUserData(t *testing.T) {
	for _, tc := range []struct {
		goos, home string
		env        map[string]string
		want       string
	}{
		{"darwin", "/Users/test", nil, "/Users/test/Library/Application Support/orca"},
		{"darwin", "/Users/test", map[string]string{"XDG_CONFIG_HOME": "/x"}, "/Users/test/Library/Application Support/orca"},
		{"darwin", "/Users/test", map[string]string{"ORCA_USER_DATA_PATH": "/custom"}, "/custom"},
		{"linux", "/home/test", nil, "/home/test/.config/orca"},
		{"linux", "/home/test", map[string]string{"XDG_CONFIG_HOME": "/x"}, "/x/orca"},
	} {
		getenv := func(k string) string { return tc.env[k] }
		if got := orcaUserData(tc.goos, tc.home, getenv); got != tc.want {
			t.Errorf("orcaUserData(%s, %v) = %q, want %q", tc.goos, tc.env, got, tc.want)
		}
	}
}

func TestOrcaCandidatesDarwin(t *testing.T) {
	got := orcaCandidates("darwin", "/Users/test", noEnv)
	want := []string{
		"/Users/test/Library/Application Support/orca/cli/bin/orca",
		"/usr/local/bin/orca",
		"/opt/homebrew/bin/orca",
		"/Applications/Orca.app/Contents/Resources/bin/orca",
		"/Users/test/Applications/Orca.app/Contents/Resources/bin/orca",
	}
	if strings.Join(got, "\n") != strings.Join(want, "\n") {
		t.Fatalf("candidates:\n%s\nwant:\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
}

// macHome makes a home directory laid out like a Mac with Orca installed:
// the CLI shim in ~/Library/Application Support/orca/cli/bin.
func macHome(t *testing.T) (home, cli string) {
	t.Helper()
	home = t.TempDir()
	dir := filepath.Join(home, "Library", "Application Support", "orca", "cli", "bin")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	cli = filepath.Join(dir, "orca")
	if err := os.WriteFile(cli, []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	return home, cli
}

func TestFindOrcaDarwin(t *testing.T) {
	home, cli := macHome(t)
	notOnPath := func(string) (string, error) { return "", exec.ErrNotFound }
	onPath := func(string) (string, error) { return "/somewhere/orca", nil }

	// Under launchd, PATH has no orca: the shim in Application Support is used.
	if got := findOrca("", "darwin", home, noEnv, notOnPath, isExecutable); got != cli {
		t.Errorf("launchd PATH: got %q, want %q", got, cli)
	}
	// orca on PATH wins over the candidates; --orca wins over both.
	if got := findOrca("", "darwin", home, noEnv, onPath, isExecutable); got != "/somewhere/orca" {
		t.Errorf("on PATH: got %q", got)
	}
	if got := findOrca("/flag/orca", "darwin", home, noEnv, onPath, isExecutable); got != "/flag/orca" {
		t.Errorf("--orca: got %q", got)
	}
	// A shim that is not executable does not count.
	if err := os.Chmod(cli, 0o644); err != nil {
		t.Fatal(err)
	}
	only := func(p string) bool { return p == cli && isExecutable(p) }
	if got := findOrca("", "darwin", home, noEnv, notOnPath, only); got != "orca" {
		t.Errorf("not executable: got %q, want the bare name", got)
	}
	// No Orca at all: the bare name, so the error says the CLI is missing.
	if got := findOrca("", "darwin", t.TempDir(), noEnv, notOnPath, func(string) bool { return false }); got != "orca" {
		t.Errorf("no orca: got %q", got)
	}
}

// fakeServer is an Orion that records the reports it accepts.
type fakeServer struct {
	*httptest.Server
	mu      sync.Mutex
	token   string
	reports []city.Report
	fail    int // answer this many requests with 503 first
}

func newFakeServer(t *testing.T, token string) *fakeServer {
	f := &fakeServer{token: token}
	f.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		defer f.mu.Unlock()
		if r.URL.Path != city.Prefix+"report" || r.Method != http.MethodPost {
			http.NotFound(w, r)
			return
		}
		if r.Header.Get("Authorization") != "Bearer "+f.token {
			http.Error(w, "bad token", http.StatusUnauthorized)
			return
		}
		if f.fail > 0 {
			f.fail--
			http.Error(w, "down", http.StatusServiceUnavailable)
			return
		}
		var rep city.Report
		if err := json.NewDecoder(r.Body).Decode(&rep); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		f.reports = append(f.reports, rep)
		w.WriteHeader(http.StatusNoContent)
	}))
	t.Cleanup(f.Close)
	return f
}

func (f *fakeServer) got() []city.Report {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]city.Report(nil), f.reports...)
}

func fakeOrca(t *testing.T) string {
	t.Helper()
	p, err := filepath.Abs(filepath.Join("testdata", "mac", "orca"))
	if err != nil {
		t.Fatal(err)
	}
	return p
}

func tokenFile(t *testing.T, token string) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), "token")
	if err := os.WriteFile(p, []byte(token+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	return p
}

func runOnce(t *testing.T, args ...string) (code int, stderr string) {
	t.Helper()
	// Never read the stores of the machine the tests run on.
	if os.Getenv("ORCA_USER_DATA_PATH") == "" {
		t.Setenv("ORCA_USER_DATA_PATH", t.TempDir())
	}
	var out, errb bytes.Buffer
	code = run(append(args, "--once"), &out, &errb)
	return code, errb.String()
}

func TestOnceFromMacOrca(t *testing.T) {
	srv := newFakeServer(t, "tok")
	code, stderr := runOnce(t, "--url", srv.URL, "--token-file", tokenFile(t, "tok"), "--orca", fakeOrca(t))
	if code != 0 {
		t.Fatalf("exit %d: %s", code, stderr)
	}
	reps := srv.got()
	if len(reps) != 1 {
		t.Fatalf("%d reports, want 1", len(reps))
	}
	r := reps[0]
	if r.Machine.Name != "test-mac" || r.Machine.Platform != "darwin" {
		t.Errorf("machine = %+v", r.Machine)
	}
	if len(r.Workspaces) != 2 { // the archived one is left out
		t.Fatalf("%d workspaces, want 2", len(r.Workspaces))
	}
	if n := len(r.Workspaces[0].Agents); n != 1 {
		t.Errorf("%d agents, want 1", n)
	}
	if len(r.Bots) != 1 || len(r.Peers) != 1 {
		t.Errorf("bots %d peers %d, want 1 and 1", len(r.Bots), len(r.Peers))
	}
}

// macOrcaData makes Orca's stores in a Mac-shaped home, from SQL per store.
func macOrcaData(t *testing.T, sql map[string]string) string {
	t.Helper()
	if _, err := exec.LookPath("sqlite3"); err != nil {
		t.Skip("no sqlite3 CLI")
	}
	dir := orcaUserData("darwin", filepath.Join(t.TempDir(), "Users", "test"), func(string) string { return "" })
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	for file, q := range sql {
		if b, err := exec.Command("sqlite3", filepath.Join(dir, file), q).CombinedOutput(); err != nil {
			t.Fatalf("%s: %v: %s", file, err, b)
		}
	}
	return dir
}

const macOrchestration = `
create table runs (id text, coordinator_orca_session_id text);
create table dispatch_contexts (id text, run_id text, assignee_handle text, assignee_orca_session_id text, creator_orca_session_id text, status text, progress_note text, created_at text);
create table worker_dispatches (dispatch_id text, state text);
create table messages (id text, type text, from_handle text, to_handle text, subject text, payload text, reply_to text, created_at text);
insert into dispatch_contexts values ('ctx_1','run_1','structworker_1','s-1',null,'dispatched','reading the docs',datetime('now'));
insert into worker_dispatches values ('ctx_1','ready');`

func TestOnceReadsMacStores(t *testing.T) {
	dir := macOrcaData(t, map[string]string{"orchestration.db": macOrchestration})
	srv := newFakeServer(t, "mac-store-token")
	code, stderr := runOnce(t, "--url", srv.URL, "--token-file", tokenFile(t, "mac-store-token"), "--orca", fakeOrca(t), "--orca-data", dir)
	if code != 0 || stderr != "" {
		t.Fatalf("exit %d: %q", code, stderr)
	}
	reps := srv.got()
	if len(reps) != 1 {
		t.Fatalf("%d reports", len(reps))
	}
	if a := reps[0].Workspaces[0].Agents[0]; a.Status != "reading the docs" {
		t.Errorf("agent = %+v, want the dispatch's progress note as its status", a)
	}
}

func TestOnceWithBrokenMacStores(t *testing.T) {
	dir := macOrcaData(t, map[string]string{
		"orchestration.db": macOrchestration,
		"bot-items.sqlite": "create table items (renamed text);",
	})
	if err := os.WriteFile(filepath.Join(dir, "agent-session-domain.db"), []byte("not a database"), 0o600); err != nil {
		t.Fatal(err)
	}
	srv := newFakeServer(t, "tok")
	code, stderr := runOnce(t, "--url", srv.URL, "--token-file", tokenFile(t, "tok"), "--orca", fakeOrca(t), "--orca-data", dir)
	if code != 0 {
		t.Fatalf("exit %d: %s", code, stderr)
	}
	if !strings.Contains(stderr, "unreadable") {
		t.Errorf("stderr does not say what is missing: %q", stderr)
	}
	reps := srv.got()
	if len(reps) != 1 || len(reps[0].Workspaces) != 2 {
		t.Fatalf("reports = %+v, want one with every workspace", reps)
	}
	if a := reps[0].Workspaces[0].Agents[0]; a.Status != "reading the docs" {
		t.Errorf("agent = %+v: the readable store was dropped too", a)
	}
}

func TestOnceWhileOrcaIsClosed(t *testing.T) {
	t.Setenv("ORCA_FAKE_STATE", "down")
	srv := newFakeServer(t, "tok")
	code, stderr := runOnce(t, "--url", srv.URL, "--token-file", tokenFile(t, "tok"), "--orca", fakeOrca(t), "--name", "test-mac")
	if code != 0 {
		t.Fatalf("exit %d: %s", code, stderr)
	}
	if !strings.Contains(stderr, "Orca is not running") {
		t.Errorf("stderr does not say Orca is closed: %q", stderr)
	}
	reps := srv.got()
	if len(reps) != 1 {
		t.Fatalf("%d reports, want 1", len(reps))
	}
	r := reps[0]
	if r.Machine.Name != "test-mac" || r.Machine.Platform != runtime.GOOS {
		t.Errorf("machine = %+v", r.Machine)
	}
	if len(r.Workspaces) != 0 {
		t.Errorf("%d workspaces while Orca is closed, want 0", len(r.Workspaces))
	}
}

func TestOnceWithoutOrcaInstalled(t *testing.T) {
	srv := newFakeServer(t, "tok")
	missing := filepath.Join(t.TempDir(), "orca")
	code, stderr := runOnce(t, "--url", srv.URL, "--token-file", tokenFile(t, "tok"), "--orca", missing)
	if code != 0 {
		t.Fatalf("exit %d: %s", code, stderr)
	}
	reps := srv.got()
	if len(reps) != 1 || reps[0].Machine.Name == "" || len(reps[0].Workspaces) != 0 {
		t.Fatalf("reports = %+v, want one named machine with no workspaces", reps)
	}
}

// Orca closing after a report keeps the machine's name and bots, so the
// city does not show a second, renamed machine.
func TestIdleKeepsLastName(t *testing.T) {
	var sent []city.Report
	r := &reporter{
		collect: func(ctx context.Context) (city.Report, error) {
			return city.Collector{Orca: fakeOrca(t), Data: "-", Interval: time.Second}.Collect(ctx)
		},
		send:     func(_ context.Context, rep city.Report) error { sent = append(sent, rep); return nil },
		platform: "darwin",
		interval: time.Second,
		hostname: func() (string, error) { return "wrong.local", nil },
	}
	ctx := context.Background()
	for _, state := range []string{"running", "down"} {
		t.Setenv("ORCA_FAKE_STATE", state)
		if status, failed := r.step(ctx); failed {
			t.Fatalf("%s: %s", state, status)
		}
	}
	idle := sent[1]
	if idle.Machine.Name != "test-mac" || len(idle.Bots) != 1 || len(idle.Workspaces) != 0 {
		t.Errorf("idle report = %+v", idle)
	}
}

func TestIdleFallsBackToHostname(t *testing.T) {
	r := &reporter{platform: "darwin", interval: 5 * time.Second, hostname: func() (string, error) { return "test-mac.local", nil }}
	rep := r.idle(time.Unix(100, 0))
	if rep.Machine.Name != "test-mac" || rep.IntervalSec != 5 || rep.SentAt != 100000 {
		t.Errorf("idle = %+v", rep)
	}
	if err := rep.Validate(); err != nil {
		t.Errorf("idle report invalid: %v", err)
	}
}

func TestOrcaDown(t *testing.T) {
	for _, tc := range []struct {
		err  error
		want bool
	}{
		{exec.ErrNotFound, true},
		{&os.PathError{Op: "fork/exec", Path: "/x/orca", Err: os.ErrNotExist}, true},
		{errors.New(`host list: orca answered an error: {"code":"runtime_unavailable","message":"Orca is not running"}`), true},
		{errors.New("worktree ps: not Orca JSON: unexpected end"), false},
		{errors.New(`orca answered an error: {"code":"runtime_timeout"}`), false},
	} {
		if got := orcaDown(tc.err); got != tc.want {
			t.Errorf("orcaDown(%v) = %v, want %v", tc.err, got, tc.want)
		}
	}
}

func TestBackoff(t *testing.T) {
	for n, want := range map[int]time.Duration{1: 5 * time.Second, 2: 10 * time.Second, 3: 20 * time.Second, 4: 40 * time.Second, 5: time.Minute, 30: time.Minute} {
		got := backoff(5*time.Second, n)
		if got < want || got > want+want/10 {
			t.Errorf("backoff(5s, %d) = %s, want %s plus at most 10%%", n, got, want)
		}
	}
}

func TestSlept(t *testing.T) {
	start := time.Now()
	wall := start.Round(0)
	if slept(start, wall, start.Add(3*time.Second)) {
		t.Error("3 s awake counted as sleep")
	}
	// An hour of wall time that the monotonic clock did not see: the
	// machine slept.
	if !slept(start, wall.Add(-time.Hour), start.Add(time.Second)) {
		t.Error("an hour asleep not noticed")
	}
}

// The loop keeps going through a server that is down, logs that once, and
// logs again when reports get through.
func TestRunRidesOutUnreachableServer(t *testing.T) {
	srv := newFakeServer(t, "tok")
	srv.fail = 3
	var logMu sync.Mutex
	var logs []string
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	s := &sender{client: srv.Client(), endpoint: srv.URL + city.Prefix + "report", token: func(context.Context) (string, error) { return "tok", nil }}
	resets := 0
	r := &reporter{
		collect: func(ctx context.Context) (city.Report, error) {
			return city.Collector{Orca: fakeOrca(t), Data: "-", Interval: 10 * time.Millisecond}.Collect(ctx)
		},
		send: func(ctx context.Context, rep city.Report) error {
			err := s.send(ctx, rep)
			if err == nil && len(srv.got()) >= 2 {
				cancel()
			}
			return err
		},
		interval: 10 * time.Millisecond,
		logf: func(f string, a ...any) {
			logMu.Lock()
			defer logMu.Unlock()
			logs = append(logs, fmt.Sprintf(f, a...))
		},
		reset: func() { resets++ },
	}
	done := make(chan struct{})
	go func() { r.run(ctx); close(done) }()
	select {
	case <-done:
	case <-time.After(20 * time.Second):
		t.Fatal("loop did not get through")
	}
	logMu.Lock()
	defer logMu.Unlock()
	if len(logs) != 2 || logs[1] != "reporting again" {
		t.Errorf("logs = %q, want one failure line then reporting again", logs)
	}
	if resets != 3 {
		t.Errorf("%d connection resets, want one per failure (3)", resets)
	}
}

// A refused token is read again, so one rotated in the Keychain is used
// without a restart.
func TestSenderRereadsRefusedToken(t *testing.T) {
	srv := newFakeServer(t, "new")
	reads := 0
	current := "old"
	s := &sender{client: srv.Client(), endpoint: srv.URL + city.Prefix + "report", token: func(context.Context) (string, error) {
		reads++
		return current, nil
	}}
	rep := (&reporter{name: "test-mac", interval: time.Second}).idle(time.Now())
	if err := s.send(context.Background(), rep); err == nil {
		t.Fatal("old token accepted")
	}
	current = "new"
	if err := s.send(context.Background(), rep); err != nil {
		t.Fatalf("after rotation: %v", err)
	}
	if err := s.send(context.Background(), rep); err != nil {
		t.Fatal(err)
	}
	if reads != 2 {
		t.Errorf("token read %d times, want 2", reads)
	}
}

func TestKeychainFlagExcludesTokenFile(t *testing.T) {
	var out, errb bytes.Buffer
	if code := run([]string{"--url", "http://x", "--token-keychain", "s", "--token-file", "f"}, &out, &errb); code != 2 {
		t.Errorf("exit %d, want 2: %s", code, errb.String())
	}
}

// A darwin build break is caught on Linux too.
func TestCrossCompileDarwin(t *testing.T) {
	if testing.Short() {
		t.Skip("builds the reporter twice")
	}
	gobin, err := exec.LookPath("go")
	if err != nil {
		t.Skip("no go command")
	}
	for _, arch := range []string{"arm64", "amd64"} {
		cmd := exec.Command(gobin, "build", "-o", filepath.Join(t.TempDir(), "orion-reporter"), ".")
		cmd.Env = append(os.Environ(), "GOOS=darwin", "GOARCH="+arch, "CGO_ENABLED=0")
		var buf bytes.Buffer
		cmd.Stdout, cmd.Stderr = io.Discard, &buf
		if err := cmd.Run(); err != nil {
			t.Errorf("darwin/%s build: %v\n%s", arch, err, buf.String())
		}
	}
}

// The launchd agent the install script renders is a well-formed plist
// that runs the installed binary with flags the reporter knows.
func TestLaunchdPlist(t *testing.T) {
	sh, err := exec.LookPath("sh")
	if err != nil {
		t.Skip("no sh")
	}
	cmd := exec.Command(sh, filepath.Join("..", "..", "scripts", "macos", "install-reporter.sh"),
		"--print-plist", "--url", "https://box.example.ts.net/?a=1&b=2", "--name", "test-mac", "--orca", "/Applications/Orca.app/x/orca")
	cmd.Env = append(os.Environ(), "HOME=/Users/test")
	out, err := cmd.Output()
	if err != nil {
		t.Fatalf("render: %v", err)
	}
	for _, field := range []string{"@ARGS@", "@LABEL@", "@LOG@"} {
		if bytes.Contains(out, []byte(field)) {
			t.Fatalf("%s left unfilled", field)
		}
	}
	// The strings of the plist, in order: label, then the arguments.
	dec := xml.NewDecoder(bytes.NewReader(out))
	var strs []string
	for {
		tok, err := dec.Token()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			t.Fatalf("not XML: %v\n%s", err, out)
		}
		if se, ok := tok.(xml.StartElement); ok && se.Name.Local == "string" {
			var s string
			if err := dec.DecodeElement(&s, &se); err != nil {
				t.Fatal(err)
			}
			strs = append(strs, s)
		}
	}
	got := strings.Join(strs, "\n")
	for _, want := range []string{
		"io.github.olliejudge.orion-reporter",
		"/Users/test/.local/bin/orion-reporter\n--url\nhttps://box.example.ts.net/?a=1&b=2\n--token-keychain\norion-reporter\n--interval\n5s\n--name\ntest-mac\n--orca\n/Applications/Orca.app/x/orca",
		"/Users/test/Library/Logs/orion-reporter/orion-reporter.log",
	} {
		if !strings.Contains(got, want) {
			t.Errorf("plist strings lack %q:\n%s", want, got)
		}
	}
	// Every flag it passes is one the reporter accepts.
	var errb bytes.Buffer
	for _, f := range []string{"--url", "--token-keychain", "--interval", "--name", "--orca"} {
		errb.Reset()
		if code := run([]string{f}, io.Discard, &errb); !strings.Contains(errb.String(), "needs an argument") {
			t.Errorf("%s: exit %d, %q; not a known flag?", f, code, errb.String())
		}
	}
}

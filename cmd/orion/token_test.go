package main

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// runMainEnv makes the test binary act as orion itself (see TestMain), so a
// test can run the real CLI as a child process and send it real signals.
const runMainEnv = "ORION_TEST_RUN_MAIN"

// TestMain runs orion itself under runMainEnv; otherwise it points tokenPath
// at a temp dir, keeping every in-process test's token out of the user's
// real config dir. (Child processes get a temp HOME instead.)
func TestMain(m *testing.M) {
	if os.Getenv(runMainEnv) == "1" {
		main() // os.Args[1:] are orion's arguments
	}
	dir, err := os.MkdirTemp("", "orion-token-")
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	tokenPath = func() (string, error) { return filepath.Join(dir, "token"), nil }
	code := m.Run()
	_ = os.RemoveAll(dir)
	os.Exit(code)
}

func TestURLIsStableAcrossRuns(t *testing.T) {
	r, _ := testRepo(t)
	first := startRun(t, r.Path(), "--no-open", "--port", "0")
	first.stop(t, 10*time.Second)
	second := startRun(t, r.Path(), "--no-open", "--port", "0")
	tok := func(u string) string { _, v, _ := strings.Cut(u, "?t="); return v }
	if tok(first.url) != tok(second.url) {
		t.Fatalf("token changed between runs: %s then %s", first.url, second.url)
	}
}

func TestUnavailableTokenFileFallsBackToOneOffURL(t *testing.T) {
	orig := tokenPath
	tokenPath = func() (string, error) { return "", errors.New("no config dir") }
	t.Cleanup(func() { tokenPath = orig })
	r, _ := testRepo(t)
	opened := fakeBrowser(t)
	rn := startRun(t, r.Path(), "--port", "0") // stdout is not a terminal, but a browser opens
	rn.stop(t, 10*time.Second)
	if !strings.Contains(rn.errOut.String(), "one-off URL") {
		t.Fatalf("stderr = %q, want a one-off URL warning", rn.errOut.String())
	}
	if got := opened(); len(got) != 1 || !urlRe.MatchString(got[0]) {
		t.Fatalf("opened %q, want the one-off tokenised URL", got)
	}
	if !strings.Contains(rn.out.String(), "one-off token") {
		t.Fatalf("stdout %q does not say where the one-off token went", rn.out.String())
	}
}

// TestUnavailableTokenFileWithNowhereToShowIt: with no token file, a run
// that would neither print its one-off token nor open a browser could not
// be reached by anyone, so it fails and says why.
func TestUnavailableTokenFileWithNowhereToShowIt(t *testing.T) {
	orig := tokenPath
	tokenPath = func() (string, error) { return "", errors.New("no config dir") }
	t.Cleanup(func() { tokenPath = orig })
	r, _ := testRepo(t)
	for _, flag := range []string{"--no-open", "--dev"} {
		var stdout, stderr bytes.Buffer
		if code := run([]string{flag, "--port", "0", r.Path()}, &stdout, &stderr); code != 1 {
			t.Fatalf("%s: exit %d, want 1 (stderr %q)", flag, code, stderr.String())
		}
		if !strings.Contains(stderr.String(), "shown nowhere") {
			t.Fatalf("%s: stderr %q does not say why", flag, stderr.String())
		}
		if servedRe.MatchString(stdout.String()) {
			t.Fatalf("%s: stdout %q has a URL", flag, stdout.String())
		}
	}
}

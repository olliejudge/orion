//go:build unix

package gitx

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

// git runs in its own process group, so a terminal Ctrl-C reaches only
// orion, which then cancels git through the context.
func TestRunnerCommandOwnProcessGroup(t *testing.T) {
	cmd := Runner{}.command(ctx, t.TempDir(), "version")
	if cmd.SysProcAttr == nil || !cmd.SysProcAttr.Setpgid {
		t.Fatalf("SysProcAttr = %+v, want Setpgid", cmd.SysProcAttr)
	}
	if cmd.WaitDelay != 2*time.Second {
		t.Fatalf("WaitDelay = %v, want 2s", cmd.WaitDelay)
	}
}

// fakeGit writes a git stand-in that records how many copies of itself are
// running when it starts, then sleeps, and returns it with the log path.
func fakeGit(t *testing.T) (bin, log string) {
	t.Helper()
	dir := t.TempDir()
	bin, log = filepath.Join(dir, "git"), filepath.Join(dir, "log")
	running := filepath.Join(dir, "running")
	if err := os.Mkdir(running, 0o755); err != nil {
		t.Fatal(err)
	}
	script := "#!/bin/sh\n" +
		"touch '" + running + "'/$$\n" +
		"ls '" + running + "' | wc -l >> '" + log + "'\n" +
		"sleep 0.2\n" +
		"rm '" + running + "'/$$\n"
	if err := os.WriteFile(bin, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	return bin, log
}

// TestJobsCapConcurrentGit: Runners sharing a Jobs never run more git
// processes at once than it allows, however many callers there are.
func TestJobsCapConcurrentGit(t *testing.T) {
	bin, log := fakeGit(t)
	jobs := NewJobs(2)
	var wg sync.WaitGroup
	for range 8 {
		wg.Go(func() {
			if _, err := (Runner{Git: bin, Jobs: jobs}).Run(ctx, t.TempDir(), "status"); err != nil {
				t.Error(err)
			}
		})
	}
	wg.Go(func() {
		if _, err := LogTouched(ctx, Runner{Git: bin, Jobs: jobs}, t.TempDir(), "HEAD", nil); err != nil {
			t.Error(err)
		}
	})
	wg.Wait()
	b, err := os.ReadFile(log)
	if err != nil {
		t.Fatal(err)
	}
	counts := strings.Fields(string(b))
	if len(counts) != 9 {
		t.Fatalf("git ran %d times, want 9", len(counts))
	}
	for _, c := range counts {
		if n, _ := strconv.Atoi(c); n > 2 {
			t.Fatalf("%d git processes ran at once, want at most 2 (log %q)", n, counts)
		}
	}
}

// TestJobsWaitHonoursContext: a caller queued for a slot gives up when its
// context ends, without running git.
func TestJobsWaitHonoursContext(t *testing.T) {
	bin, log := fakeGit(t)
	jobs := NewJobs(1)
	if err := jobs.acquire(ctx); err != nil { // hold the only slot
		t.Fatal(err)
	}
	defer jobs.release()
	c, cancel := context.WithTimeout(ctx, 50*time.Millisecond)
	defer cancel()
	if _, err := (Runner{Git: bin, Jobs: jobs}).Run(c, t.TempDir(), "status"); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("err = %v, want context.DeadlineExceeded", err)
	}
	if _, err := os.Stat(log); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("git ran while the cap was full (stat log: %v)", err)
	}
}

func TestNewJobsNoLimit(t *testing.T) {
	if NewJobs(0) != nil || NewJobs(-1) != nil {
		t.Fatal("NewJobs(n <= 0) should be nil: no limit")
	}
}

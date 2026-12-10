//go:build linux

package watch

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sync"
	"syscall"
	"testing"
	"time"

	"github.com/fsnotify/fsnotify"
)

func TestOverflowBecomesRescanPerRoot(t *testing.T) {
	a, b := tempRoot(t), tempRoot(t)
	w := newWatcher(t, a, b).(*inotifyWatcher)
	w.handleError(fsnotify.ErrEventOverflow)
	got := map[string]bool{}
	for len(got) < 2 {
		select {
		case ev := <-w.Events():
			if !ev.Rescan {
				t.Fatalf("got non-rescan event %+v", ev)
			}
			got[ev.Path] = true
		case <-time.After(eventTimeout):
			t.Fatalf("rescan events = %v, want both roots", got)
		}
	}
	if !got[a] || !got[b] {
		t.Fatalf("rescan events = %v, want %s and %s", got, a, b)
	}
}

func TestLimitErrorIsRecognised(t *testing.T) {
	if !isLimit(fmt.Errorf("watch /x: %w", syscall.ENOSPC)) {
		t.Fatal("wrapped ENOSPC not recognised")
	}
	if isLimit(fmt.Errorf("watch /x: %w", syscall.EACCES)) {
		t.Fatal("EACCES misread as the watch limit")
	}
}

func TestOtherErrorsAreForwarded(t *testing.T) {
	w := newWatcher(t, tempRoot(t)).(*inotifyWatcher)
	w.handleError(syscall.EIO)
	select {
	case err := <-w.Errors():
		if !errors.Is(err, syscall.EIO) {
			t.Fatalf("error = %v, want EIO", err)
		}
	case <-time.After(eventTimeout):
		t.Fatal("error not forwarded")
	}
}

func skipIfRoot(t *testing.T) {
	t.Helper()
	if os.Geteuid() == 0 {
		t.Skip("root ignores directory permissions")
	}
}

// lockDir makes dir unreadable for the rest of the test.
func lockDir(t *testing.T, dir string) {
	t.Helper()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(dir, 0); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(dir, 0o755) })
}

func TestUnreadableSubdirIsPathError(t *testing.T) {
	skipIfRoot(t)
	root := tempRoot(t)
	locked := filepath.Join(root, "locked")
	lockDir(t, locked)
	w, err := New()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = w.Close() })
	if err := w.Add(root); err != nil {
		t.Fatalf("Add: %v", err)
	}
	select {
	case err := <-w.Errors():
		var pe *fs.PathError
		if !errors.As(err, &pe) || pe.Path != locked {
			t.Fatalf("error = %#v, want *fs.PathError for %s", err, locked)
		}
		if !errors.Is(err, fs.ErrPermission) {
			t.Fatalf("error = %v, want a permission error", err)
		}
	case <-time.After(eventTimeout):
		t.Fatal("no error for the unreadable subdirectory")
	}
}

func TestAddFailureLeavesNothingRegistered(t *testing.T) {
	skipIfRoot(t)
	root := tempRoot(t)
	if err := os.MkdirAll(filepath.Join(root, "sub"), 0o755); err != nil {
		t.Fatal(err)
	}
	lockDir(t, root)
	w := newWatcher(t).(*inotifyWatcher)
	err := w.Add(root)
	var pe *fs.PathError
	if !errors.As(err, &pe) {
		t.Fatalf("Add(unreadable root) = %v, want *fs.PathError", err)
	}
	if len(w.roots) != 0 || len(w.fw.WatchList()) != 0 {
		t.Fatalf("after failed Add: roots %v, watches %v; want none", w.roots, w.fw.WatchList())
	}
}

func TestFullErrorBufferBecomesRescan(t *testing.T) {
	root := tempRoot(t)
	w := newWatcher(t, root).(*inotifyWatcher)
	for range cap(w.errors) + 1 {
		w.handleError(&fs.PathError{Op: "watch", Path: filepath.Join(root, "d"), Err: syscall.EACCES})
	}
	select {
	case ev := <-w.Events():
		if ev != (Event{Path: root, Rescan: true}) {
			t.Fatalf("event = %+v, want a rescan of %s", ev, root)
		}
	case <-time.After(eventTimeout):
		t.Fatal("dropped error produced no rescan")
	}
}

// TestSkipDirsPrunesWalk: a directory SkipDirs leaves out is not watched,
// nor is anything under it, whether it existed when the root was added or
// was created later; a root is never asked about.
func TestSkipDirsPrunesWalk(t *testing.T) {
	root := tempRoot(t)
	for _, d := range []string{"src/deep", "skipped/inner"} {
		if err := os.MkdirAll(filepath.Join(root, d), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	var asked sync.Map
	skip := func(dir string) bool {
		asked.Store(dir, true)
		return filepath.Base(dir) == "skipped" || filepath.Base(dir) == "later-skipped"
	}
	w, err := New(SkipDirs(skip))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = w.Close() })
	if err := w.Add(root); err != nil {
		t.Fatal(err)
	}
	iw := w.(*inotifyWatcher)
	watched := func(p string) bool {
		iw.mu.Lock()
		defer iw.mu.Unlock()
		return iw.dirs[p]
	}
	if _, ok := asked.Load(root); ok {
		t.Fatal("skip was asked about the root")
	}
	for p, want := range map[string]bool{
		root: true, filepath.Join(root, "src"): true, filepath.Join(root, "src/deep"): true,
		filepath.Join(root, "skipped"): false, filepath.Join(root, "skipped/inner"): false,
	} {
		if got := watched(p); got != want {
			t.Errorf("%s watched = %v, want %v", p, got, want)
		}
	}

	// Created later: the skipped one is left out, the other is watched.
	later, laterSkipped := filepath.Join(root, "later"), filepath.Join(root, "src", "later-skipped")
	for _, d := range []string{later, laterSkipped} {
		if err := os.Mkdir(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	deadline := time.Now().Add(eventTimeout)
	for {
		_, done := asked.Load(laterSkipped)
		if done && watched(later) {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("after creating them: %s watched = %v, skip asked about %s = %v", later, watched(later), laterSkipped, done)
		}
		time.Sleep(10 * time.Millisecond)
	}
	settle(w) // the skipped directory's walk has returned
	if watched(laterSkipped) {
		t.Fatalf("%s watched, want it skipped", laterSkipped)
	}
}

// TestPruneReleasesSubtree: Prune drops the watches on a directory and
// everything under it, and leaves a root alone.
func TestPruneReleasesSubtree(t *testing.T) {
	root := tempRoot(t)
	for _, d := range []string{"keep", "nm/a/b"} {
		if err := os.MkdirAll(filepath.Join(root, d), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	w := newWatcher(t, root).(*inotifyWatcher)
	w.Prune(filepath.Join(root, "nm"))
	w.Prune(root)
	w.mu.Lock()
	defer w.mu.Unlock()
	for p, want := range map[string]bool{
		root: true, filepath.Join(root, "keep"): true,
		filepath.Join(root, "nm"): false, filepath.Join(root, "nm/a"): false, filepath.Join(root, "nm/a/b"): false,
	} {
		if w.dirs[p] != want {
			t.Errorf("%s watched = %v, want %v", p, w.dirs[p], want)
		}
	}
}

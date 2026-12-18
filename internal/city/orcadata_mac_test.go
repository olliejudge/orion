package city

import (
	"context"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestOrcaUserDataPerOS(t *testing.T) {
	none := func(string) string { return "" }
	for _, tc := range []struct {
		goos, home string
		env        map[string]string
		want       string
	}{
		{"darwin", "/Users/ollie", nil, "/Users/ollie/Library/Application Support/orca"},
		{"darwin", "/Users/ollie", map[string]string{"XDG_CONFIG_HOME": "/x"}, "/Users/ollie/Library/Application Support/orca"},
		{"darwin", "/Users/ollie", map[string]string{"ORCA_USER_DATA_PATH": "/Volumes/data/orca"}, "/Volumes/data/orca"},
		{"linux", "/home/ollie", nil, "/home/ollie/.config/orca"},
		{"linux", "/home/ollie", map[string]string{"XDG_CONFIG_HOME": "/x"}, "/x/orca"},
	} {
		getenv := none
		if tc.env != nil {
			getenv = func(k string) string { return tc.env[k] }
		}
		if got := OrcaUserData(tc.goos, tc.home, getenv); got != filepath.FromSlash(tc.want) {
			t.Errorf("OrcaUserData(%s, %v) = %q, want %q", tc.goos, tc.env, got, tc.want)
		}
	}
}

func TestFindSQLite(t *testing.T) {
	onPath := func(string) (string, error) { return "/opt/homebrew/bin/sqlite3", nil }
	notOnPath := func(string) (string, error) { return "", exec.ErrNotFound }
	mac := func(p string) bool { return p == "/usr/bin/sqlite3" }
	never := func(string) bool { return false }
	if got := FindSQLite("darwin", onPath, mac); got != "/opt/homebrew/bin/sqlite3" {
		t.Errorf("on PATH: %q", got)
	}
	if got := FindSQLite("darwin", notOnPath, mac); got != "/usr/bin/sqlite3" {
		t.Errorf("darwin, not on PATH: %q, want the system one", got)
	}
	if got := FindSQLite("darwin", notOnPath, never); got != "" {
		t.Errorf("darwin without any: %q", got)
	}
	if got := FindSQLite("linux", notOnPath, mac); got != "" {
		t.Errorf("linux, not on PATH: %q (the Mac fallback is for Macs)", got)
	}
}

func TestStoreURI(t *testing.T) {
	got := storeURI("/Users/ollie/Library/Application Support/orca/bot-items.sqlite")
	want := "file:/Users/ollie/Library/Application%20Support/orca/bot-items.sqlite?mode=ro"
	if got != want {
		t.Errorf("storeURI = %q, want %q", got, want)
	}
	if got := storeURI("/a/50%?#/x.db"); got != "file:/a/50%25%3f%23/x.db?mode=ro" {
		t.Errorf("storeURI escapes = %q", got)
	}
}

func needSQLite(t *testing.T) {
	t.Helper()
	if _, err := exec.LookPath("sqlite3"); err != nil {
		t.Skip("no sqlite3 CLI")
	}
}

// macStores makes a Mac-shaped home in a temp folder and Orca's stores in
// its ~/Library/Application Support/orca, and returns that folder.
func macStores(t *testing.T, sql map[string]string) string {
	t.Helper()
	dir := OrcaUserData("darwin", filepath.Join(t.TempDir(), "Users", "test"), func(string) string { return "" })
	writeStores(t, dir, sql)
	return dir
}

func TestReadOrcaDataFromMacFolder(t *testing.T) {
	needSQLite(t)
	dir := macStores(t, testStores())
	if !strings.Contains(dir, "Application Support") {
		t.Fatalf("not a Mac-shaped folder: %s", dir)
	}
	d, err := ReadOrcaData(context.Background(), "", dir)
	must(t, err)
	if len(d.Items) != 2 || len(d.Dispatches) != 1 || len(d.Mail) != 2 || len(d.Sessions) != 1 {
		t.Errorf("data = %+v", d)
	}
	// Collector with an explicit Mac folder reads it too.
	c := Collector{Data: dir}
	if c.dataDir() != dir {
		t.Errorf("dataDir = %q", c.dataDir())
	}
	if (Collector{Data: "-"}).dataDir() != "" {
		t.Error("- does not skip the stores")
	}
}

// TestReadOrcaDataFallsBack: a missing, foreign, broken or locked store
// leaves its part out, keeps the rest, and the error carries no row text.
func TestReadOrcaDataFallsBack(t *testing.T) {
	needSQLite(t)
	sql := testStores()
	// Another shape of items: a newer Orca renamed a column.
	sql["bot-items.sqlite"] = `create table items (uid text, chat text, state text, title text);
insert into items values ('i1','chat-1','needs_you','` + mk("item-title") + `');`
	delete(sql, "agent-session-domain.db") // an Orca without this store
	dir := macStores(t, sql)
	d, err := ReadOrcaData(context.Background(), "", dir)
	if err == nil || !strings.Contains(err.Error(), "bot-items.sqlite") {
		t.Fatalf("err = %v, want one naming the foreign store", err)
	}
	if strings.Contains(err.Error(), "agent-session-domain.db") {
		t.Errorf("a missing store is an error: %v", err)
	}
	if len(d.Items) != 0 || len(d.Sessions) != 0 || len(d.Dispatches) != 1 || len(d.Mail) != 2 {
		t.Errorf("data = %+v, want no items or sessions and the orchestration data", d)
	}

	// Not a database at all.
	must(t, os.WriteFile(filepath.Join(dir, "agent-session-domain.db"), []byte(mk("not a database")), 0o600))
	d, err = ReadOrcaData(context.Background(), "", dir)
	if err == nil || !strings.Contains(err.Error(), "agent-session-domain.db") || len(d.Sessions) != 0 {
		t.Errorf("garbage store: err %v, sessions %+v", err, d.Sessions)
	}

	// Rows of the wrong type: the whole part is left out, not half of it.
	sql = testStores()
	sql["agent-session-domain.db"] = `create table agent_session_records (session_id text, record_json text);
insert into agent_session_records values ('a','{"usageLimitContinueCancel":{"resetsAt":"` + mk("soon") + `"}}');`
	dir = macStores(t, sql)
	d, err = ReadOrcaData(context.Background(), "", dir)
	if err == nil || len(d.Sessions) != 0 || len(d.Items) != 2 {
		t.Errorf("mistyped rows: err %v, data %+v", err, d)
	}
	if err != nil && strings.Contains(err.Error(), marker) {
		t.Errorf("the error carries row text: %v", err)
	}
}

func TestReadOrcaDataWaitsOutThenSkipsALockedStore(t *testing.T) {
	needSQLite(t)
	sql := testStores()
	dir := macStores(t, sql)
	// Hold an exclusive lock on one store, as a writer in the middle of a
	// rollback-journal transaction would.
	locker := exec.Command("sqlite3", filepath.Join(dir, "bot-items.sqlite"))
	stdin, err := locker.StdinPipe()
	must(t, err)
	locker.Stdout, locker.Stderr = io.Discard, io.Discard
	must(t, locker.Start())
	defer func() {
		_ = stdin.Close()
		_ = locker.Wait()
	}()
	_, err = io.WriteString(stdin, "pragma journal_mode=delete; begin exclusive; update items set title = title; select 'locked';\n")
	must(t, err)
	time.Sleep(300 * time.Millisecond)

	old := storeBusy
	storeBusy = 200 * time.Millisecond
	defer func() { storeBusy = old }()
	start := time.Now()
	d, err := ReadOrcaData(context.Background(), "", dir)
	if time.Since(start) > 10*time.Second {
		t.Errorf("a locked store held the report for %s", time.Since(start))
	}
	if err == nil || !strings.Contains(err.Error(), "bot-items.sqlite") {
		t.Fatalf("err = %v, want one naming the locked store", err)
	}
	if len(d.Items) != 0 || len(d.Dispatches) != 1 {
		t.Errorf("data = %+v", d)
	}
}

// TestCollectWithBrokenStores: the report still has every agent, with no
// extra data, and the error is a PartialError the reporter sends past.
func TestCollectWithBrokenStores(t *testing.T) {
	needSQLite(t)
	c := newClock()
	out := orcaJSON(t, c, "done", nil)
	bin := t.TempDir()
	for name, b := range map[string][]byte{"host.json": out.Hosts, "bots.json": out.Bots, "ps.json": out.PS} {
		must(t, os.WriteFile(filepath.Join(bin, name), b, 0o600))
	}
	script := "#!/bin/sh\ndir=$(dirname \"$0\")\ncase \"$1 $2\" in\n  \"host list\") cat \"$dir/host.json\" ;;\n  \"bot list\") cat \"$dir/bots.json\" ;;\n  \"worktree ps\") cat \"$dir/ps.json\" ;;\nesac\n"
	must(t, os.WriteFile(filepath.Join(bin, "orca"), []byte(script), 0o755))
	sql := testStores()
	sql["bot-items.sqlite"] = "create table items (x text);"
	dir := macStores(t, sql)

	r, err := Collector{Orca: filepath.Join(bin, "orca"), Data: dir, Interval: 5 * time.Second}.Collect(context.Background())
	var partial *PartialError
	if !errors.As(err, &partial) {
		t.Fatalf("err = %v, want a PartialError", err)
	}
	if len(r.Workspaces) != 2 || len(r.Workspaces[1].Agents) != 1 {
		t.Fatalf("report lost agents: %+v", r.Workspaces)
	}
	if w := r.Workspaces[0].Agents[0].Wait; w != nil {
		t.Errorf("chat has a wait from a broken items store: %+v", w)
	}

	// No stores at all (an Orca that never made them): no error, no extra data.
	empty := filepath.Join(t.TempDir(), "Library", "Application Support", "orca")
	must(t, os.MkdirAll(empty, 0o755))
	r, err = Collector{Orca: filepath.Join(bin, "orca"), Data: empty, Interval: 5 * time.Second}.Collect(context.Background())
	must(t, err)
	if len(r.Workspaces) != 2 || r.Mail != nil {
		t.Errorf("report = %+v", r)
	}
}

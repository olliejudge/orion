package city

import (
	"bytes"
	"context"
	"encoding/json"
	"flag"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

var update = flag.Bool("update", false, "rewrite docs/city/fixtures from the synthetic feed")

func simpleReport(name string, state string, updated int64) Report {
	return Report{
		Version: ReportVersion, Machine: ReportMachine{Name: name}, IntervalSec: 5,
		Bots: []ReportBot{{ID: "b", Name: "Ferryman"}},
		Workspaces: []ReportWorkspace{{
			ID: "w1", Project: "tidewater", Bot: "Ferryman", Branch: "x",
			Agents: []ReportAgent{{ID: "a1", State: state, UpdatedAt: updated}},
		}},
	}
}

func TestAgentStates(t *testing.T) {
	now := time.UnixMilli(1_800_000_000_000)
	recent, old := now.Add(-time.Minute).UnixMilli(), now.Add(-time.Hour).UnixMilli()
	for _, tc := range []struct {
		orca    string
		updated int64
		online  bool
		want    State
	}{
		{"working", old, true, Working},
		{"blocked", old, true, Waiting},
		{"waiting", old, true, Waiting},
		{"done", recent, true, Finished},
		{"done", old, true, Idle},
		{"working", recent, false, Idle},
		{"something-new", recent, true, Idle},
	} {
		if got := agentState(tc.orca, tc.updated, now, tc.online); got != tc.want {
			t.Errorf("agentState(%q, online=%v) = %s, want %s", tc.orca, tc.online, got, tc.want)
		}
	}
}

func TestAggregatesAndOffline(t *testing.T) {
	c := newClock()
	f := New(Options{Now: c.now})
	r := simpleReport("harbour", "waiting", c.now().UnixMilli())
	r.Workspaces = append(r.Workspaces, ReportWorkspace{ID: "w2", Project: "tidewater", Bot: "Ferryman",
		Agents: []ReportAgent{{ID: "a2", State: "working"}}})
	r.Peers = []ReportPeer{{Name: "attic", Bots: []ReportBot{{Name: "Clockmaker"}}}, {Name: "harbour"}}
	if err := f.Report(r, ""); err != nil {
		t.Fatal(err)
	}
	s := f.Snapshot(false)
	if len(s.Machines) != 2 {
		t.Fatalf("machines = %+v", s.Machines)
	}
	for _, m := range s.Machines {
		if m.Online != (m.Name == "harbour") {
			t.Errorf("machine %s online=%v", m.Name, m.Online)
		}
	}
	if len(s.Projects) != 1 || s.Projects[0].State != Waiting || s.Projects[0].Workspaces != 2 || s.Projects[0].Agents.Working != 1 {
		t.Errorf("project = %+v", s.Projects)
	}
	var ferry Bot
	for _, b := range s.Bots {
		if b.Name == "Ferryman" {
			ferry = b
		}
	}
	if ferry.State != Waiting || ferry.Workspaces != 2 || ferry.Project != s.Projects[0].ID {
		t.Errorf("bot = %+v", ferry)
	}
	if s.Totals.Waiting != 1 || s.Totals.Working != 1 {
		t.Errorf("totals = %+v", s.Totals)
	}
	// Three intervals of silence: offline, agents idle, one event.
	c.add(16 * time.Second)
	f.Tick()
	s = f.Snapshot(false)
	if s.Totals.Idle != 2 {
		t.Errorf("after silence totals = %+v", s.Totals)
	}
	last := s.Events[len(s.Events)-1]
	if last.Kind != EvMachineOffline {
		t.Errorf("last event %s, want %s", last.Kind, EvMachineOffline)
	}
}

func TestFirstReportIsNotNews(t *testing.T) {
	c := newClock()
	f := New(Options{Now: c.now})
	if err := f.Report(simpleReport("harbour", "working", c.now().UnixMilli()), ""); err != nil {
		t.Fatal(err)
	}
	for _, e := range f.Snapshot(true).Events {
		if e.Kind != EvMachineOnline {
			t.Errorf("first report produced %s", e.Kind)
		}
	}
}

func TestReportNameOverride(t *testing.T) {
	f := New(Options{})
	if err := f.Report(simpleReport("liar", "working", 0), "attic"); err != nil {
		t.Fatal(err)
	}
	s := f.Snapshot(false)
	if len(s.Machines) != 1 || s.Machines[0].Name != "attic" {
		t.Errorf("machines = %+v", s.Machines)
	}
}

func TestReportValidate(t *testing.T) {
	for name, r := range map[string]Report{
		"version":   {Version: 2, Machine: ReportMachine{Name: "m"}},
		"no name":   {Version: 1},
		"ws no id":  {Version: 1, Machine: ReportMachine{Name: "m"}, Workspaces: []ReportWorkspace{{}}},
		"agent nil": {Version: 1, Machine: ReportMachine{Name: "m"}, Workspaces: []ReportWorkspace{{ID: "w", Agents: []ReportAgent{{}}}}},
	} {
		if err := r.Validate(); err == nil {
			t.Errorf("%s: no error", name)
		}
	}
	r := Report{Version: 1, Machine: ReportMachine{Name: "m"}, Workspaces: []ReportWorkspace{{ID: "w",
		Agents: []ReportAgent{{ID: "a", Task: strings.Repeat("é", 2000)}}}}}
	if err := r.Validate(); err != nil {
		t.Fatal(err)
	}
	if n := len([]rune(r.Workspaces[0].Agents[0].Task)); n != maxPrivateTextRune {
		t.Errorf("task clipped to %d runes", n)
	}
}

func TestSlowSubscriberIsDropped(t *testing.T) {
	c := newClock()
	f := New(Options{Now: c.now})
	_, ch, cancel := f.Subscribe(false)
	defer cancel()
	for i := range subBuffer + 5 {
		c.add(time.Second)
		state := "working"
		if i%2 == 0 {
			state = "waiting"
		}
		_ = f.Report(simpleReport("harbour", state, 0), "")
	}
	n := 0
	for range ch {
		n++
	}
	if n != subBuffer {
		t.Errorf("got %d messages before close, want %d", n, subBuffer)
	}
}

// TestSynthetic runs the synthetic city on a fake clock, writes the
// fixtures with -update, and checks they still match otherwise.
func TestSynthetic(t *testing.T) {
	c := newClock()
	var rec bytes.Buffer
	f := New(Options{Now: c.now, Record: &rec, Version: "fixture"})
	s := NewSynthetic(7, c.now)
	for range 30 {
		s.Step(f)
		c.add(2 * time.Second)
	}
	pub := f.Snapshot(false)
	if len(pub.Machines) != 2 || len(pub.Bots) != 6 || len(pub.Projects) != 6 || len(pub.Events) == 0 {
		t.Fatalf("synthetic city: %d machines, %d bots, %d projects, %d events", len(pub.Machines), len(pub.Bots), len(pub.Projects), len(pub.Events))
	}
	pubJSON := indent(t, pub)
	for _, private := range []string{"Synthetic", "synthetic/", "example.invalid", `"private"`} {
		if bytes.Contains(pubJSON, []byte(private)) {
			t.Errorf("public synthetic snapshot contains %q", private)
		}
	}
	files := map[string][]byte{
		"snapshot-public.json":  pubJSON,
		"snapshot-private.json": indent(t, f.Snapshot(true)),
		"recording.jsonl":       rec.Bytes(),
	}
	dir := filepath.Join("..", "..", "docs", "city", "fixtures")
	for name, b := range files {
		p := filepath.Join(dir, name)
		if *update {
			if err := os.MkdirAll(dir, 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(p, b, 0o644); err != nil {
				t.Fatal(err)
			}
			continue
		}
		want, err := os.ReadFile(p)
		if err != nil {
			t.Fatalf("%v (run go test ./internal/city -run TestSynthetic -update)", err)
		}
		if !bytes.Equal(want, b) {
			t.Errorf("%s is stale: run go test ./internal/city -run TestSynthetic -update", p)
		}
	}
}

func indent(t *testing.T, v any) []byte {
	t.Helper()
	b, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	return append(b, '\n')
}

func TestReplayRecording(t *testing.T) {
	c := newClock()
	var rec bytes.Buffer
	src := New(Options{Now: c.now, Record: &rec})
	s := NewSynthetic(3, c.now)
	for range 20 {
		s.Step(src) // the fake clock stands still: every line is at 0 ms
	}
	f := New(Options{})
	if err := Replay(context.Background(), &rec, f); err != nil {
		t.Fatal(err)
	}
	got, want := f.Snapshot(false), src.Snapshot(false)
	if len(got.Workspaces) != len(want.Workspaces) || len(got.Agents) != len(want.Agents) || len(got.Projects) != len(want.Projects) {
		t.Errorf("replayed %d/%d/%d workspaces/agents/projects, recorded %d/%d/%d",
			len(got.Workspaces), len(got.Agents), len(got.Projects), len(want.Workspaces), len(want.Agents), len(want.Projects))
	}
	for _, m := range got.Machines {
		if !m.Online {
			t.Errorf("replayed machine %s is offline: times were not shifted", m.Name)
		}
	}
}

func TestBuildReportFromOrca(t *testing.T) {
	c := newClock()
	r, err := BuildReport(orcaJSON(t, c, "working", map[string]any{"number": 3, "state": "OPEN"}), "", 5*time.Second, c.now())
	if err != nil {
		t.Fatal(err)
	}
	if r.Machine.Name != "harbour" || len(r.Bots) != 1 || len(r.Peers) != 1 || r.Peers[0].Name != "attic" {
		t.Errorf("report header = %+v / %+v / %+v", r.Machine, r.Bots, r.Peers)
	}
	if len(r.Workspaces) != 2 {
		t.Fatalf("workspaces = %d, want 2 (the other host's row is not this machine's)", len(r.Workspaces))
	}
	home, wt := r.Workspaces[0], r.Workspaces[1]
	if home.Project != "" || !home.BotHome || wt.Project != "foghorn" || wt.PR == nil || wt.PR.State != "open" {
		t.Errorf("workspaces = %+v / %+v", home, wt)
	}
	if a := wt.Agents[0]; a.Title != mk("task-title") || a.Parent != "pane-chat" || a.ID != "pane-worker" {
		t.Errorf("agent = %+v", a)
	}
	bad := OrcaOutput{Hosts: []byte(`{"ok":false,"error":{"message":"runtime not running"}}`)}
	if _, err := BuildReport(bad, "", time.Second, c.now()); err == nil || !strings.Contains(err.Error(), "runtime not running") {
		t.Errorf("error envelope: %v", err)
	}
}

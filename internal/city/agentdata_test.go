package city

import (
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

// agentReport is one machine with one bot and one worker agent ra.
func agentReport(ra ReportAgent, mail ...ReportMail) Report {
	return Report{
		Version: ReportVersion, Machine: ReportMachine{Name: "harbour"}, IntervalSec: 5,
		Bots: []ReportBot{{ID: "b", Name: "Ferryman"}, {ID: "c", Name: "Lamplighter"}},
		Workspaces: []ReportWorkspace{{
			ID: "w1", Project: "tidewater", Bot: "Ferryman", Branch: "x",
			Agents: []ReportAgent{ra},
		}},
		Mail: mail,
	}
}

func onlyAgent(t *testing.T, f *Feed, private bool) Agent {
	t.Helper()
	s := f.Snapshot(private)
	if len(s.Agents) != 1 {
		t.Fatalf("agents = %+v", s.Agents)
	}
	return s.Agents[0]
}

// eventsOf drains ch and returns its deltas' events.
func eventsOf(t *testing.T, ch <-chan Message) []Event {
	t.Helper()
	var evs []Event
	for {
		select {
		case m := <-ch:
			var d Delta
			if err := json.Unmarshal(m.Data, &d); err != nil {
				t.Fatal(err)
			}
			evs = append(evs, d.Events...)
		default:
			return evs
		}
	}
}

func kinds(evs []Event) []string {
	var ks []string
	for _, e := range evs {
		ks = append(ks, e.Kind)
	}
	return ks
}

func TestStuckState(t *testing.T) {
	c := newClock()
	f := New(Options{Now: c.now})
	now := c.now().UnixMilli()
	must(t, f.Report(agentReport(ReportAgent{ID: "a1", State: "working", UpdatedAt: now}), ""))
	_, ch, cancel := f.Subscribe(false)
	defer cancel()
	c.add(5 * time.Second)
	must(t, f.Report(agentReport(ReportAgent{ID: "a1", State: "done", UpdatedAt: now, Stuck: StuckUsageLimit}), ""))
	a := onlyAgent(t, f, false)
	if a.State != Stuck || a.Stuck != StuckUsageLimit {
		t.Fatalf("agent = %+v, want stuck usage-limit", a)
	}
	s := f.Snapshot(false)
	if s.Totals.Stuck != 1 || s.Projects[0].State != Stuck || s.Projects[0].Agents.Stuck != 1 {
		t.Errorf("totals %+v, project %+v", s.Totals, s.Projects[0])
	}
	evs := eventsOf(t, ch)
	if len(evs) != 1 || evs[0].Kind != EvAgentStuck || evs[0].Code != StuckUsageLimit {
		t.Errorf("events = %+v", evs)
	}
	// Working again: Orca's own state wins over a stale stuck code.
	c.add(5 * time.Second)
	must(t, f.Report(agentReport(ReportAgent{ID: "a1", State: "working", UpdatedAt: now, Stuck: StuckError}), ""))
	if a := onlyAgent(t, f, false); a.State != Working || a.Stuck != "" {
		t.Errorf("agent = %+v, want working", a)
	}
	// An unknown code from a newer reporter is dropped, never shown.
	r := agentReport(ReportAgent{ID: "a1", State: "done", Stuck: "melted"})
	must(t, r.Validate())
	if r.Workspaces[0].Agents[0].Stuck != "" {
		t.Error("unknown stuck code kept")
	}
}

func TestWaitingSplitsOwnerFromOther(t *testing.T) {
	c := newClock()
	f := New(Options{Now: c.now})
	now := c.now().UnixMilli()
	must(t, f.Report(agentReport(ReportAgent{ID: "a1", State: "working", UpdatedAt: now}), ""))
	_, pub, cancel := f.Subscribe(false)
	defer cancel()
	c.add(5 * time.Second)
	must(t, f.Report(agentReport(ReportAgent{ID: "a1", State: "done", UpdatedAt: now,
		Wait: &ReportWait{Code: WaitCI, Question: mk("ci-note")}}), ""))
	a := onlyAgent(t, f, false)
	if a.State != Waiting || a.NeedsOwner || a.WaitCode != WaitCI {
		t.Fatalf("agent = %+v, want waiting on ci", a)
	}
	if s := f.Snapshot(false); s.Totals.Waiting != 1 || s.Totals.NeedsOwner != 0 {
		t.Errorf("totals = %+v", s.Totals)
	}
	c.add(5 * time.Second)
	must(t, f.Report(agentReport(ReportAgent{ID: "a1", State: "done", UpdatedAt: now,
		Wait: &ReportWait{Owner: true, Question: mk("owner-question")}}), ""))
	a = onlyAgent(t, f, false)
	if a.State != Waiting || !a.NeedsOwner || a.WaitCode != WaitOwner {
		t.Fatalf("agent = %+v, want waiting on the owner", a)
	}
	s := f.Snapshot(false)
	if s.Totals.Waiting != 1 || s.Totals.NeedsOwner != 1 || s.Projects[0].Agents.NeedsOwner != 1 {
		t.Errorf("totals = %+v", s.Totals)
	}
	if p := onlyAgent(t, f, true); p.Private == nil || p.Private.Question != mk("owner-question") {
		t.Errorf("private question = %+v", p.Private)
	}
	evs := eventsOf(t, pub)
	var codes []string
	for _, e := range evs {
		if e.Kind == EvAgentWaiting {
			codes = append(codes, e.Code)
		}
	}
	if !slices.Equal(codes, []string{WaitCI, WaitOwner}) {
		t.Errorf("waiting codes = %v (events %v)", codes, kinds(evs))
	}
	// Orca's own blocked state is the owner too, and owner outranks stuck.
	c.add(5 * time.Second)
	must(t, f.Report(agentReport(ReportAgent{ID: "a1", State: "blocked", UpdatedAt: now}), ""))
	if a := onlyAgent(t, f, false); !a.NeedsOwner || a.WaitCode != WaitOwner {
		t.Errorf("blocked agent = %+v", a)
	}
	must(t, f.Report(agentReport(ReportAgent{ID: "a1", State: "done", UpdatedAt: now, Stuck: StuckUsageLimit,
		Wait: &ReportWait{Owner: true}}), ""))
	if a := onlyAgent(t, f, false); a.State != Waiting || !a.NeedsOwner {
		t.Errorf("owner wait under a usage limit = %+v", a)
	}
}

func TestActivity(t *testing.T) {
	for _, tc := range []struct{ tool, input, want string }{
		{"Read", "", ActReading},
		{"Grep", "", ActReading},
		{"Edit", "", ActEditing},
		{"Write", "", ActEditing},
		{"Bash", "go test ./internal/city -run X", ActTesting},
		{"Bash", "cd web && pnpm -C web test", ActTesting},
		{"Bash", "make test", ActTesting},
		{"Bash", "git diff main...HEAD", ActReviewing},
		{"Bash", `"${ORCA_CLI_COMMAND:-orca}" orchestration send --to x`, ActTalking},
		{"Bash", "cat README.md", ActReading},
		{"Bash", "make build", ActRunning},
		{"SendMessage", "", ActTalking},
		{"mcp__linear__ListIssues", "", ActReading},
		{"mcp__linear__UpdateIssue", "", ActEditing},
		{"SomethingNew", "", ActRunning},
		{"", "", ""},
	} {
		if got := ActivityFor(tc.tool, tc.input); got != tc.want {
			t.Errorf("ActivityFor(%q, %q) = %q, want %q", tc.tool, tc.input, got, tc.want)
		}
	}
	c := newClock()
	f := New(Options{Now: c.now})
	must(t, f.Report(agentReport(ReportAgent{ID: "a1", State: "working"}), ""))
	if a := onlyAgent(t, f, false); a.Activity != ActThinking {
		t.Errorf("working with no tool: activity %q, want thinking", a.Activity)
	}
	must(t, f.Report(agentReport(ReportAgent{ID: "a1", State: "working", Activity: ActEditing}), ""))
	if a := onlyAgent(t, f, false); a.Activity != ActEditing {
		t.Errorf("activity %q, want editing", a.Activity)
	}
	must(t, f.Report(agentReport(ReportAgent{ID: "a1", State: "done", Activity: ActEditing}), ""))
	if a := onlyAgent(t, f, false); a.Activity != "" {
		t.Errorf("a finished agent has activity %q", a.Activity)
	}
	r := agentReport(ReportAgent{ID: "a1", State: "working", Activity: mk("verb")})
	must(t, r.Validate())
	if r.Workspaces[0].Agents[0].Activity != "" {
		t.Error("a free-text activity was kept")
	}
}

func TestLeadAndMailEvents(t *testing.T) {
	c := newClock()
	f := New(Options{Now: c.now})
	now := c.now().UnixMilli()
	report := agentReport(ReportAgent{ID: "a1", State: "working", Lead: "Lamplighter"},
		ReportMail{ID: "old", Kind: "report", At: now, Agent: "a1", Bot: "Ferryman", ToBot: "Lamplighter"})
	must(t, f.Report(report, ""))
	a := onlyAgent(t, f, false)
	if a.Lead != botID("harbour", "Lamplighter") {
		t.Errorf("lead = %q", a.Lead)
	}
	_, ch, cancel := f.Subscribe(false)
	defer cancel()
	c.add(5 * time.Second)
	report.Mail = append(report.Mail,
		ReportMail{ID: "m1", Kind: "report", At: now + 1, Agent: "a1", Bot: "Ferryman", ToBot: "Lamplighter", ToAgent: "chat"},
		ReportMail{ID: "m2", Kind: "handoff", At: now + 2, Bot: "Ferryman", ToBot: "Lamplighter"})
	must(t, f.Report(report, ""))
	c.add(5 * time.Second)
	must(t, f.Report(report, "")) // the same mail again: no new events
	evs := eventsOf(t, ch)
	if got := kinds(evs); !slices.Equal(got, []string{EvAgentReported, EvBotHandoff}) {
		t.Fatalf("events = %v (the first report's mail is not news, and mail is news once)", got)
	}
	rep, hand := evs[0], evs[1]
	if rep.Agent != a.ID || rep.Bot != a.Bot || rep.ToBot != a.Lead || rep.ToAgent != id("a-", "harbour", "chat") || rep.Workspace != a.Workspace {
		t.Errorf("reported = %+v", rep)
	}
	if hand.Bot != botID("harbour", "Ferryman") || hand.ToBot != botID("harbour", "Lamplighter") {
		t.Errorf("handoff = %+v", hand)
	}
}

func TestVersionSignal(t *testing.T) {
	c := newClock()
	f := New(Options{Now: c.now, Version: "1.0.0"})
	if v := f.Snapshot(false).Version; v != "1.0.0" {
		t.Fatalf("snapshot version = %q", v)
	}
	_, ch, cancel := f.Subscribe(false)
	defer cancel()
	f.SetVersion("1.0.0") // no change: nothing
	f.SetVersion("1.1.0")
	var d Delta
	select {
	case m := <-ch:
		must(t, json.Unmarshal(m.Data, &d))
	default:
		t.Fatal("no delta for a version change")
	}
	if d.Version != "1.1.0" || len(d.Events) != 1 || d.Events[0].Kind != EvVersion || d.Events[0].Version != "1.1.0" {
		t.Errorf("delta = %+v", d)
	}
	if v := f.Snapshot(false).Version; v != "1.1.0" {
		t.Errorf("snapshot version = %q", v)
	}
	// Every delta carries it, not only the version one.
	must(t, f.Report(simpleReport("harbour", "working", c.now().UnixMilli()), ""))
	select {
	case m := <-ch:
		must(t, json.Unmarshal(m.Data, &d))
		if d.Version != "1.1.0" {
			t.Errorf("delta version = %q", d.Version)
		}
	default:
		t.Fatal("no delta for a report")
	}
}

func TestPrivateAgentTextStaysPrivate(t *testing.T) {
	c := newClock()
	f := New(Options{Now: c.now})
	_, pub, cancel := f.Subscribe(false)
	defer cancel()
	_, priv, cancelPriv := f.Subscribe(true)
	defer cancelPriv()
	for i, ra := range []ReportAgent{
		{ID: "a1", State: "working", Lead: "Lamplighter", Activity: ActTesting, Status: mk("status") + "\nmore"},
		{ID: "a1", State: "done", Wait: &ReportWait{Owner: true, Question: mk("question")}},
		{ID: "a1", State: "done", Wait: &ReportWait{Code: WaitDeploy, Question: mk("note")}},
		{ID: "a1", State: "done", Stuck: StuckFailed},
	} {
		must(t, f.Report(agentReport(ra, ReportMail{ID: mk("mail") + string(rune('a'+i)), Kind: "report", At: c.now().UnixMilli(), Agent: "a1", Bot: "Ferryman", ToBot: "Lamplighter"}), ""))
		c.add(5 * time.Second)
	}
	var all, allPriv []string
	for {
		select {
		case m := <-pub:
			all = append(all, string(m.Data))
			continue
		case m := <-priv:
			allPriv = append(allPriv, string(m.Data))
			continue
		default:
		}
		break
	}
	all = append(all, string(mustJSON(f.Snapshot(false))))
	for _, msg := range all {
		if strings.Contains(msg, marker) {
			t.Errorf("public payload leaks private text: %.300s", msg)
		}
	}
	p := strings.Join(allPriv, "\n")
	for _, want := range []string{mk("status"), mk("question"), mk("note")} {
		if !strings.Contains(p, want) {
			t.Errorf("private view lacks %s", want)
		}
	}
	if strings.Contains(p, "more") {
		t.Error("status kept more than one line")
	}
}

func TestBuildReportWithOrcaData(t *testing.T) {
	c := newClock()
	out := orcaJSON(t, c, "done", nil)
	now := c.now().UnixMilli()
	out.Data = &OrcaData{
		Items: []OrcaItem{
			{Chat: "s1", Status: "needs_you", Title: mk("item"), Question: mk("item-question"), Updated: now},
			{Chat: "s1", Status: "waiting", Note: "checks on the PR", Updated: now},
		},
		Dispatches: []OrcaDispatch{{ID: "ctx_1", Assignee: "s2", Creator: "s1", Status: "failed", WorkerState: "failed", Progress: mk("progress")}},
		Mail: []OrcaMail{
			{ID: "msg_1", Type: "worker_done", At: now, Dispatch: "ctx_1"},
			{ID: "msg_2", Type: "handoff", At: now, FromBot: "Clockmaker", ToSession: "s1"},
			{ID: "msg_3", Type: "handoff", At: now, FromBot: "Lamplighter", ToSession: "s1"}, // its own run: not a hand-off
		},
	}
	r, err := BuildReport(out, "", 5*time.Second, c.now())
	must(t, err)
	chat, worker := r.Workspaces[0].Agents[0], r.Workspaces[1].Agents[0]
	if chat.Wait == nil || !chat.Wait.Owner || chat.Wait.Question != mk("item-question") {
		t.Errorf("chat wait = %+v", chat.Wait)
	}
	if worker.Lead != "Lamplighter" || worker.Stuck != StuckFailed || worker.Status != mk("progress") {
		t.Errorf("worker = %+v", worker)
	}
	if len(r.Mail) != 2 || r.Mail[0].Kind != "report" || r.Mail[0].Agent != "pane-worker" || r.Mail[0].ToAgent != "pane-chat" ||
		r.Mail[0].ToBot != "Lamplighter" || r.Mail[1].Kind != "handoff" || r.Mail[1].Bot != "Clockmaker" {
		t.Errorf("mail = %+v", r.Mail)
	}

	// A usage limit that has not reset, a waiting item and an open question.
	out.Data = &OrcaData{
		Items:     []OrcaItem{{Chat: "s1", Status: "waiting", Note: "paused by the owner", Updated: now}},
		Sessions:  []OrcaSession{{ID: "s2", UsageResetsAt: now + 60_000}},
		Questions: []OrcaQuestion{{ID: "q", Session: "s9", Subject: "x"}},
	}
	r, err = BuildReport(out, "", 5*time.Second, c.now())
	must(t, err)
	chat, worker = r.Workspaces[0].Agents[0], r.Workspaces[1].Agents[0]
	if chat.Wait == nil || chat.Wait.Owner || chat.Wait.Code != WaitPaused {
		t.Errorf("chat wait = %+v", chat.Wait)
	}
	if worker.Stuck != StuckUsageLimit {
		t.Errorf("worker stuck = %q", worker.Stuck)
	}
	// A usage limit that has reset is not stuck.
	out.Data.Sessions[0].UsageResetsAt = now - 1
	r, _ = BuildReport(out, "", 5*time.Second, c.now())
	if s := r.Workspaces[1].Agents[0].Stuck; s != "" {
		t.Errorf("stuck after the reset: %q", s)
	}

	// A working agent: its tool gives the activity; stale waits are dropped.
	out = orcaJSON(t, c, "working", nil)
	var ps map[string]any
	must(t, json.Unmarshal(out.PS, &ps))
	wt := ps["result"].(map[string]any)["worktrees"].([]any)[1].(map[string]any)
	ag := wt["agents"].([]any)[0].(map[string]any)
	ag["toolName"], ag["toolInput"], ag["interrupted"] = "Bash", "go test ./...", true
	out.PS, _ = json.Marshal(ps)
	r, err = BuildReport(out, "", 5*time.Second, c.now())
	must(t, err)
	if w := r.Workspaces[1].Agents[0]; w.Activity != ActTesting || w.Stuck != "" {
		t.Errorf("working worker = %+v", w)
	}
}

func TestClassifyWait(t *testing.T) {
	bots := []string{"Ferryman", "Lamplighter"}
	for _, tc := range []struct{ note, want string }{
		{"Paused by the owner until Monday", WaitPaused},
		{"waiting on CI for #12", WaitCI},
		{"until checks pass", WaitCI},
		{"design review round 2", WaitReview},
		{"go-live from the ops bot", WaitDeploy},
		{"Ferryman's answer wakes me", WaitBot},
		{"Lamplighter's own note", WaitOther},
		{"something else", WaitOther},
	} {
		if got := classifyWait(tc.note, bots, "Lamplighter"); got != tc.want {
			t.Errorf("classifyWait(%q) = %q, want %q", tc.note, got, tc.want)
		}
	}
}

// TestReadOrcaData builds tiny copies of Orca's stores and reads them, so a
// broken query fails here rather than on a live box.
func TestReadOrcaData(t *testing.T) {
	if _, err := exec.LookPath("sqlite3"); err != nil {
		t.Skip("no sqlite3 CLI")
	}
	dir := t.TempDir()
	sql := testStores()
	writeStores(t, dir, sql)
	before := map[string]string{}
	for file := range sql {
		b, err := os.ReadFile(filepath.Join(dir, file))
		must(t, err)
		before[file] = string(b)
	}
	d, err := ReadOrcaData(context.Background(), "", dir)
	must(t, err)
	if len(d.Items) != 2 || d.Items[0].Question != "Which colour?" || d.Items[1].Note != "waiting on CI" {
		t.Errorf("items = %+v", d.Items)
	}
	if len(d.Dispatches) != 1 || d.Dispatches[0].Coordinator != "lead-1" || d.Dispatches[0].Reported != 1 || d.Dispatches[0].Progress != "reading the docs" {
		t.Errorf("dispatches = %+v", d.Dispatches)
	}
	if len(d.Mail) != 2 {
		t.Fatalf("mail = %+v (want the two recent ones)", d.Mail)
	}
	for _, m := range d.Mail {
		switch m.Type {
		case "worker_done":
			if m.Dispatch != "ctx_1" || m.FromSession != "worker-1" || m.ToSession != "lead-1" {
				t.Errorf("worker_done = %+v", m)
			}
		case "handoff":
			if m.FromBot != "Ferryman" || m.FromSession != "lead-2" || m.ToSession != "lead-1" {
				t.Errorf("handoff = %+v", m)
			}
		}
	}
	if len(d.Questions) != 1 || d.Questions[0].Subject != "Which branch?" || d.Questions[0].Session != "worker-1" {
		t.Errorf("questions = %+v", d.Questions)
	}
	if len(d.Sessions) != 1 || d.Sessions[0].UsageResetsAt != 1900000000000 || d.Sessions[0].LastOutcome != "failure" {
		t.Errorf("sessions = %+v", d.Sessions)
	}
	for file, b := range before {
		after, err := os.ReadFile(filepath.Join(dir, file))
		must(t, err)
		if string(after) != b {
			t.Errorf("%s changed: reading must not write", file)
		}
	}
	// A folder that is not there: no data, and an error that says so.
	if _, err := ReadOrcaData(context.Background(), "", filepath.Join(dir, "nowhere")); err == nil {
		t.Error("no error for a missing folder")
	}
}

// testStores is SQL for tiny copies of Orca's three stores.
func testStores() map[string]string {
	return map[string]string{
		"bot-items.sqlite": `
create table items (uid text, chat_id text, status text, title text, last_activity_at integer, question_event integer, wait_event integer, snoozed_until integer);
create table item_events (id integer primary key, data text);
insert into item_events values (1, '{"text":"Which colour?"}'), (2, '{"note":"waiting on CI"}');
insert into items values ('i1','chat-1','needs_you','Pick a colour',5,1,null,null), ('i2','chat-1','waiting','Ship it',6,null,2,null),
  ('i3','chat-1','needs_you','Snoozed',7,null,null,99999999999999), ('i4','chat-1','done','Old',8,null,null,null);`,
		"orchestration.db": `
create table runs (id text, coordinator_orca_session_id text);
create table dispatch_contexts (id text, run_id text, assignee_handle text, assignee_orca_session_id text, creator_orca_session_id text, status text, progress_note text, created_at text);
create table worker_dispatches (dispatch_id text, state text);
create table messages (id text, type text, from_handle text, to_handle text, subject text, payload text, reply_to text, created_at text);
insert into runs values ('run_1', 'lead-1');
insert into dispatch_contexts values ('ctx_1','run_1','structworker_1','worker-1',null,'dispatched','reading the docs',datetime('now'));
insert into worker_dispatches values ('ctx_1','ready');
insert into messages values ('m1','worker_done','structworker_1','run:run_1','done','{"dispatchId":"ctx_1"}',null,datetime('now')),
  ('m2','handoff','orca_session_id:lead-2','run:run_1','yours','{"botRequest":{"from":"Ferryman"}}',null,datetime('now')),
  ('m3','question','structworker_1','run:run_1','Which branch?',null,null,datetime('now')),
  ('m4','question','structworker_1','run:run_1','Answered?',null,null,datetime('now')),
  ('m5','status','orca_session_id:lead-1','dispatch:ctx_1','yes',null,'m4',datetime('now')),
  ('m6','worker_done','structworker_1','run:run_1','old','{"dispatchId":"ctx_1"}',null,datetime('now','-1 hour'));`,
		"agent-session-domain.db": `
create table agent_session_records (session_id text, record_json text);
insert into agent_session_records values ('worker-1','{"usageLimitContinueCancel":{"resetsAt":1900000000000},"lastTurn":{"outcome":"failure","at":5}}'),
  ('fine','{"lastTurn":{"outcome":"success"}}');`,
	}
}

// writeStores creates each store in dir from its SQL with the sqlite3 CLI.
func writeStores(t *testing.T, dir string, sql map[string]string) {
	t.Helper()
	must(t, os.MkdirAll(dir, 0o755))
	for file, q := range sql {
		cmd := exec.Command("sqlite3", filepath.Join(dir, file), q)
		if b, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("%s: %v: %s", file, err, b)
		}
	}
}

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

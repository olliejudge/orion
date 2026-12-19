package city

import (
	"encoding/json"
	"fmt"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"
)

// Every private input below holds a marker; none may reach a public payload.
const marker = "SECRETMARK"

func mk(what string) string { return marker + "-" + what }

// fakeClock is a settable clock.
type fakeClock struct{ t time.Time }

func (c *fakeClock) now() time.Time            { return c.t }
func (c *fakeClock) add(d time.Duration)       { c.t = c.t.Add(d) }
func newClock() *fakeClock                     { return &fakeClock{t: time.UnixMilli(1_800_000_000_000)} }
func ms(c *fakeClock, ago time.Duration) int64 { return c.t.Add(-ago).UnixMilli() }

// orcaJSON builds the three orca CLI outputs for one machine, with markers
// in every field that may hold private text.
func orcaJSON(t *testing.T, c *fakeClock, agentState string, pr map[string]any) OrcaOutput {
	t.Helper()
	env := func(result any) []byte {
		b, err := json.Marshal(map[string]any{"id": "x", "ok": true, "result": result})
		if err != nil {
			t.Fatal(err)
		}
		return b
	}
	worktrees := []map[string]any{
		{
			"workspaceKind": "folder-workspace", "worktreeId": "folder:" + mk("home-id"), "hostId": "local",
			"repo": "Bots", "path": "/home/" + mk("homepath"), "branch": "", "bot": "Lamplighter", "botHome": true,
			"displayName": "Lamplighter", "lastActivityAt": ms(c, time.Minute), "createdAt": ms(c, time.Hour),
			"agents": []map[string]any{{
				"paneKey": "pane-chat", "orcaSessionId": "s1", "state": "done", "agentType": "claude",
				"prompt": mk("chat-prompt"), "taskTitle": nil, "displayName": nil, "conversationName": mk("chat-title"),
				"lastAssistantMessage": mk("chat-said"), "stateStartedAt": ms(c, time.Minute), "updatedAt": ms(c, time.Minute),
			}},
		},
		{
			"workspaceKind": "git", "worktreeId": "repo::/home/" + mk("wtpath"), "hostId": "local",
			"repo": "foghorn", "branch": "refs/heads/" + mk("branch"), "bot": "Lamplighter",
			"displayName": mk("ws-name"), "lastActivityAt": ms(c, 0), "createdAt": ms(c, time.Hour),
			"linkedPR": pr,
			"agents": []map[string]any{{
				"paneKey": "pane-worker", "parentPaneKey": "pane-chat", "orcaSessionId": "s2", "state": agentState,
				"agentType": "claude", "prompt": mk("worker-prompt"), "taskTitle": mk("task-title"),
				"displayName": mk("agent-display"), "conversationName": mk("conv"),
				"lastAssistantMessage": mk("worker-said"), "stateStartedAt": ms(c, 0), "updatedAt": ms(c, 0),
			}},
		},
		{
			"workspaceKind": "git", "worktreeId": "elsewhere", "hostId": "ssh:other", "repo": mk("other-host-repo"),
			"agents": []map[string]any{},
		},
	}
	return OrcaOutput{
		Hosts: env(map[string]any{"hosts": []map[string]any{{"kind": "local", "machineName": "harbour", "platform": "linux"}}}),
		Bots: env(map[string]any{
			"bots":    []map[string]any{{"id": "b1", "name": "Lamplighter", "agent": "claude", "specialty": mk("specialty")}},
			"clients": []map[string]any{{"name": "attic", "onClient": mk("client-id"), "bots": []map[string]any{{"id": "b2", "name": "Clockmaker"}}}},
		}),
		PS: env(map[string]any{"worktrees": worktrees}),
	}
}

// story runs a feed through every kind of change and returns every public
// and private message it produced.
func story(t *testing.T) (public, private []string) {
	t.Helper()
	c := newClock()
	f := New(Options{Now: c.now, Version: "test"})
	_, pubCh, cancelPub := f.Subscribe(false)
	defer cancelPub()
	_, privCh, cancelPriv := f.Subscribe(true)
	defer cancelPriv()

	f.SetProjects([]string{"foghorn"})
	report := func(state string, pr map[string]any) {
		t.Helper()
		r, err := BuildReport(orcaJSON(t, c, state, pr), "", 5*time.Second, c.now())
		if err != nil {
			t.Fatal(err)
		}
		if err := f.Report(r, ""); err != nil {
			t.Fatal(err)
		}
	}
	report("done", nil)
	c.add(5 * time.Second)
	report("working", nil)
	c.add(5 * time.Second)
	report("blocked", nil)
	c.add(5 * time.Second)
	report("done", map[string]any{"number": 7, "state": "OPEN", "title": mk("pr-title"), "url": "https://example.invalid/" + mk("pr-url")})
	f.AddGit([]GitEvent{{TS: c.now().UnixMilli(), Kind: "commit", Project: "foghorn", Branch: "refs/heads/" + mk("branch"), Sha: mk("sha"), Subject: mk("subject"), Files: 2}})
	c.add(5 * time.Second)
	report("done", map[string]any{"number": 7, "state": "MERGED", "title": mk("pr-title")})
	f.AddGit([]GitEvent{{TS: c.now().UnixMilli(), Kind: "merge", Project: "foghorn", Branch: "main", Sha: mk("merge-sha"), Files: 2}})
	f.SetProjects([]string{"foghorn", "gaslight"})
	c.add(time.Minute) // silence: the machine goes offline
	f.Tick()

	drain := func(ch <-chan Message) []string {
		var out []string
		for {
			select {
			case m := <-ch:
				out = append(out, string(m.Data))
			default:
				return out
			}
		}
	}
	public = append(drain(pubCh), string(mustJSON(f.Snapshot(false))))
	private = append(drain(privCh), string(mustJSON(f.Snapshot(true))))
	return public, private
}

func TestPublicPayloadsCarryNoPrivateText(t *testing.T) {
	public, private := story(t)
	if len(public) < 5 {
		t.Fatalf("only %d public messages; the story should produce more", len(public))
	}
	for _, msg := range public {
		if strings.Contains(msg, marker) {
			i := strings.Index(msg, marker)
			t.Errorf("public payload leaks private text near %q", msg[max(0, i-80):min(len(msg), i+40)])
		}
		if strings.Contains(msg, `"private"`) {
			t.Errorf("public payload has a private field: %.200s", msg)
		}
		for _, s := range []string{"refs/heads", "/home/", "example.invalid"} {
			if strings.Contains(msg, s) {
				t.Errorf("public payload contains %q", s)
			}
		}
	}
	// The private view does carry them: the test would be vacuous otherwise.
	all := strings.Join(private, "\n")
	for _, want := range []string{"task-title", "worker-prompt", "worker-said", "branch", "ws-name", "pr-title", "subject", "sha"} {
		if !strings.Contains(all, mk(want)) {
			t.Errorf("private view lacks %s", mk(want))
		}
	}
	// What must never reach either view: paths, other hosts, bot specialties.
	for _, never := range []string{"homepath", "wtpath", "other-host-repo", "specialty", "client-id"} {
		if strings.Contains(all, mk(never)) {
			t.Errorf("private view carries %s, which no view needs", mk(never))
		}
	}
}

func TestPublicEventsCoverTheStory(t *testing.T) {
	public, _ := story(t)
	var kinds []string
	for _, msg := range public {
		var d struct {
			Type   string  `json:"type"`
			Events []Event `json:"events"`
		}
		if err := json.Unmarshal([]byte(msg), &d); err != nil {
			t.Fatal(err)
		}
		if d.Type == "delta" {
			for _, e := range d.Events {
				kinds = append(kinds, e.Kind)
			}
		}
	}
	for _, want := range []string{EvMachineOnline, EvAgentStarted, EvAgentWaiting, EvAgentFinished, EvPROpened, EvCommit, EvPRMerged, EvMerge, EvProjectAdded, EvMachineOffline} {
		if !slices.Contains(kinds, want) {
			t.Errorf("no %s event; got %v", want, kinds)
		}
	}
}

// publicStringFields lists every string reachable in a public payload, by
// type and field. A new string field fails this test until it is either
// put under a Private struct or judged safe and added here.
var publicStringFields = []string{
	"Agent.Activity", "Agent.AgentType", "Agent.Bot", "Agent.ID", "Agent.Lead", "Agent.Machine", "Agent.Name",
	"Agent.Parent", "Agent.Project", "Agent.Role", "Agent.State", "Agent.Stuck", "Agent.WaitCode", "Agent.Workspace",
	"Bot.AgentType", "Bot.ID", "Bot.Machine", "Bot.Name", "Bot.Project", "Bot.State",
	"Delta.Type", "Delta.Version", "Delta.View",
	"Event.Agent", "Event.Bot", "Event.Code", "Event.Kind", "Event.Machine", "Event.Project", "Event.ToAgent",
	"Event.ToBot", "Event.Version", "Event.Workspace",
	"Machine.ID", "Machine.Name", "Machine.Platform",
	"PR.State",
	"Project.ID", "Project.Name", "Project.Sources", "Project.State",
	"Removed.Agents", "Removed.Bots", "Removed.Machines", "Removed.Projects", "Removed.Workspaces",
	"Snapshot.Type", "Snapshot.Version", "Snapshot.View",
	"Workspace.Bot", "Workspace.ID", "Workspace.Machine", "Workspace.Project", "Workspace.State",
}

func TestPublicStringFieldsAreReviewed(t *testing.T) {
	var got []string
	seen := map[reflect.Type]bool{}
	var walk func(reflect.Type)
	walk = func(tp reflect.Type) {
		for tp.Kind() == reflect.Pointer || tp.Kind() == reflect.Slice {
			tp = tp.Elem()
		}
		if tp.Kind() != reflect.Struct || seen[tp] {
			return
		}
		seen[tp] = true
		for i := range tp.NumField() {
			fd := tp.Field(i)
			if fd.Name == "Private" {
				continue // dropped by Public
			}
			ft := fd.Type
			for ft.Kind() == reflect.Pointer || ft.Kind() == reflect.Slice {
				ft = ft.Elem()
			}
			if ft.Kind() == reflect.String {
				got = append(got, tp.Name()+"."+fd.Name)
			}
			walk(fd.Type)
		}
	}
	walk(reflect.TypeFor[Snapshot]())
	walk(reflect.TypeFor[Delta]())
	slices.Sort(got)
	got = slices.Compact(got)
	if !slices.Equal(got, publicStringFields) {
		t.Errorf("public string fields changed:\n got %v\nwant %v", got, publicStringFields)
	}
}

func TestPublicCopiesDoNotShareMemory(t *testing.T) {
	_, _ = story(t)
	e := Entities{Workspaces: []Workspace{{ID: "w", PR: &PR{Number: 1}, Private: &WorkspacePrivate{Branch: mk("b")}}}}
	p := publicEntities(e)
	p.Workspaces[0].PR.Number = 2
	if e.Workspaces[0].PR.Number != 1 || e.Workspaces[0].Private == nil {
		t.Fatal("publicEntities changed its input")
	}
	if s := fmt.Sprint(p); strings.Contains(s, marker) {
		t.Fatal("publicEntities kept private text")
	}
}

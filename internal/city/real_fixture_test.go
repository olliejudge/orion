package city

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"
)

// docs/city/fixtures/real-public.jsonl is a real session on a real box,
// recorded with --city-record and cut down to the public stream, then made
// anonymous: this repo is public and the box's projects and bots are not,
// so every name, id and PR number is replaced by a stand-in. Its states,
// codes, counts, events and timing are as they happened.
//
// To make it again from a new recording (which holds private data and must
// stay out of the repo):
//
//	ORION_CITY_REAL_RECORDING=/path/rec.jsonl go test ./internal/city -run TestRealFixture -update
const realFixture = "../../docs/city/fixtures/real-public.jsonl"

// TestRealFixture runs the public redaction over the real fixture: it must
// change nothing, and every string in it must be a stand-in name, an id, a
// code or a known label.
func TestRealFixture(t *testing.T) {
	if src := os.Getenv("ORION_CITY_REAL_RECORDING"); src != "" {
		makeRealFixture(t, src)
	}
	b, err := os.ReadFile(realFixture)
	if err != nil {
		t.Fatal(err)
	}
	lines := bytes.Split(bytes.TrimSpace(b), []byte("\n"))
	if len(lines) < 10 {
		t.Fatalf("only %d lines", len(lines))
	}
	var sawSnapshot bool
	seen := map[string]bool{}
	for n, line := range lines {
		var head struct{ Type, View string }
		must(t, json.Unmarshal(line, &head))
		if head.View != ViewPublic {
			t.Fatalf("line %d is in the %q view", n+1, head.View)
		}
		var again []byte
		switch head.Type {
		case "snapshot":
			var s Snapshot
			must(t, json.Unmarshal(line, &s))
			again = mustJSON(nilToEmptySnap(s.Public()))
			sawSnapshot = true
			for _, a := range s.Agents {
				seen["state:"+string(a.State)] = true
				seen["wait:"+a.WaitCode] = a.WaitCode != "" || seen["wait:"]
				if a.Lead != "" {
					seen["lead"] = true
				}
			}
		case "delta":
			var d Delta
			must(t, json.Unmarshal(line, &d))
			again = mustJSON(nilToEmpty(d.Public()))
			for _, e := range d.Events {
				seen["event:"+e.Kind] = true
			}
		default:
			t.Fatalf("line %d: type %q", n+1, head.Type)
		}
		if !bytes.Equal(again, line) {
			t.Errorf("line %d changes under the public redaction:\n got %.300s\nwant %.300s", n+1, again, line)
		}
		var v any
		must(t, json.Unmarshal(line, &v))
		checkStrings(t, n+1, "", v)
	}
	if !sawSnapshot {
		t.Error("no snapshot line")
	}
	// The fixture is worth having only if it shows the new data.
	for _, want := range []string{"state:working", "state:waiting", "lead", "event:agent.started"} {
		if !seen[want] {
			t.Errorf("the real fixture shows no %s", want)
		}
	}
}

var (
	reStandIn = regexp.MustCompile(`^(machine|project|bot)-\d+$`)
	reID      = regexp.MustCompile(`^[mpbwa]-\d{12}$`)
	reLabels  = []string{
		"snapshot", "delta", "public", "fixture", "git", "orca", "chat", "worker", "open", "merged", "closed",
		"linux", "darwin", "windows", "claude", "codex", "agent",
		string(Idle), string(Working), string(Waiting), string(Finished), string(Stuck),
		StuckFailed, StuckStopped, StuckUsageLimit, StuckError,
		WaitOwner, WaitCI, WaitReview, WaitBot, WaitDeploy, WaitPaused, WaitOther,
		ActReading, ActEditing, ActRunning, ActTesting, ActReviewing, ActTalking, ActThinking,
		EvMachineOnline, EvMachineOffline, EvProjectAdded, EvProjectRemoved, EvBotAdded, EvBotRemoved,
		EvWorkspaceOpened, EvWorkspaceClosed, EvAgentStarted, EvAgentWaiting, EvAgentFinished, EvAgentClosed,
		EvAgentStuck, EvAgentReported, EvBotHandoff, EvVersion, EvPROpened, EvPRMerged, EvPRClosed, EvCommit, EvMerge,
	}
)

// checkStrings fails on any string that is not a stand-in, an id or a label.
func checkStrings(t *testing.T, line int, path string, v any) {
	t.Helper()
	switch x := v.(type) {
	case map[string]any:
		if _, ok := x["private"]; ok {
			t.Errorf("line %d: %s has a private object", line, path)
		}
		for k, e := range x {
			checkStrings(t, line, path+"."+k, e)
		}
	case []any:
		for _, e := range x {
			checkStrings(t, line, path+"[]", e)
		}
	case string:
		if !reStandIn.MatchString(x) && !reID.MatchString(x) && !slices.Contains(reLabels, x) {
			t.Errorf("line %d: %s holds %q, which is not a stand-in, an id or a code", line, path, x)
		}
	}
}

// makeRealFixture plays a recording through a feed on a fake clock and
// writes its public stream, made anonymous, to realFixture.
func makeRealFixture(t *testing.T, src string) {
	t.Helper()
	if !*update {
		t.Fatal("ORION_CITY_REAL_RECORDING needs -update")
	}
	raw, err := os.ReadFile(src)
	must(t, err)
	var recs []recordLine
	sc := bufio.NewScanner(bytes.NewReader(raw))
	sc.Buffer(make([]byte, 0, 1<<20), maxReportBytes)
	for sc.Scan() {
		var l recordLine
		must(t, json.Unmarshal(sc.Bytes(), &l))
		recs = append(recs, l)
	}
	must(t, sc.Err())
	var base int64
	for _, l := range recs {
		if l.Report != nil {
			base = l.Report.SentAt - l.At
			break
		}
	}
	if base == 0 {
		t.Fatal("the recording has no report")
	}
	c := &fakeClock{t: time.UnixMilli(base)}
	f := New(Options{Now: c.now, Version: "fixture"})
	_, ch, cancel := f.Subscribe(false)
	defer cancel()
	var out [][]byte
	drain := func() {
		for {
			select {
			case m := <-ch:
				out = append(out, m.Data)
			default:
				return
			}
		}
	}
	for _, l := range recs {
		for at := time.UnixMilli(base + l.At); c.now().Add(tickEvery).Before(at); {
			c.add(tickEvery)
			f.Tick()
			drain()
		}
		c.t = time.UnixMilli(base + l.At)
		if l.Projects != nil {
			f.SetProjects(l.Projects)
		}
		if l.Report != nil {
			must(t, f.Report(*l.Report, ""))
		}
		if l.Git != nil {
			f.AddGit(l.Git)
		}
		drain()
	}
	out = append(out, mustJSON(f.Snapshot(false)))

	a := newAnonymizer(base)
	var buf bytes.Buffer
	for _, m := range out {
		buf.Write(a.line(t, m))
		buf.WriteByte('\n')
	}
	// By hand is not enough: no private text of the recording may survive.
	for _, s := range privateStrings(recs) {
		if bytes.Contains(buf.Bytes(), []byte(s)) {
			t.Fatalf("the fixture would carry private text from the recording (%d bytes long)", len(s))
		}
	}
	must(t, os.WriteFile(realFixture, buf.Bytes(), 0o644))
}

// privateStrings lists every string in a recording that names or says
// something: the fixture may hold none of them.
func privateStrings(recs []recordLine) []string {
	var ss []string
	add := func(xs ...string) {
		for _, x := range xs {
			x = strings.TrimSpace(x)
			// Short words (claude, done, open) are labels the fixture may share.
			if len([]rune(x)) >= 4 && !slices.Contains(reLabels, x) {
				ss = append(ss, x)
			}
		}
	}
	for _, l := range recs {
		add(l.Projects...)
		for _, g := range l.Git {
			add(g.Project, g.Branch, g.Sha, g.Subject)
		}
		r := l.Report
		if r == nil {
			continue
		}
		add(r.Machine.Name)
		for _, b := range r.Bots {
			add(b.ID, b.Name)
		}
		for _, p := range r.Peers {
			add(p.Name)
			for _, b := range p.Bots {
				add(b.ID, b.Name)
			}
		}
		for _, w := range r.Workspaces {
			add(w.ID, w.Project, w.Bot, w.Name, w.Branch)
			if w.PR != nil {
				add(w.PR.Title, w.PR.URL)
			}
			for _, ag := range w.Agents {
				add(ag.ID, ag.Parent, ag.Title, ag.Task, ag.LastSaid, ag.Lead, ag.Status)
				if ag.Wait != nil {
					add(ag.Wait.Question)
				}
			}
		}
		for _, m := range r.Mail {
			add(m.ID, m.Agent, m.Bot, m.ToBot, m.ToAgent)
		}
	}
	slices.Sort(ss)
	return slices.Compact(ss)
}

// anonymizer replaces names, ids and PR numbers with stand-ins, the same
// one each time, numbered in order of first sight; and moves times so the
// recording starts at the synthetic fixtures' epoch.
type anonymizer struct {
	ids, names map[string]string
	botNames   map[string]string // stand-in bot id → stand-in name
	prs        map[int]int
	count      map[string]int
	shift      int64
}

func newAnonymizer(base int64) *anonymizer {
	return &anonymizer{ids: map[string]string{}, names: map[string]string{}, botNames: map[string]string{}, prs: map[int]int{},
		count: map[string]int{}, shift: 1_800_000_000_000 - base}
}

func (a *anonymizer) id(s string) string {
	if s == "" {
		return ""
	}
	if x, ok := a.ids[s]; ok {
		return x
	}
	p := s[:2]
	a.count[p]++
	x := fmt.Sprintf("%s%012d", p, a.count[p])
	a.ids[s] = x
	return x
}

func (a *anonymizer) name(kind, s string) string {
	k := kind + "\x00" + s
	if x, ok := a.names[k]; ok {
		return x
	}
	a.count[kind]++
	x := fmt.Sprintf("%s-%d", kind, a.count[kind])
	a.names[k] = x
	return x
}

func (a *anonymizer) pr(n int) int {
	if n == 0 {
		return 0
	}
	if x, ok := a.prs[n]; ok {
		return x
	}
	x := len(a.prs) + 1
	a.prs[n] = x
	return x
}

func (a *anonymizer) t(ms int64) int64 {
	if ms == 0 {
		return 0
	}
	return ms + a.shift
}

func (a *anonymizer) idList(xs []string) {
	for i := range xs {
		xs[i] = a.id(xs[i])
	}
}

func (a *anonymizer) entities(e *Entities) {
	for i := range e.Machines {
		m := &e.Machines[i]
		m.ID, m.Name, m.LastSeen = a.id(m.ID), a.name("machine", m.Name), a.t(m.LastSeen)
	}
	for i := range e.Projects {
		p := &e.Projects[i]
		p.ID, p.Name, p.LastActivity = a.id(p.ID), a.name("project", strings.ToLower(p.Name)), a.t(p.LastActivity)
	}
	for i := range e.Bots {
		b := &e.Bots[i]
		b.Name = a.name("bot", strings.ToLower(b.Name))
		b.ID, b.Machine, b.Project, b.LastActivity = a.id(b.ID), a.id(b.Machine), a.id(b.Project), a.t(b.LastActivity)
		a.botNames[b.ID] = b.Name
	}
	for i := range e.Workspaces {
		w := &e.Workspaces[i]
		w.ID, w.Machine, w.Project, w.Bot = a.id(w.ID), a.id(w.Machine), a.id(w.Project), a.id(w.Bot)
		w.CreatedAt, w.LastActivity = a.t(w.CreatedAt), a.t(w.LastActivity)
		if w.PR != nil {
			w.PR.Number = a.pr(w.PR.Number)
		}
	}
	for i := range e.Agents {
		g := &e.Agents[i]
		g.ID, g.Machine, g.Workspace, g.Project = a.id(g.ID), a.id(g.Machine), a.id(g.Workspace), a.id(g.Project)
		g.Bot, g.Parent, g.Lead = a.id(g.Bot), a.id(g.Parent), a.id(g.Lead)
		g.Since, g.LastActivity = a.t(g.Since), a.t(g.LastActivity)
		// An agent is named after its bot, else its type.
		if n, ok := a.botNames[g.Bot]; ok {
			g.Name = n
		} else if g.Bot != "" || !slices.Contains(reLabels, g.Name) {
			g.Name = "agent"
		}
	}
}

func (a *anonymizer) events(evs []Event) {
	for i := range evs {
		e := &evs[i]
		e.TS = a.t(e.TS)
		e.Machine, e.Project, e.Bot, e.Workspace, e.Agent = a.id(e.Machine), a.id(e.Project), a.id(e.Bot), a.id(e.Workspace), a.id(e.Agent)
		e.ToBot, e.ToAgent, e.PR = a.id(e.ToBot), a.id(e.ToAgent), a.pr(e.PR)
	}
}

// line anonymizes one public message. Bot stand-ins are kept across
// messages, so an agent in a delta without its bot is still named after it.
func (a *anonymizer) line(t *testing.T, m []byte) []byte {
	t.Helper()
	var head struct{ Type string }
	must(t, json.Unmarshal(m, &head))
	switch head.Type {
	case "snapshot":
		var s Snapshot
		must(t, json.Unmarshal(m, &s))
		s.TS = a.t(s.TS)
		a.entities(&s.Entities)
		a.events(s.Events)
		return mustJSON(nilToEmptySnap(s))
	default:
		var d Delta
		must(t, json.Unmarshal(m, &d))
		d.TS = a.t(d.TS)
		a.entities(&d.Upsert)
		a.events(d.Events)
		r := &d.Remove
		a.idList(r.Machines)
		a.idList(r.Projects)
		a.idList(r.Bots)
		a.idList(r.Workspaces)
		a.idList(r.Agents)
		return mustJSON(nilToEmpty(d))
	}
}

package city

import (
	"context"
	"encoding/json"
	"io"
	"slices"
	"sync"
	"time"
)

// tickEvery is how often the feed re-derives the world with no new input,
// so machines go offline and finished agents go idle on time.
const tickEvery = 2 * time.Second

// subBuffer is how many messages a slow subscriber may fall behind before
// it is dropped (its stream then starts again from a snapshot).
const subBuffer = 64

// GitEvent is a commit or merge Orion saw in a project it maps.
type GitEvent struct {
	TS      int64  `json:"ts"`
	Kind    string `json:"kind"` // commit or merge
	Project string `json:"project"`
	Branch  string `json:"branch,omitempty"`
	Sha     string `json:"sha,omitempty"`
	Subject string `json:"subject,omitempty"`
	Files   int    `json:"files,omitempty"`
}

// Options configures a Feed.
type Options struct {
	// Now is the clock; nil means time.Now.
	Now func() time.Time
	// Record, if set, gets every input as a line of JSON, in the format
	// Replay plays (see replay.go). It holds private data.
	Record io.Writer
	// Version is the serving Orion's version, set on snapshots.
	Version string
}

// Feed is the live city model. It is safe for concurrent use.
type Feed struct {
	opt   Options
	now   func() time.Time
	start time.Time

	mu          sync.Mutex
	reports     map[string]*received
	gitProjects []string
	world       Entities // private
	pub         Entities
	seq         uint64
	evID        uint64
	events      []Event // private, oldest first, ≤ maxEvents
	subs        map[*sub]struct{}
	mailSeen    map[string]int64 // hashed mail id → when it was sent (reporter clock)
}

// mailKeep is how long a mail id is remembered, so a reporter re-sending
// its recent mail does not repeat an event. Reporters send less than this.
const mailKeep = time.Hour

type sub struct {
	ch      chan Message
	private bool
}

// Message is one JSON message of a stream, with its seq.
type Message struct {
	Seq  uint64
	Data []byte
}

// New returns an empty Feed.
func New(opt Options) *Feed {
	now := opt.Now
	if now == nil {
		now = time.Now
	}
	f := &Feed{opt: opt, now: now, reports: map[string]*received{}, subs: map[*sub]struct{}{}, mailSeen: map[string]int64{}}
	f.start = now()
	f.world = build(f.start, f.reports, nil)
	f.pub = publicEntities(f.world)
	return f
}

// Run re-derives the world every couple of seconds until ctx is done.
func (f *Feed) Run(ctx context.Context) {
	t := time.NewTicker(tickEvery)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			f.mu.Lock()
			for s := range f.subs {
				close(s.ch)
				delete(f.subs, s)
			}
			f.mu.Unlock()
			return
		case <-t.C:
			f.Tick()
		}
	}
}

// Tick re-derives the world from the inputs it has.
func (f *Feed) Tick() {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.update(nil)
}

// Report takes a machine's report. machine, if not empty, is the name the
// reporter's credentials belong to, and overrides the report's own.
func (f *Feed) Report(r Report, machine string) error {
	if machine != "" {
		r.Machine.Name = machine
	}
	if err := r.Validate(); err != nil {
		return err
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	f.record(recordLine{Report: &r})
	k := key(r.Machine.Name)
	prev, had := f.reports[k]
	// Mail becomes news only from a machine that was online already: a
	// machine coming online (or the server starting) just learns its mail.
	news := had && prev.online(f.now())
	evs := f.mailEvents(r, news)
	f.reports[k] = &received{Report: r, at: f.now()}
	f.update(evs)
	return nil
}

// mailEvents turns a report's mail it has not seen into events. f.mu is held.
func (f *Feed) mailEvents(r Report, news bool) []Event {
	m := key(r.Machine.Name)
	mid := machineID(r.Machine.Name)
	var evs []Event
	for _, ml := range r.Mail {
		hid := id("mail-", m, ml.ID)
		if _, ok := f.mailSeen[hid]; ok {
			continue
		}
		f.mailSeen[hid] = ml.At
		if !news {
			continue
		}
		ev := Event{TS: ml.At, Machine: mid}
		if ml.Bot != "" {
			ev.Bot = botID(m, ml.Bot)
		}
		if ml.ToBot != "" {
			ev.ToBot = botID(m, ml.ToBot)
		}
		switch ml.Kind {
		case "report":
			ev.Kind = EvAgentReported
			if ml.Agent != "" {
				ev.Agent = id("a-", m, ml.Agent)
			}
			if ml.ToAgent != "" {
				ev.ToAgent = id("a-", m, ml.ToAgent)
			}
		case "handoff":
			ev.Kind = EvBotHandoff
		default:
			continue
		}
		for _, a := range f.world.Agents {
			if a.ID == ev.Agent {
				ev.Workspace, ev.Project = a.Workspace, a.Project
				break
			}
		}
		evs = append(evs, ev)
	}
	// Forget ids long past, on the reporter's clock.
	for k, at := range f.mailSeen {
		if r.SentAt-at > mailKeep.Milliseconds() {
			delete(f.mailSeen, k)
		}
	}
	return evs
}

// SetVersion sets the serving Orion's version. A change is a version event
// on the stream, and every snapshot and delta carries the version, so a
// page can reload itself when the server it talks to has been replaced.
func (f *Feed) SetVersion(v string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if v == f.opt.Version {
		return
	}
	f.opt.Version = v
	f.update([]Event{{Kind: EvVersion, Version: v}})
}

// SetProjects sets the git projects Orion maps, by name. A project that
// joins or leaves after the first call is an event.
func (f *Feed) SetProjects(names []string) {
	names = slices.Clone(names)
	slices.Sort(names)
	names = slices.Compact(names)
	f.mu.Lock()
	defer f.mu.Unlock()
	if slices.Equal(names, f.gitProjects) && f.gitProjects != nil {
		return
	}
	f.record(recordLine{Projects: names})
	var evs []Event
	if f.gitProjects != nil {
		for _, n := range names {
			if !slices.Contains(f.gitProjects, n) {
				evs = append(evs, Event{Kind: EvProjectAdded, Project: projectID(n)})
			}
		}
		for _, n := range f.gitProjects {
			if !slices.Contains(names, n) {
				evs = append(evs, Event{Kind: EvProjectRemoved, Project: projectID(n)})
			}
		}
	}
	if names == nil {
		names = []string{}
	}
	f.gitProjects = names
	f.update(evs)
}

// AddGit adds commits and merges. Each is attributed to the Orca workspace
// on the same project and branch, when there is one.
func (f *Feed) AddGit(gs []GitEvent) {
	if len(gs) == 0 {
		return
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	f.record(recordLine{Git: gs})
	evs := make([]Event, 0, len(gs))
	for _, g := range gs {
		kind := EvCommit
		if g.Kind == "merge" {
			kind = EvMerge
		}
		ev := Event{
			TS: g.TS, Kind: kind, Project: projectID(g.Project), Files: g.Files,
			Private: &EventPrivate{Text: clip(g.Subject, maxPrivateTextRune), Sha: g.Sha, Branch: trimRef(g.Branch)},
		}
		if b := trimRef(g.Branch); b != "" {
			for _, w := range f.world.Workspaces {
				if w.Project == ev.Project && w.Private != nil && w.Private.Branch == b {
					ev.Machine, ev.Bot, ev.Workspace = w.Machine, w.Bot, w.ID
					break
				}
			}
		}
		evs = append(evs, ev)
	}
	f.update(evs)
}

// update re-derives the world, adds extra events to the ones the change
// implies, and sends the delta to every subscriber. f.mu is held.
func (f *Feed) update(extra []Event) {
	now := f.now()
	next := build(now, f.reports, f.gitProjects)
	evs := append(diffEvents(f.world, next), extra...)
	for i := range evs {
		f.evID++
		evs[i].ID = f.evID
		if evs[i].TS == 0 {
			evs[i].TS = now.UnixMilli()
		}
	}
	nextPub := publicEntities(next)
	privUp, privRm := diffEntities(f.world, next)
	pubUp, pubRm := diffEntities(f.pub, nextPub)
	f.world, f.pub = next, nextPub
	f.events = append(f.events, evs...)
	if over := len(f.events) - maxEvents; over > 0 {
		f.events = slices.Delete(f.events, 0, over)
	}
	priv := Delta{Type: "delta", View: ViewPrivate, TS: now.UnixMilli(), Version: f.opt.Version, Upsert: privUp, Remove: privRm, Events: evs, Totals: totals(next)}
	if priv.empty() {
		return
	}
	f.seq++
	priv.Seq = f.seq
	pub := Delta{Type: "delta", View: ViewPublic, Seq: f.seq, TS: priv.TS, Version: priv.Version, Upsert: pubUp, Remove: pubRm, Events: publicEvents(evs), Totals: priv.Totals}
	var privMsg, pubMsg []byte
	for s := range f.subs {
		msg := Message{Seq: f.seq}
		if s.private {
			if privMsg == nil {
				privMsg = mustJSON(nilToEmpty(priv))
			}
			msg.Data = privMsg
		} else {
			if pub.empty() {
				continue
			}
			if pubMsg == nil {
				pubMsg = mustJSON(nilToEmpty(pub))
			}
			msg.Data = pubMsg
		}
		select {
		case s.ch <- msg:
		default:
			close(s.ch)
			delete(f.subs, s)
		}
	}
}

// Snapshot returns the world in the private or public view.
func (f *Feed) Snapshot(private bool) Snapshot {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.snapshot(private)
}

func (f *Feed) snapshot(private bool) Snapshot {
	s := Snapshot{
		Type: "snapshot", View: ViewPrivate, Seq: f.seq, TS: f.now().UnixMilli(), Version: f.opt.Version,
		Entities: f.world, Totals: totals(f.world), Events: slices.Clone(f.events),
	}
	if !private {
		s = s.Public()
	}
	return nilToEmptySnap(s)
}

// Subscribe returns the current snapshot as JSON and a channel of later
// deltas as JSON, with nothing missed between them. The channel is closed
// when the subscriber falls too far behind or the feed stops; take a new
// subscription then. cancel ends it.
func (f *Feed) Subscribe(private bool) (snapshot Message, deltas <-chan Message, cancel func()) {
	f.mu.Lock()
	defer f.mu.Unlock()
	s := &sub{ch: make(chan Message, subBuffer), private: private}
	f.subs[s] = struct{}{}
	return Message{Seq: f.seq, Data: mustJSON(f.snapshot(private))}, s.ch, func() {
		f.mu.Lock()
		defer f.mu.Unlock()
		if _, ok := f.subs[s]; ok {
			delete(f.subs, s)
			close(s.ch)
		}
	}
}

func mustJSON(v any) []byte {
	b, err := json.Marshal(v)
	if err != nil {
		panic(err) // the wire types always marshal
	}
	return b
}

// nilToEmpty makes nil slices marshal as [] rather than null.
func nilToEmpty(d Delta) Delta {
	d.Upsert = emptyEntities(d.Upsert)
	if d.Events == nil {
		d.Events = []Event{}
	}
	return d
}

func nilToEmptySnap(s Snapshot) Snapshot {
	s.Entities = emptyEntities(s.Entities)
	if s.Events == nil {
		s.Events = []Event{}
	}
	return s
}

func emptyEntities(e Entities) Entities {
	if e.Machines == nil {
		e.Machines = []Machine{}
	}
	if e.Projects == nil {
		e.Projects = []Project{}
	}
	for i := range e.Projects {
		if e.Projects[i].Sources == nil {
			e.Projects[i].Sources = []string{}
		}
	}
	if e.Bots == nil {
		e.Bots = []Bot{}
	}
	if e.Workspaces == nil {
		e.Workspaces = []Workspace{}
	}
	if e.Agents == nil {
		e.Agents = []Agent{}
	}
	return e
}

// recordLine is one line of a recording, and of a replay file.
type recordLine struct {
	At       int64      `json:"at"` // ms since the recording started
	Report   *Report    `json:"report,omitempty"`
	Projects []string   `json:"projects,omitempty"`
	Git      []GitEvent `json:"git,omitempty"`
}

func (f *Feed) record(l recordLine) {
	if f.opt.Record == nil {
		return
	}
	l.At = f.now().Sub(f.start).Milliseconds()
	if l.Projects == nil && l.Report == nil && l.Git == nil {
		return
	}
	b := mustJSON(l)
	_, _ = f.opt.Record.Write(append(b, '\n'))
}

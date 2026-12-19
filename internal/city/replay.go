package city

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math/rand/v2"
	"time"
)

// Replay plays a recording (Options.Record's format: one recordLine of JSON
// per line) into f at its original pace, shifting each report's times so it
// reads as sent now. It returns at the end of the file, leaving the last
// state in place, or when ctx is done.
func Replay(ctx context.Context, r io.Reader, f *Feed) error {
	sc := bufio.NewScanner(r)
	sc.Buffer(make([]byte, 0, 1<<20), maxReportBytes)
	start := time.Now()
	for n := 1; sc.Scan(); n++ {
		var l recordLine
		if err := json.Unmarshal(sc.Bytes(), &l); err != nil {
			return fmt.Errorf("replay line %d: %w", n, err)
		}
		if wait := time.Until(start.Add(time.Duration(l.At) * time.Millisecond)); wait > 0 {
			select {
			case <-ctx.Done():
				return nil
			case <-time.After(wait):
			}
		}
		now := time.Now().UnixMilli()
		if l.Projects != nil {
			f.SetProjects(l.Projects)
		}
		if l.Report != nil {
			shiftReport(l.Report, now-l.Report.SentAt)
			if err := f.Report(*l.Report, ""); err != nil {
				return fmt.Errorf("replay line %d: %w", n, err)
			}
		}
		if l.Git != nil {
			for i := range l.Git {
				l.Git[i].TS = now
			}
			f.AddGit(l.Git)
		}
	}
	return sc.Err()
}

func shiftReport(r *Report, d int64) {
	shift := func(t *int64) {
		if *t != 0 {
			*t += d
		}
	}
	shift(&r.SentAt)
	for i := range r.Workspaces {
		w := &r.Workspaces[i]
		shift(&w.CreatedAt)
		shift(&w.LastActivity)
		for j := range w.Agents {
			shift(&w.Agents[j].StateSince)
			shift(&w.Agents[j].UpdatedAt)
		}
	}
	for i := range r.Mail {
		shift(&r.Mail[i].At)
	}
}

// Synthetic is a made-up city: two machines, six bots, six projects, and
// workers that start, wait, finish, commit, open and merge PRs. Every name
// and text in it is invented. The same seed gives the same story.
type Synthetic struct {
	rng   *rand.Rand
	now   func() time.Time
	step  int
	seq   int
	mach  []*synthMachine
	repos []string
}

type synthMachine struct {
	name, platform string
	bots           []string
	offlineUntil   int // step; the machine sends nothing before it
	ws             []*synthWS
	mail           []ReportMail // the last few hand-overs, re-sent with each report
}

type synthWS struct {
	id, project, bot, branch, name string
	home                           bool
	created, last                  int64
	pr                             *ReportPR
	agents                         []*synthAgent
	closeAt                        int  // step at which it closes; 0 = open
	stalled                        bool // working but silent: the city shows it stuck
}

type synthAgent struct {
	id, state, title, task, said string
	since, updated               int64
	lead, activity, stuck        string
	wait                         *ReportWait
	status                       string
}

var (
	synthVerbs = []string{"Tune", "Rebuild", "Polish", "Untangle", "Light", "Chart", "Repair", "Survey"}
	synthActs  = []string{ActReading, ActEditing, ActEditing, ActRunning, ActTesting, ActReviewing, ActTalking, ActThinking}
	synthWaits = []string{WaitCI, WaitCI, WaitReview, WaitBot, WaitDeploy}
	synthStuck = []string{StuckFailed, StuckStopped, StuckUsageLimit, StuckError}
	synthNouns = []string{"lamp posts", "tide tables", "ferry timetable", "fog index", "printing press", "omnibus routes", "clock tower", "harbour wall"}
)

// NewSynthetic returns a generator; now is the clock its times use.
func NewSynthetic(seed uint64, now func() time.Time) *Synthetic {
	if now == nil {
		now = time.Now
	}
	s := &Synthetic{
		rng:   rand.New(rand.NewPCG(seed, seed^0x5eed)),
		now:   now,
		repos: []string{"foghorn", "gaslight", "tidewater", "inkwell", "omnibus", "lantern-works"},
		mach: []*synthMachine{
			{name: "harbour", platform: "linux", bots: []string{"Lamplighter", "Ferryman", "Archivist", "Cartographer"}},
			{name: "attic", platform: "darwin", bots: []string{"Clockmaker", "Tinker"}},
		},
	}
	t := now().UnixMilli()
	for _, m := range s.mach {
		for _, b := range m.bots {
			s.seq++
			m.ws = append(m.ws, &synthWS{
				id: fmt.Sprintf("home-%s", b), bot: b, home: true, name: b, created: t - 86_400_000, last: t,
				agents: []*synthAgent{{id: fmt.Sprintf("chat-%s", b), state: "done", title: b + " home chat",
					task: "Synthetic owner message to " + b, said: "Synthetic reply", since: t - 60_000, updated: t - 60_000}},
			})
		}
	}
	// One worker that has gone quiet mid-task, so the story always has a stuck agent.
	h := s.mach[0]
	h.ws = append(h.ws, &synthWS{
		id: "ws-stalled", project: s.repos[2], bot: h.bots[2], branch: "refs/heads/synthetic/stalled",
		name: "Synthetic task: Reindex the tide tables", created: t - 3_600_000, last: t - 1_800_000, stalled: true,
		agents: []*synthAgent{{id: "agent-stalled", state: "working", title: "Synthetic task: Reindex the tide tables",
			task: "Synthetic task: Reindex the tide tables.", since: t - 3_000_000, updated: t - 1_800_000}},
	})
	return s
}

func (s *Synthetic) pick(xs []string) string { return xs[s.rng.IntN(len(xs))] }

// Step advances the story one tick and feeds f.
func (s *Synthetic) Step(f *Feed) {
	if s.step == 0 {
		f.SetProjects(s.repos)
	}
	s.step++
	t := s.now().UnixMilli()
	var git []GitEvent
	for _, m := range s.mach {
		if m.name == "attic" && s.step%80 == 40 {
			m.offlineUntil = s.step + 12 // the laptop sleeps for a while
		}
		// Start a worker now and then, more when it is quiet.
		busy := 0
		for _, w := range m.ws {
			if !w.home && w.closeAt == 0 {
				busy++
			}
		}
		if busy < 7 && s.rng.Float64() < 0.35 {
			s.seq++
			b := s.pick(m.bots)
			lead := b
			if s.rng.Float64() < 0.25 {
				// Another bot's lead dispatched it: a hand-off first.
				lead = s.pick(m.bots)
				if lead != b {
					s.seq++
					m.mail = append(m.mail, ReportMail{ID: fmt.Sprintf("mail-%d", s.seq), Kind: "handoff", At: t, Bot: lead, ToBot: b})
				}
			}
			verb, noun := s.pick(synthVerbs), s.pick(synthNouns)
			task := fmt.Sprintf("Synthetic task %d: %s the %s", s.seq, verb, noun)
			m.ws = append(m.ws, &synthWS{
				id: fmt.Sprintf("ws-%d", s.seq), project: s.pick(s.repos), bot: b,
				branch: fmt.Sprintf("refs/heads/synthetic/task-%d", s.seq), name: task, created: t, last: t,
				agents: []*synthAgent{{id: fmt.Sprintf("agent-%d", s.seq), state: "working", title: task,
					task: task + ". Make it shine.", since: t, updated: t, lead: lead, activity: ActReading}},
			})
		}
		keep := m.ws[:0]
		for _, w := range m.ws {
			if w.closeAt != 0 && s.step >= w.closeAt {
				continue // closed
			}
			keep = append(keep, w)
			if w.stalled {
				continue
			}
			if w.home {
				a := w.agents[0]
				switch {
				case a.state == "done" && a.wait == nil && s.rng.Float64() < 0.06:
					a.wait = &ReportWait{Owner: true, Code: WaitOwner, Question: "Synthetic question for the owner from " + w.bot}
					a.updated, w.last = t, t
				case a.state == "done" && a.wait != nil && s.rng.Float64() < 0.1:
					a.wait, a.state, a.since, a.updated, w.last = nil, "working", t, t, t // the owner answered
				case a.state == "done" && s.rng.Float64() < 0.05:
					a.state, a.since, a.updated, w.last = "working", t, t, t
				case a.state == "working" && s.rng.Float64() < 0.3:
					a.state, a.since, a.updated, w.last = "done", t, t, t
				}
				a.activity = ""
				if a.state == "working" {
					a.activity = ActTalking
				}
				continue
			}
			a := w.agents[0]
			switch {
			case a.stuck != "":
				switch r := s.rng.Float64(); {
				case r < 0.08:
					a.stuck, a.state, a.since, a.updated, w.last = "", "working", t, t, t // picked up again
				case r < 0.12:
					w.closeAt = s.step + 1 // given up
				}
				continue
			case a.wait != nil:
				if s.rng.Float64() < 0.25 {
					a.wait, a.state, a.since, a.updated, w.last = nil, "working", t, t, t
				}
				continue
			}
			switch a.state {
			case "working":
				a.activity = s.pick(synthActs)
				a.status = "Synthetic status: " + a.activity + " for " + w.name
				r := s.rng.Float64()
				switch {
				case r < 0.04:
					a.state, a.since = "waiting", t // a permission prompt: the owner must answer
					a.wait = &ReportWait{Owner: true, Question: "Synthetic permission prompt on " + w.name}
				case r < 0.08:
					a.state, a.since = "done", t
					a.wait = &ReportWait{Code: s.pick(synthWaits), Question: "Synthetic wait note on " + w.name}
				case r < 0.11:
					a.state, a.since, a.stuck = "done", t, s.pick(synthStuck)
				case r < 0.2:
					a.state, a.since, a.said = "done", t, "Synthetic summary: done, tests pass."
					s.seq++
					m.mail = append(m.mail, ReportMail{ID: fmt.Sprintf("mail-%d", s.seq), Kind: "report", At: t,
						Agent: a.id, Bot: w.bot, ToBot: a.lead, ToAgent: "chat-" + a.lead})
				case r < 0.4:
					git = append(git, GitEvent{TS: t, Kind: "commit", Project: w.project, Branch: w.branch,
						Sha: fmt.Sprintf("%07x", s.rng.Uint32()>>4), Subject: "Synthetic commit on " + w.name, Files: 1 + s.rng.IntN(6)})
				}
				a.updated, w.last = t, t
			case "waiting":
				if s.rng.Float64() < 0.3 {
					a.wait, a.state, a.since, a.updated, w.last = nil, "working", t, t, t
				}
			case "done":
				switch {
				case w.pr == nil && s.rng.Float64() < 0.5:
					w.pr = &ReportPR{Number: 100 + s.seq, State: "open", Title: "Synthetic PR: " + w.name, URL: "https://example.invalid/pr"}
					w.last = t
				case w.pr == nil && s.rng.Float64() < 0.1:
					w.closeAt = s.step + 2 // finished without a PR
				case w.pr != nil && w.pr.State == "open" && s.rng.Float64() < 0.25:
					w.pr.State, w.last = "merged", t
					git = append(git, GitEvent{TS: t, Kind: "merge", Project: w.project, Branch: "main", Files: 2 + s.rng.IntN(8)})
					w.closeAt = s.step + 4
				}
			}
		}
		m.ws = keep
		if over := len(m.mail) - 12; over > 0 {
			m.mail = m.mail[over:]
		}
		if s.step < m.offlineUntil {
			continue
		}
		_ = f.Report(s.report(m, t), "")
	}
	f.AddGit(git)
}

func (s *Synthetic) report(m *synthMachine, t int64) Report {
	r := Report{Version: ReportVersion, Machine: ReportMachine{Name: m.name, Platform: m.platform}, SentAt: t, IntervalSec: 2}
	for _, b := range m.bots {
		r.Bots = append(r.Bots, ReportBot{ID: "bot-" + b, Name: b, Agent: "claude"})
	}
	for _, o := range s.mach {
		if o != m {
			p := ReportPeer{Name: o.name}
			for _, b := range o.bots {
				p.Bots = append(p.Bots, ReportBot{ID: "bot-" + b, Name: b, Agent: "claude"})
			}
			r.Peers = append(r.Peers, p)
		}
	}
	for _, w := range m.ws {
		rw := ReportWorkspace{ID: w.id, Project: w.project, Bot: w.bot, BotHome: w.home, Name: w.name,
			Branch: w.branch, CreatedAt: w.created, LastActivity: w.last}
		if w.pr != nil {
			pr := *w.pr
			rw.PR = &pr
		}
		for _, a := range w.agents {
			ra := ReportAgent{ID: a.id, Type: "claude", State: a.state, Title: a.title,
				Task: a.task, LastSaid: a.said, StateSince: a.since, UpdatedAt: a.updated,
				Lead: a.lead, Stuck: a.stuck, Status: a.status}
			if a.state == "working" {
				ra.Activity = a.activity
			}
			if a.wait != nil {
				wt := *a.wait
				ra.Wait = &wt
			}
			rw.Agents = append(rw.Agents, ra)
		}
		r.Workspaces = append(r.Workspaces, rw)
	}
	r.Mail = append([]ReportMail(nil), m.mail...)
	return r
}

// Run steps the story every interval until ctx is done.
func (s *Synthetic) Run(ctx context.Context, f *Feed, interval time.Duration) {
	t := time.NewTicker(interval)
	defer t.Stop()
	for {
		s.Step(f)
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

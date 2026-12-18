package city

import (
	"cmp"
	"crypto/sha256"
	"encoding/hex"
	"reflect"
	"slices"
	"strings"
	"time"
)

// FinishedFor is how long an agent that finished a turn reads finished
// before it reads idle.
const FinishedFor = 10 * time.Minute

// minOfflineAfter is the shortest silence after which a machine is offline;
// otherwise it is three of its report intervals.
const minOfflineAfter = 15 * time.Second

// received is a machine's latest report and when it arrived (server clock).
type received struct {
	Report
	at time.Time
}

func (r *received) online(now time.Time) bool {
	after := max(3*time.Duration(r.IntervalSec)*time.Second, minOfflineAfter)
	return now.Sub(r.at) < after
}

// id makes an opaque, stable id: prefix + 12 hex of sha256 over parts.
func id(prefix string, parts ...string) string {
	h := sha256.New()
	for _, p := range parts {
		h.Write([]byte(p))
		h.Write([]byte{0})
	}
	return prefix + hex.EncodeToString(h.Sum(nil))[:12]
}

func key(name string) string { return strings.ToLower(strings.TrimSpace(name)) }

func machineID(name string) string { return id("m-", key(name)) }
func projectID(name string) string { return id("p-", key(name)) }

// botID is keyed by name: a workspace names its bot only by name.
func botID(machine, bot string) string { return id("b-", key(machine), key(bot)) }

// agentState maps an Orca agent state to a city State.
func agentState(orca string, updated int64, now time.Time, online bool) State {
	if !online {
		return Idle
	}
	switch strings.ToLower(orca) {
	case "working":
		return Working
	case "blocked", "waiting":
		return Waiting
	case "done":
		if updated > 0 && now.Sub(time.UnixMilli(updated)) < FinishedFor {
			return Finished
		}
	}
	return Idle
}

// setState sets a's state and the codes that go with it from its report.
// Orca's own state comes first: a working agent is working (stuck or
// waiting notes are stale then), and Orca's blocked and waiting mean a
// person must answer. Otherwise a wait on the owner makes it waiting, then
// a stuck code makes it stuck, then any other wait it reports (an item, an
// open question, a background check) makes it waiting.
func setState(a *Agent, ra ReportAgent, now time.Time, online bool) {
	a.State = agentState(ra.State, ra.UpdatedAt, now, online)
	if !online {
		return
	}
	switch {
	case a.State == Working:
		a.Activity = ra.Activity
		if a.Activity == "" {
			a.Activity = ActThinking
		}
		return
	case a.State == Waiting:
		a.NeedsOwner, a.WaitCode = true, WaitOwner
		if ra.Wait != nil && ra.Wait.Question != "" {
			a.Private.Question = ra.Wait.Question
		}
		return
	case ra.Wait != nil && ra.Wait.Owner:
		a.State, a.NeedsOwner, a.WaitCode = Waiting, true, WaitOwner
		a.Private.Question = ra.Wait.Question
	case ra.Stuck != "":
		a.State, a.Stuck = Stuck, ra.Stuck
	case ra.Wait != nil:
		a.State, a.NeedsOwner, a.WaitCode = Waiting, ra.Wait.Owner, ra.Wait.Code
		if a.WaitCode == "" {
			a.WaitCode = WaitOther
		}
		a.Private.Question = ra.Wait.Question
	}
}

func trimRef(b string) string { return strings.TrimPrefix(b, "refs/heads/") }

func prState(s string) string {
	switch strings.ToLower(s) {
	case "merged":
		return "merged"
	case "closed":
		return "closed"
	}
	return "open"
}

// build derives the whole private world from the machines' reports and the
// git projects. It is pure: same inputs, same output.
func build(now time.Time, reports map[string]*received, gitProjects []string) Entities {
	var e Entities
	projects := map[string]*Project{}
	project := func(name string, source string) *Project {
		k := key(name)
		p, ok := projects[k]
		if !ok {
			p = &Project{ID: projectID(name), Name: name, State: Idle}
			projects[k] = p
		}
		if !slices.Contains(p.Sources, source) {
			p.Sources = append(p.Sources, source)
			slices.Sort(p.Sources)
		}
		if source == "git" {
			p.Name = name // Orion's name for it wins
		}
		return p
	}
	for _, n := range gitProjects {
		project(n, "git")
	}

	machines := map[string]*Machine{}
	bots := map[string]*Bot{} // by id
	addBot := func(machine string, b ReportBot) *Bot {
		bid := botID(machine, b.Name)
		if x, ok := bots[bid]; ok {
			return x
		}
		x := &Bot{ID: bid, Name: b.Name, Machine: machineID(machine), AgentType: b.Agent, Paused: b.Paused, State: Idle}
		bots[bid] = x
		return x
	}
	// A machine's own report wins over what its peers say about it.
	for _, name := range sortedKeys(reports) {
		r := reports[name]
		machines[name] = &Machine{
			ID: machineID(r.Machine.Name), Name: r.Machine.Name, Platform: r.Machine.Platform,
			Online: r.online(now), LastSeen: r.at.UnixMilli(),
		}
		for _, b := range r.Bots {
			if b.Name != "" {
				addBot(r.Machine.Name, b)
			}
		}
	}
	for _, name := range sortedKeys(reports) {
		for _, p := range reports[name].Peers {
			k := key(p.Name)
			if k == "" {
				continue
			}
			if _, ok := machines[k]; ok {
				continue
			}
			machines[k] = &Machine{ID: machineID(p.Name), Name: p.Name}
			for _, b := range p.Bots {
				if b.Name != "" {
					addBot(p.Name, b)
				}
			}
		}
	}

	type busy struct {
		state State
		at    int64
	}
	botBusy := map[string]busy{}
	for _, name := range sortedKeys(reports) {
		r := reports[name]
		online := r.online(now)
		mid := machineID(r.Machine.Name)
		for _, rw := range r.Workspaces {
			w := Workspace{
				ID: id("w-", key(r.Machine.Name), rw.ID), Machine: mid, State: Idle,
				Home: rw.BotHome && rw.Bot != "", CreatedAt: rw.CreatedAt, LastActivity: rw.LastActivity,
				Private: &WorkspacePrivate{Name: rw.Name, Branch: trimRef(rw.Branch)},
			}
			var p *Project
			if !w.Home && rw.Project != "" {
				p = project(rw.Project, "orca")
				w.Project = p.ID
			}
			var b *Bot
			if rw.Bot != "" {
				b = addBot(r.Machine.Name, ReportBot{Name: rw.Bot})
				w.Bot = b.ID
			}
			if rw.PR != nil && rw.PR.Number > 0 {
				w.PR = &PR{Number: rw.PR.Number, State: prState(rw.PR.State)}
				w.Private.PRTitle, w.Private.PRURL = rw.PR.Title, rw.PR.URL
			}
			for _, ra := range rw.Agents {
				a := Agent{
					ID: id("a-", key(r.Machine.Name), ra.ID), Machine: mid, Workspace: w.ID,
					Project: w.Project, Bot: w.Bot, Role: "worker", AgentType: ra.Type,
					Since: ra.StateSince, LastActivity: ra.UpdatedAt,
					Private: &AgentPrivate{Title: ra.Title, Task: ra.Task, LastSaid: ra.LastSaid, Branch: w.Private.Branch, Status: ra.Status},
				}
				if ra.Parent != "" {
					a.Parent = id("a-", key(r.Machine.Name), ra.Parent)
				}
				if w.Home {
					a.Role = "chat"
				}
				if ra.Lead != "" {
					a.Lead = addBot(r.Machine.Name, ReportBot{Name: ra.Lead}).ID
				}
				setState(&a, ra, now, online)
				switch {
				case b != nil:
					a.Name = b.Name
				case ra.Type != "":
					a.Name = ra.Type
				default:
					a.Name = "agent"
				}
				w.State = busiest(w.State, a.State)
				w.LastActivity = max(w.LastActivity, a.LastActivity)
				w.Agents++
				if b != nil {
					b.Agents.add(&a)
				}
				if p != nil {
					p.Agents.add(&a)
				}
				e.Agents = append(e.Agents, a)
			}
			if p != nil {
				p.Workspaces++
				p.State = busiest(p.State, w.State)
				p.LastActivity = max(p.LastActivity, w.LastActivity)
			}
			if b != nil {
				b.State = busiest(b.State, w.State)
				b.LastActivity = max(b.LastActivity, w.LastActivity)
				if !w.Home {
					b.Workspaces++
					cur, ok := botBusy[b.ID]
					if !ok || w.State.rank() > cur.state.rank() ||
						(w.State == cur.state && w.LastActivity > cur.at) {
						botBusy[b.ID] = busy{w.State, w.LastActivity}
						b.Project = w.Project
					}
				}
			}
			e.Workspaces = append(e.Workspaces, w)
		}
	}

	for _, m := range machines {
		e.Machines = append(e.Machines, *m)
	}
	for _, b := range bots {
		e.Bots = append(e.Bots, *b)
	}
	for _, p := range projects {
		e.Projects = append(e.Projects, *p)
	}
	sortEntities(&e)
	return e
}

func sortedKeys[V any](m map[string]V) []string {
	ks := make([]string, 0, len(m))
	for k := range m {
		ks = append(ks, k)
	}
	slices.Sort(ks)
	return ks
}

func sortEntities(e *Entities) {
	slices.SortFunc(e.Machines, func(a, b Machine) int { return cmp.Compare(a.ID, b.ID) })
	slices.SortFunc(e.Projects, func(a, b Project) int { return cmp.Compare(a.ID, b.ID) })
	slices.SortFunc(e.Bots, func(a, b Bot) int { return cmp.Compare(a.ID, b.ID) })
	// Two reports may name the same workspace or agent id only if a
	// reporter is broken; keep the first.
	slices.SortStableFunc(e.Workspaces, func(a, b Workspace) int { return cmp.Compare(a.ID, b.ID) })
	e.Workspaces = slices.CompactFunc(e.Workspaces, func(a, b Workspace) bool { return a.ID == b.ID })
	slices.SortStableFunc(e.Agents, func(a, b Agent) int { return cmp.Compare(a.ID, b.ID) })
	e.Agents = slices.CompactFunc(e.Agents, func(a, b Agent) bool { return a.ID == b.ID })
}

func totals(e Entities) Counts {
	var c Counts
	for i := range e.Agents {
		c.add(&e.Agents[i])
	}
	return c
}

// diffKind returns the entities of next that are new or changed since prev,
// and the ids of prev's that are gone. Both slices are sorted by id.
func diffKind[T any](prev, next []T, idOf func(T) string) (upsert []T, removed []string) {
	old := make(map[string]T, len(prev))
	for _, x := range prev {
		old[idOf(x)] = x
	}
	for _, x := range next {
		i := idOf(x)
		if o, ok := old[i]; !ok || !reflect.DeepEqual(o, x) {
			upsert = append(upsert, x)
		}
		delete(old, i)
	}
	for i := range old {
		removed = append(removed, i)
	}
	slices.Sort(removed)
	return upsert, removed
}

func diffEntities(prev, next Entities) (Entities, Removed) {
	var u Entities
	var r Removed
	u.Machines, r.Machines = diffKind(prev.Machines, next.Machines, func(x Machine) string { return x.ID })
	u.Projects, r.Projects = diffKind(prev.Projects, next.Projects, func(x Project) string { return x.ID })
	u.Bots, r.Bots = diffKind(prev.Bots, next.Bots, func(x Bot) string { return x.ID })
	u.Workspaces, r.Workspaces = diffKind(prev.Workspaces, next.Workspaces, func(x Workspace) string { return x.ID })
	u.Agents, r.Agents = diffKind(prev.Agents, next.Agents, func(x Agent) string { return x.ID })
	return u, r
}

func index[T any](xs []T, idOf func(T) string) map[string]T {
	m := make(map[string]T, len(xs))
	for _, x := range xs {
		m[idOf(x)] = x
	}
	return m
}

// diffEvents names what happened between two private worlds. Entity events
// come only from machines that were online in both, so a machine coming
// online (or the server starting) does not replay its whole state as news.
func diffEvents(prev, next Entities) []Event {
	var evs []Event
	pm := index(prev.Machines, func(x Machine) string { return x.ID })
	nm := index(next.Machines, func(x Machine) string { return x.ID })
	for _, m := range next.Machines {
		o, ok := pm[m.ID]
		switch {
		case m.Online && (!ok || !o.Online):
			evs = append(evs, Event{Kind: EvMachineOnline, Machine: m.ID})
		case !m.Online && ok && o.Online:
			evs = append(evs, Event{Kind: EvMachineOffline, Machine: m.ID})
		}
	}
	live := func(machine string) bool { return pm[machine].Online && nm[machine].Online }

	pb := index(prev.Bots, func(x Bot) string { return x.ID })
	nb := index(next.Bots, func(x Bot) string { return x.ID })
	for _, b := range next.Bots {
		if _, ok := pb[b.ID]; !ok && live(b.Machine) {
			evs = append(evs, Event{Kind: EvBotAdded, Machine: b.Machine, Bot: b.ID})
		}
	}
	for _, b := range prev.Bots {
		if _, ok := nb[b.ID]; !ok && live(b.Machine) {
			evs = append(evs, Event{Kind: EvBotRemoved, Machine: b.Machine, Bot: b.ID})
		}
	}

	pw := index(prev.Workspaces, func(x Workspace) string { return x.ID })
	nw := index(next.Workspaces, func(x Workspace) string { return x.ID })
	wsEvent := func(kind string, w Workspace) Event {
		ev := Event{Kind: kind, Machine: w.Machine, Project: w.Project, Bot: w.Bot, Workspace: w.ID}
		if w.Private != nil && w.Private.Branch != "" {
			ev.Private = &EventPrivate{Branch: w.Private.Branch, Text: w.Private.Name}
		}
		return ev
	}
	for _, w := range next.Workspaces {
		if !live(w.Machine) {
			continue
		}
		o, existed := pw[w.ID]
		if !existed {
			evs = append(evs, wsEvent(EvWorkspaceOpened, w))
		}
		if w.PR == nil {
			continue
		}
		var was *PR
		if existed {
			was = o.PR
		}
		if was != nil && was.Number == w.PR.Number && was.State == w.PR.State {
			continue
		}
		kind := map[string]string{"open": EvPROpened, "merged": EvPRMerged, "closed": EvPRClosed}[w.PR.State]
		if was != nil && was.Number == w.PR.Number && kind == EvPROpened {
			continue // reopened: not news
		}
		ev := wsEvent(kind, w)
		ev.PR = w.PR.Number
		ev.Private = &EventPrivate{Text: w.Private.PRTitle, URL: w.Private.PRURL, Branch: w.Private.Branch}
		evs = append(evs, ev)
	}
	for _, w := range prev.Workspaces {
		if _, ok := nw[w.ID]; !ok && live(w.Machine) {
			evs = append(evs, wsEvent(EvWorkspaceClosed, w))
		}
	}

	pa := index(prev.Agents, func(x Agent) string { return x.ID })
	na := index(next.Agents, func(x Agent) string { return x.ID })
	agentEvent := func(kind string, a Agent) Event {
		ev := Event{Kind: kind, Machine: a.Machine, Project: a.Project, Bot: a.Bot, Workspace: a.Workspace, Agent: a.ID}
		if a.Private != nil {
			text := a.Private.Title
			if text == "" {
				text = a.Private.Task
			}
			ev.Private = &EventPrivate{Text: text, Branch: a.Private.Branch}
		}
		return ev
	}
	for _, a := range next.Agents {
		if !live(a.Machine) {
			continue
		}
		o, existed := pa[a.ID]
		was := Idle
		if existed {
			was = o.State
		}
		if a.State == was && (a.State != Waiting || o.WaitCode == a.WaitCode) &&
			(a.State != Stuck || o.Stuck == a.Stuck) {
			continue
		}
		switch a.State {
		case Working:
			if was != Working {
				evs = append(evs, agentEvent(EvAgentStarted, a))
			}
		case Waiting:
			ev := agentEvent(EvAgentWaiting, a)
			ev.Code = a.WaitCode
			if ev.Private != nil && a.Private.Question != "" {
				ev.Private.Text = a.Private.Question
			}
			evs = append(evs, ev)
		case Stuck:
			ev := agentEvent(EvAgentStuck, a)
			ev.Code = a.Stuck
			evs = append(evs, ev)
		case Finished:
			if was == Working || was == Waiting {
				evs = append(evs, agentEvent(EvAgentFinished, a))
			}
		}
	}
	for _, a := range prev.Agents {
		if _, ok := na[a.ID]; !ok && live(a.Machine) {
			evs = append(evs, agentEvent(EvAgentClosed, a))
		}
	}
	return evs
}

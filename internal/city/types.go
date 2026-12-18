// Package city keeps a live model of every machine, project, Orca bot,
// workspace and agent that Orion's city view draws, and serves it as a
// snapshot plus a stream of deltas and events, in two views: public
// (redacted: names, states, counts and events only) and private (also task
// text, branch names, PR titles and commit subjects).
//
// The model is built from reports: one per machine, normalized from that
// machine's Orca state (see Report), plus the git projects and commits Orion
// already maps. Every field that may hold task text, a branch or a path lives
// in a Private struct, which Public drops; nothing else in the wire types
// may carry such text. docs/city/feed.md is the contract.
package city

// State is what an agent, workspace, bot or project is doing.
type State string

const (
	Idle     State = "idle"     // nothing running, or nothing recent
	Working  State = "working"  // an agent is taking a turn
	Waiting  State = "waiting"  // an agent needs a person (Orca's blocked or waiting)
	Finished State = "finished" // an agent finished a turn in the last FinishedFor
	Stuck    State = "stuck"    // an agent failed, was stopped, errored or is held by a usage limit
)

// Stuck reasons: the public code for why an agent is stuck. Never text.
const (
	StuckFailed     = "failed"      // its dispatch failed (it could not start or was lost)
	StuckStopped    = "stopped"     // a worker stopped before it reported back
	StuckUsageLimit = "usage-limit" // held by a provider usage limit until it resets
	StuckError      = "error"       // its last turn ended in an error
)

// Wait codes: what a waiting agent waits on. WaitOwner means the owner (a
// person) must act; every other code means something else will move it.
const (
	WaitOwner  = "owner"  // Orca's Needs you, a question to the owner, a permission prompt
	WaitCI     = "ci"     // checks on a pull request or build
	WaitReview = "review" // a code review
	WaitBot    = "bot"    // another bot or agent: an answer, a hand-off, a worker
	WaitDeploy = "deploy" // a deploy or release
	WaitPaused = "paused" // the owner paused it; it resumes when told
	WaitOther  = "other"  // anything else
)

// Activities: what a working agent is doing right now, from the tool it is
// using (never from text).
const (
	ActReading   = "reading"
	ActEditing   = "editing"
	ActRunning   = "running"
	ActTesting   = "testing"
	ActReviewing = "reviewing"
	ActTalking   = "talking"
	ActThinking  = "thinking"
)

// rank orders states for aggregation: a workspace is as busy as its busiest
// agent, and what needs a person (waiting, then stuck) outranks the rest.
func (s State) rank() int {
	switch s {
	case Waiting:
		return 4
	case Stuck:
		return 3
	case Working:
		return 2
	case Finished:
		return 1
	}
	return 0
}

func busiest(a, b State) State {
	if b.rank() > a.rank() {
		return b
	}
	return a
}

// Counts is a number of agents per state. Every agent is in exactly one of
// idle, working, waiting, finished and stuck; NeedsOwner counts the waiting
// ones that wait on the owner, so it is part of Waiting, not beside it.
type Counts struct {
	Idle       int `json:"idle"`
	Working    int `json:"working"`
	Waiting    int `json:"waiting"`
	Finished   int `json:"finished"`
	Stuck      int `json:"stuck"`
	NeedsOwner int `json:"needsOwner"`
}

func (c *Counts) add(a *Agent) {
	switch a.State {
	case Working:
		c.Working++
	case Stuck:
		c.Stuck++
	case Waiting:
		c.Waiting++
		if a.NeedsOwner {
			c.NeedsOwner++
		}
	case Finished:
		c.Finished++
	default:
		c.Idle++
	}
}

// Machine is a computer running Orca: the server Orion runs on, or a paired
// computer. A machine that has not reported recently is offline; its bots
// stay, and its agents read idle.
type Machine struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Platform string `json:"platform,omitempty"` // linux, darwin, … ("" if unknown)
	Online   bool   `json:"online"`
	LastSeen int64  `json:"lastSeen,omitempty"` // unix ms of its last report; 0 = never
}

// Project is a repository: one Orion maps (git), one Orca has workspaces
// in (orca), or both.
type Project struct {
	ID           string   `json:"id"`
	Name         string   `json:"name"`
	Sources      []string `json:"sources"` // "git", "orca"
	State        State    `json:"state"`
	Workspaces   int      `json:"workspaces"`
	Agents       Counts   `json:"agents"`
	LastActivity int64    `json:"lastActivity,omitempty"`
}

// Bot is an Orca bot. Its chats are agents in its home workspace; its
// workers are agents in its other workspaces.
type Bot struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	Machine      string `json:"machine"`
	AgentType    string `json:"agentType,omitempty"` // claude, codex, …
	Paused       bool   `json:"paused"`
	State        State  `json:"state"`
	Project      string `json:"project,omitempty"` // project of its most recent busy workspace
	Workspaces   int    `json:"workspaces"`        // not counting its home
	Agents       Counts `json:"agents"`
	LastActivity int64  `json:"lastActivity,omitempty"`
}

// PR is a workspace's linked pull request, as much as is public.
type PR struct {
	Number int    `json:"number"`
	State  string `json:"state"` // open, merged, closed
}

// Workspace is an Orca workspace (a worktree, or a bot's home folder).
type Workspace struct {
	ID           string            `json:"id"`
	Machine      string            `json:"machine"`
	Project      string            `json:"project,omitempty"` // "" for a bot's home
	Bot          string            `json:"bot,omitempty"`
	Home         bool              `json:"home"` // the bot's home workspace
	State        State             `json:"state"`
	Agents       int               `json:"agents"`
	PR           *PR               `json:"pr,omitempty"`
	CreatedAt    int64             `json:"createdAt,omitempty"`
	LastActivity int64             `json:"lastActivity,omitempty"`
	Private      *WorkspacePrivate `json:"private,omitempty"`
}

// WorkspacePrivate is a Workspace's private-view detail.
type WorkspacePrivate struct {
	Name    string `json:"name,omitempty"`
	Branch  string `json:"branch,omitempty"`
	PRTitle string `json:"prTitle,omitempty"`
	PRURL   string `json:"prUrl,omitempty"`
}

// Agent is one agent session: a bot's chat, or a worker in a workspace.
type Agent struct {
	ID           string        `json:"id"`
	Machine      string        `json:"machine"`
	Workspace    string        `json:"workspace"`
	Project      string        `json:"project,omitempty"`
	Bot          string        `json:"bot,omitempty"`
	Parent       string        `json:"parent,omitempty"` // the agent that started it, when known
	Lead         string        `json:"lead,omitempty"`   // the bot that dispatched it (a worker), when known
	Role         string        `json:"role"`             // chat (in a bot's home) or worker
	AgentType    string        `json:"agentType,omitempty"`
	Name         string        `json:"name"` // the bot's name, else the agent type
	State        State         `json:"state"`
	Stuck        string        `json:"stuck,omitempty"`      // a Stuck* code, when State is stuck
	NeedsOwner   bool          `json:"needsOwner,omitempty"` // waiting on the owner (State is waiting)
	WaitCode     string        `json:"waitCode,omitempty"`   // a Wait* code, when State is waiting
	Activity     string        `json:"activity,omitempty"`   // an Act* verb, when State is working
	Since        int64         `json:"since,omitempty"`      // unix ms it entered its Orca state
	LastActivity int64         `json:"lastActivity,omitempty"`
	Private      *AgentPrivate `json:"private,omitempty"`
}

// AgentPrivate is an Agent's private-view detail.
type AgentPrivate struct {
	Title    string `json:"title,omitempty"`    // task title or chat name
	Task     string `json:"task,omitempty"`     // what it was last asked
	LastSaid string `json:"lastSaid,omitempty"` // the start of its last reply
	Branch   string `json:"branch,omitempty"`
	Status   string `json:"status,omitempty"`   // one line on what it is doing
	Question string `json:"question,omitempty"` // what it waits on: the question to the owner, or the wait note
}

// Event kinds. See docs/city/feed.md.
const (
	EvMachineOnline    = "machine.online"
	EvMachineOffline   = "machine.offline"
	EvProjectAdded     = "project.added"
	EvProjectRemoved   = "project.removed"
	EvBotAdded         = "bot.added"
	EvBotRemoved       = "bot.removed"
	EvWorkspaceOpened  = "workspace.opened"
	EvWorkspaceClosed  = "workspace.closed"
	EvAgentStarted     = "agent.started"
	EvAgentWaiting     = "agent.waiting"
	EvAgentFinished    = "agent.finished"
	EvAgentClosed      = "agent.closed"
	EvAgentStuck       = "agent.stuck"
	EvAgentReported    = "agent.reported" // a worker reported back to its lead
	EvBotHandoff       = "bot.handoff"    // a bot handed work to another bot
	EvVersion          = "version"        // the serving Orion's version changed
	EvPROpened         = "pr.opened"
	EvPRMerged         = "pr.merged"
	EvPRClosed         = "pr.closed"
	EvCommit           = "commit"
	EvMerge            = "merge"
	maxEvents          = 200
	maxPrivateTextRune = 500
)

// Event is something that happened. Entity fields name ids in the same
// snapshot or delta; any may be empty.
type Event struct {
	ID        uint64        `json:"id"` // increasing; unique per server run
	TS        int64         `json:"ts"` // unix ms
	Kind      string        `json:"kind"`
	Machine   string        `json:"machine,omitempty"`
	Project   string        `json:"project,omitempty"`
	Bot       string        `json:"bot,omitempty"`
	Workspace string        `json:"workspace,omitempty"`
	Agent     string        `json:"agent,omitempty"`
	ToBot     string        `json:"toBot,omitempty"`   // agent.reported: the lead bot; bot.handoff: the bot it went to
	ToAgent   string        `json:"toAgent,omitempty"` // agent.reported: the lead's agent, when known
	Code      string        `json:"code,omitempty"`    // agent.stuck: a Stuck* code; agent.waiting: a Wait* code
	PR        int           `json:"pr,omitempty"`
	Files     int           `json:"files,omitempty"`   // commit, merge
	Version   string        `json:"version,omitempty"` // version
	Private   *EventPrivate `json:"private,omitempty"`
}

// EventPrivate is an Event's private-view detail.
type EventPrivate struct {
	Text   string `json:"text,omitempty"` // agent title or task; PR title; commit subject
	Branch string `json:"branch,omitempty"`
	Sha    string `json:"sha,omitempty"`
	URL    string `json:"url,omitempty"`
}

// Entities is every entity of one kind set, sorted by id.
type Entities struct {
	Machines   []Machine   `json:"machines"`
	Projects   []Project   `json:"projects"`
	Bots       []Bot       `json:"bots"`
	Workspaces []Workspace `json:"workspaces"`
	Agents     []Agent     `json:"agents"`
}

// Removed lists ids that left, per kind.
type Removed struct {
	Machines   []string `json:"machines,omitempty"`
	Projects   []string `json:"projects,omitempty"`
	Bots       []string `json:"bots,omitempty"`
	Workspaces []string `json:"workspaces,omitempty"`
	Agents     []string `json:"agents,omitempty"`
}

func (r Removed) empty() bool {
	return len(r.Machines)+len(r.Projects)+len(r.Bots)+len(r.Workspaces)+len(r.Agents) == 0
}

// View names which redaction a message is in.
const (
	ViewPublic  = "public"
	ViewPrivate = "private"
)

// Snapshot is the whole world, sent first on every stream and by the
// snapshot endpoints.
type Snapshot struct {
	Type    string `json:"type"` // "snapshot"
	View    string `json:"view"`
	Seq     uint64 `json:"seq"`
	TS      int64  `json:"ts"`
	Version string `json:"version,omitempty"`
	Entities
	Totals Counts  `json:"totals"`
	Events []Event `json:"events"` // the latest, oldest first, at most 200
}

// Delta is a change to the world: entities to add or replace whole, ids to
// drop, and new events. Totals is the new total.
type Delta struct {
	Type    string   `json:"type"` // "delta"
	View    string   `json:"view"`
	Seq     uint64   `json:"seq"`
	TS      int64    `json:"ts"`
	Version string   `json:"version,omitempty"`
	Upsert  Entities `json:"upsert"`
	Remove  Removed  `json:"remove"`
	Events  []Event  `json:"events"`
	Totals  Counts   `json:"totals"`
}

func (d *Delta) empty() bool {
	u := d.Upsert
	return len(u.Machines)+len(u.Projects)+len(u.Bots)+len(u.Workspaces)+len(u.Agents) == 0 &&
		d.Remove.empty() && len(d.Events) == 0
}

package city

import (
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"
)

// ReportVersion is the Report format this server reads.
const ReportVersion = 1

// Report is one machine's Orca state, pushed to POST /api/city/report by a
// reporter (or built in-process by Poller). It is private data: it carries
// task text and branches, which the server keeps only for the private view.
// Ids are the machine's own Orca ids; the server hashes them before they
// leave it.
type Report struct {
	Version     int               `json:"version"`
	Machine     ReportMachine     `json:"machine"`
	SentAt      int64             `json:"sentAt"`      // unix ms, the reporter's clock
	IntervalSec int               `json:"intervalSec"` // how often it reports; offline after 3× (at least 15 s)
	Bots        []ReportBot       `json:"bots"`
	Workspaces  []ReportWorkspace `json:"workspaces"`
	// Peers are the other Orca computers this machine is paired with, and
	// their bots as far as this machine knows them. A peer that does not
	// report itself is shown offline with these bots.
	Peers []ReportPeer `json:"peers,omitempty"`
	// Mail is the recent hand-overs between agents and bots: workers
	// reporting back to their lead, bots handing work to another bot. A
	// reporter sends the last few minutes of it every time; the server
	// makes each id an event once.
	Mail []ReportMail `json:"mail,omitempty"`
}

// ReportMail is one hand-over. Kind is "report" (agent, a worker, reported
// to its lead: toBot, toAgent) or "handoff" (bot handed work to toBot).
type ReportMail struct {
	ID      string `json:"id"`
	Kind    string `json:"kind"`
	At      int64  `json:"at"`
	Agent   string `json:"agent,omitempty"` // the sender's agent id (paneKey), when it is one
	Bot     string `json:"bot,omitempty"`   // the sender's bot name
	ToBot   string `json:"toBot,omitempty"`
	ToAgent string `json:"toAgent,omitempty"` // the receiving agent id (paneKey), when known
}

// ReportMachine names the reporting machine.
type ReportMachine struct {
	Name     string `json:"name"`
	Platform string `json:"platform,omitempty"`
}

// ReportBot is one Orca bot.
type ReportBot struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Agent  string `json:"agent,omitempty"`
	Paused bool   `json:"paused,omitempty"`
}

// ReportPeer is a paired computer.
type ReportPeer struct {
	Name string      `json:"name"`
	Bots []ReportBot `json:"bots,omitempty"`
}

// ReportWorkspace is one Orca workspace.
type ReportWorkspace struct {
	ID           string        `json:"id"`
	Project      string        `json:"project,omitempty"` // Orca's repo name
	Bot          string        `json:"bot,omitempty"`     // bot name
	BotHome      bool          `json:"botHome,omitempty"`
	Name         string        `json:"name,omitempty"` // private
	Branch       string        `json:"branch,omitempty"`
	CreatedAt    int64         `json:"createdAt,omitempty"`
	LastActivity int64         `json:"lastActivity,omitempty"`
	PR           *ReportPR     `json:"pr,omitempty"`
	Agents       []ReportAgent `json:"agents,omitempty"`
}

// ReportPR is a workspace's linked pull request.
type ReportPR struct {
	Number int    `json:"number"`
	State  string `json:"state"` // open, merged, closed (any case)
	Title  string `json:"title,omitempty"`
	URL    string `json:"url,omitempty"`
}

// ReportAgent is one agent session in a workspace.
type ReportAgent struct {
	ID         string `json:"id"`
	Parent     string `json:"parent,omitempty"`
	Type       string `json:"type,omitempty"`  // claude, codex, …
	State      string `json:"state"`           // Orca's: working, blocked, waiting, done
	Title      string `json:"title,omitempty"` // private
	Task       string `json:"task,omitempty"`  // private
	LastSaid   string `json:"lastSaid,omitempty"`
	StateSince int64  `json:"stateSince,omitempty"`
	UpdatedAt  int64  `json:"updatedAt,omitempty"`
	// Lead is the name of the bot that dispatched this worker, when known.
	Lead string `json:"lead,omitempty"`
	// Activity is what it is doing now, one of the Act* verbs, derived
	// from its current tool by the reporter (see ActivityFor). Never text.
	Activity string `json:"activity,omitempty"`
	// Stuck is a Stuck* code when the agent failed, was stopped, errored
	// or is held by a usage limit.
	Stuck string `json:"stuck,omitempty"`
	// Wait says what the agent waits on, when it waits.
	Wait *ReportWait `json:"wait,omitempty"`
	// Status is one private line on what it is doing (a worker's progress note).
	Status string `json:"status,omitempty"`
}

// ReportWait is what a waiting agent waits on.
type ReportWait struct {
	Owner    bool   `json:"owner,omitempty"`    // the owner must act
	Code     string `json:"code,omitempty"`     // a Wait* code; owner when Owner
	Question string `json:"question,omitempty"` // private: the question or wait note
}

// Limits on a report, so one bad reporter cannot swamp the server.
const (
	maxReportBots       = 500
	maxReportWorkspaces = 5000
	maxReportAgents     = 50 // per workspace
	maxReportMail       = 1000
	maxNameRunes        = 120
	maxReportBytes      = 8 << 20
)

// Validate checks r and trims what is too long. It is applied to every
// report, pushed or polled.
func (r *Report) Validate() error {
	if r.Version != ReportVersion {
		return fmt.Errorf("report version %d, want %d", r.Version, ReportVersion)
	}
	r.Machine.Name = clip(strings.TrimSpace(r.Machine.Name), maxNameRunes)
	if r.Machine.Name == "" {
		return errors.New("report has no machine name")
	}
	if len(r.Bots) > maxReportBots || len(r.Workspaces) > maxReportWorkspaces || len(r.Peers) > maxReportBots ||
		len(r.Mail) > maxReportMail {
		return errors.New("report is too large")
	}
	r.Machine.Platform = clip(r.Machine.Platform, 20)
	r.IntervalSec = min(max(r.IntervalSec, 1), 300)
	for i := range r.Bots {
		clipBot(&r.Bots[i])
	}
	for i := range r.Peers {
		p := &r.Peers[i]
		p.Name = clip(strings.TrimSpace(p.Name), maxNameRunes)
		if len(p.Bots) > maxReportBots {
			return errors.New("report is too large")
		}
		for j := range p.Bots {
			clipBot(&p.Bots[j])
		}
	}
	for i := range r.Workspaces {
		w := &r.Workspaces[i]
		if w.ID == "" {
			return errors.New("report has a workspace without an id")
		}
		if len(w.Agents) > maxReportAgents {
			w.Agents = w.Agents[:maxReportAgents]
		}
		w.Project, w.Bot = clip(w.Project, maxNameRunes), clip(w.Bot, maxNameRunes)
		w.Name, w.Branch = clip(w.Name, maxNameRunes*2), clip(w.Branch, maxNameRunes*2)
		if w.PR != nil {
			w.PR.State = strings.ToLower(clip(w.PR.State, 20))
			w.PR.Title, w.PR.URL = clip(w.PR.Title, maxPrivateTextRune), clip(w.PR.URL, maxPrivateTextRune)
		}
		for j := range w.Agents {
			a := &w.Agents[j]
			if a.ID == "" {
				return errors.New("report has an agent without an id")
			}
			a.Type, a.State = clip(a.Type, 40), clip(a.State, 40)
			a.Title = clip(a.Title, maxPrivateTextRune)
			a.Task = clip(a.Task, maxPrivateTextRune)
			a.LastSaid = clip(a.LastSaid, maxPrivateTextRune)
			a.Lead = clip(a.Lead, maxNameRunes)
			a.Status = clip(firstLine(a.Status), maxPrivateTextRune)
			a.Activity = oneOf(a.Activity, ActReading, ActEditing, ActRunning, ActTesting, ActReviewing, ActTalking, ActThinking)
			a.Stuck = oneOf(a.Stuck, StuckFailed, StuckStopped, StuckUsageLimit, StuckError)
			if wt := a.Wait; wt != nil {
				wt.Code = oneOf(wt.Code, WaitOwner, WaitCI, WaitReview, WaitBot, WaitDeploy, WaitPaused, WaitOther)
				if wt.Code == WaitOwner {
					wt.Owner = true
				}
				if wt.Owner {
					wt.Code = WaitOwner
				}
				if wt.Code == "" {
					wt.Code = WaitOther
				}
				wt.Question = clip(wt.Question, maxPrivateTextRune)
			}
		}
	}
	for i := range r.Mail {
		m := &r.Mail[i]
		if m.ID == "" {
			return errors.New("report has mail without an id")
		}
		m.Kind = oneOf(m.Kind, "report", "handoff")
		m.Bot, m.ToBot = clip(m.Bot, maxNameRunes), clip(m.ToBot, maxNameRunes)
	}
	return nil
}

// oneOf returns s if it is one of the allowed codes, else "". A code from a
// newer reporter that this server does not know is dropped, never shown.
func oneOf(s string, allowed ...string) string {
	for _, a := range allowed {
		if s == a {
			return s
		}
	}
	return ""
}

func firstLine(s string) string {
	s = strings.TrimSpace(s)
	if i := strings.IndexByte(s, '\n'); i >= 0 {
		s = strings.TrimSpace(s[:i])
	}
	return s
}

func clipBot(b *ReportBot) {
	b.Name = clip(strings.TrimSpace(b.Name), maxNameRunes)
	b.Agent = clip(b.Agent, 40)
}

// clip cuts s to at most n runes, ending in "…" when cut, and drops invalid UTF-8.
func clip(s string, n int) string {
	s = strings.ToValidUTF8(s, "")
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	r := []rune(s)
	return string(r[:n-1]) + "…"
}

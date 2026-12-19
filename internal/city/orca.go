package city

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os/exec"
	"strings"
	"time"
)

// This file reads a machine's Orca state through the `orca` CLI's JSON
// output and turns it into a Report. The CLI answers in an envelope:
// {"ok": true, "result": {...}} or {"ok": false, "error": ...}.

type envelope struct {
	OK     bool            `json:"ok"`
	Result json.RawMessage `json:"result"`
	Error  json.RawMessage `json:"error"`
}

type orcaHosts struct {
	Hosts []struct {
		Kind        string `json:"kind"`
		MachineName string `json:"machineName"`
		Platform    string `json:"platform"`
	} `json:"hosts"`
}

type orcaBot struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Agent  string `json:"agent"`
	Paused bool   `json:"paused"`
}

type orcaBots struct {
	Bots    []orcaBot `json:"bots"`
	Clients []struct {
		Name string    `json:"name"`
		Bots []orcaBot `json:"bots"`
	} `json:"clients"`
}

type orcaPS struct {
	Worktrees []struct {
		WorkspaceKind  string `json:"workspaceKind"`
		WorktreeID     string `json:"worktreeId"`
		HostID         string `json:"hostId"`
		Repo           string `json:"repo"`
		Branch         string `json:"branch"`
		IsArchived     bool   `json:"isArchived"`
		Bot            string `json:"bot"`
		BotHome        bool   `json:"botHome"`
		DisplayName    string `json:"displayName"`
		LastActivityAt int64  `json:"lastActivityAt"`
		CreatedAt      int64  `json:"createdAt"`
		Lineage        *struct {
			ParentWorkspaceKey string `json:"parentWorkspaceKey"`
		} `json:"workspaceLineage"`
		LinkedPR *struct {
			Number int    `json:"number"`
			State  string `json:"state"`
			Title  string `json:"title"`
			URL    string `json:"url"`
		} `json:"linkedPR"`
		Agents []struct {
			PaneKey              string  `json:"paneKey"`
			ParentPaneKey        *string `json:"parentPaneKey"`
			OrcaSessionID        string  `json:"orcaSessionId"`
			State                string  `json:"state"`
			AgentType            string  `json:"agentType"`
			Prompt               string  `json:"prompt"`
			TaskTitle            *string `json:"taskTitle"`
			DisplayName          *string `json:"displayName"`
			ConversationName     *string `json:"conversationName"`
			LastAssistantMessage *string `json:"lastAssistantMessage"`
			StateStartedAt       int64   `json:"stateStartedAt"`
			UpdatedAt            int64   `json:"updatedAt"`
			ToolName             string  `json:"toolName"`
			ToolInput            any     `json:"toolInput"`
			Interrupted          bool    `json:"interrupted"`
			MainAgent            *struct {
				Outcome string `json:"outcome"`
			} `json:"mainAgent"`
			Children []struct {
				Kind        string `json:"kind"`
				State       string `json:"state"`
				Membership  string `json:"membership"`
				Description string `json:"description"`
			} `json:"children"`
		} `json:"agents"`
	} `json:"worktrees"`
}

func unwrap(raw []byte, into any) error {
	var e envelope
	if err := json.Unmarshal(raw, &e); err != nil {
		return fmt.Errorf("not Orca JSON: %w", err)
	}
	if !e.OK {
		return fmt.Errorf("orca answered an error: %s", clip(string(e.Error), 300))
	}
	return json.Unmarshal(e.Result, into)
}

func str(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

// OrcaOutput is the raw JSON of the three CLI calls a report is built from.
type OrcaOutput struct {
	Hosts []byte // orca host list --json
	Bots  []byte // orca bot list --json
	PS    []byte // orca worktree ps --json --limit N
	// Data is what Orca's stores add (items, dispatches, mail, sessions);
	// nil leaves those report fields out.
	Data *OrcaData
}

// BuildReport turns Orca's CLI output into a Report. name, if not empty,
// overrides the machine name Orca gives for this host.
func BuildReport(out OrcaOutput, name string, interval time.Duration, now time.Time) (Report, error) {
	r := Report{Version: ReportVersion, SentAt: now.UnixMilli(), IntervalSec: max(1, int(interval/time.Second))}
	var hosts orcaHosts
	if err := unwrap(out.Hosts, &hosts); err != nil {
		return r, fmt.Errorf("host list: %w", err)
	}
	for _, h := range hosts.Hosts {
		if h.Kind == "local" {
			r.Machine = ReportMachine{Name: h.MachineName, Platform: h.Platform}
		}
	}
	if name != "" {
		r.Machine.Name = name
	}
	var bots orcaBots
	if err := unwrap(out.Bots, &bots); err != nil {
		return r, fmt.Errorf("bot list: %w", err)
	}
	conv := func(bs []orcaBot) []ReportBot {
		out := make([]ReportBot, 0, len(bs))
		for _, b := range bs {
			out = append(out, ReportBot(b))
		}
		return out
	}
	r.Bots = conv(bots.Bots)
	for _, c := range bots.Clients {
		r.Peers = append(r.Peers, ReportPeer{Name: c.Name, Bots: conv(c.Bots)})
	}
	var ps orcaPS
	if err := unwrap(out.PS, &ps); err != nil {
		return r, fmt.Errorf("worktree ps: %w", err)
	}
	// Who is who: each agent session's pane and bot, and each bot's home.
	type who struct{ pane, bot string }
	sessions := map[string]who{}
	homes := map[string]string{} // home worktree id → bot
	var botNames []string
	for _, b := range r.Bots {
		botNames = append(botNames, b.Name)
	}
	for _, w := range ps.Worktrees {
		if w.BotHome && w.Bot != "" {
			homes[w.WorktreeID] = w.Bot
		}
		for _, a := range w.Agents {
			if a.OrcaSessionID != "" {
				sessions[a.OrcaSessionID] = who{a.PaneKey, w.Bot}
			}
		}
	}
	d := out.Data
	if d == nil {
		d = &OrcaData{}
	}
	dispatchBySession := map[string]OrcaDispatch{}
	dispatchByID := map[string]OrcaDispatch{}
	for _, x := range d.Dispatches {
		dispatchByID[x.ID] = x
		// The newest dispatch of a session wins: a follow-up reuses its worker.
		if _, ok := dispatchBySession[x.Assignee]; !ok || x.ID > dispatchBySession[x.Assignee].ID {
			dispatchBySession[x.Assignee] = x
		}
	}
	itemsByChat := map[string][]OrcaItem{}
	for _, it := range d.Items {
		itemsByChat[it.Chat] = append(itemsByChat[it.Chat], it)
	}
	questionBySession := map[string]OrcaQuestion{}
	for _, q := range d.Questions {
		if o, ok := questionBySession[q.Session]; !ok || q.At > o.At {
			questionBySession[q.Session] = q
		}
	}
	sessionRec := map[string]OrcaSession{}
	for _, s := range d.Sessions {
		sessionRec[s.ID] = s
	}
	leadOf := func(d OrcaDispatch) string {
		for _, s := range []string{d.Creator, d.Coordinator} {
			if w, ok := sessions[s]; ok && w.bot != "" {
				return w.bot
			}
		}
		return ""
	}
	for _, m := range d.Mail {
		rm := ReportMail{ID: m.ID, At: m.At}
		switch m.Type {
		case "worker_done":
			x, ok := dispatchByID[m.Dispatch]
			if !ok {
				continue
			}
			rm.Kind = "report"
			w := sessions[x.Assignee]
			rm.Agent, rm.Bot = w.pane, w.bot
			rm.ToBot = leadOf(x)
			for _, s := range []string{x.Creator, x.Coordinator} {
				if l, ok := sessions[s]; ok {
					rm.ToAgent = l.pane
					break
				}
			}
		case "handoff":
			rm.Kind = "handoff"
			rm.Bot = m.FromBot
			if rm.Bot == "" {
				rm.Bot = sessions[m.FromSession].bot
			}
			to := m.ToSession
			if to == "" {
				to = m.ToAssignee
			}
			rm.ToBot = sessions[to].bot
			if rm.Bot == "" || rm.ToBot == "" || strings.EqualFold(rm.Bot, rm.ToBot) {
				continue // a bot's own run, or one end unknown: not a hand-off between bots
			}
		default:
			continue
		}
		r.Mail = append(r.Mail, rm)
	}
	nowMs := now.UnixMilli()

	for _, w := range ps.Worktrees {
		// Rows on another host (an SSH target of this Orca) are that
		// host's; this report covers this machine only.
		if w.IsArchived || (w.HostID != "" && w.HostID != "local") {
			continue
		}
		rw := ReportWorkspace{
			ID: w.WorktreeID, Bot: w.Bot, BotHome: w.BotHome, Name: w.DisplayName,
			Branch: w.Branch, CreatedAt: w.CreatedAt, LastActivity: w.LastActivityAt,
		}
		if w.WorkspaceKind != "folder-workspace" || !w.BotHome {
			rw.Project = w.Repo
		}
		if p := w.LinkedPR; p != nil && p.Number > 0 {
			rw.PR = &ReportPR{Number: p.Number, State: strings.ToLower(p.State), Title: p.Title, URL: p.URL}
		}
		for _, a := range w.Agents {
			aid := a.PaneKey
			if aid == "" {
				aid = a.OrcaSessionID
			}
			if aid == "" {
				continue
			}
			title := str(a.TaskTitle)
			if title == "" {
				title = str(a.DisplayName)
			}
			if title == "" {
				title = str(a.ConversationName)
			}
			ra := ReportAgent{
				ID: aid, Parent: str(a.ParentPaneKey), Type: a.AgentType, State: a.State,
				Title: title, Task: a.Prompt, LastSaid: str(a.LastAssistantMessage),
				StateSince: a.StateStartedAt, UpdatedAt: a.UpdatedAt,
			}
			working := strings.EqualFold(a.State, "working")
			if working {
				input, _ := a.ToolInput.(string)
				ra.Activity = ActivityFor(a.ToolName, input)
			}
			home := w.BotHome && w.Bot != ""
			x, dispatched := dispatchBySession[a.OrcaSessionID]
			if !home {
				if dispatched {
					ra.Lead = leadOf(x)
					ra.Status = x.Progress
				}
				if ra.Lead == "" && w.Lineage != nil {
					ra.Lead = homes[w.Lineage.ParentWorkspaceKey]
				}
			}
			// Stuck: the worst of what Orca knows about how it ended.
			rec := sessionRec[a.OrcaSessionID]
			outcome := rec.LastOutcome
			if a.MainAgent != nil && a.MainAgent.Outcome != "" {
				outcome = a.MainAgent.Outcome
			}
			switch {
			case rec.UsageResetsAt > nowMs:
				ra.Stuck = StuckUsageLimit
			case dispatched && (x.WorkerState == "failed" || x.Status == "failed" || x.Status == "circuit_broken") && x.Reported == 0:
				ra.Stuck = StuckFailed
			case outcome == "failure":
				ra.Stuck = StuckError
			case home:
				// A chat the owner stopped is just idle.
			case a.Interrupted || outcome == "interruption" || outcome == "cancellation" ||
				(dispatched && (x.WorkerState == "stopped" || x.WorkerState == "abandoned") && x.Reported == 0):
				ra.Stuck = StuckStopped
			}
			// Waiting: on the owner first, then on anything else.
			var needs, waits []OrcaItem
			for _, it := range itemsByChat[a.OrcaSessionID] {
				if it.Status == "needs_you" {
					needs = append(needs, it)
				} else {
					waits = append(waits, it)
				}
			}
			latest := func(its []OrcaItem) OrcaItem {
				best := its[0]
				for _, it := range its[1:] {
					if it.Updated > best.Updated {
						best = it
					}
				}
				return best
			}
			switch {
			case len(needs) > 0:
				it := latest(needs)
				q := it.Question
				if q == "" {
					q = it.Title
				}
				ra.Wait = &ReportWait{Owner: true, Code: WaitOwner, Question: q}
			case questionBySession[a.OrcaSessionID].ID != "":
				ra.Wait = &ReportWait{Code: WaitBot, Question: questionBySession[a.OrcaSessionID].Subject}
			case len(waits) > 0:
				it := latest(waits)
				ra.Wait = &ReportWait{Code: classifyWait(it.Note, botNames, w.Bot), Question: it.Note}
			default:
				for _, c := range a.Children {
					if c.Membership == "live" && c.State == "working" {
						ra.Wait = &ReportWait{Code: classifyWait(c.Description, nil, ""), Question: ""}
						if ra.Wait.Code == WaitPaused || ra.Wait.Code == WaitBot {
							ra.Wait.Code = WaitOther
						}
						break
					}
				}
			}
			if working {
				ra.Stuck, ra.Wait = "", nil // what it waited on or how it ended is stale now
			}
			rw.Agents = append(rw.Agents, ra)
		}
		r.Workspaces = append(r.Workspaces, rw)
	}
	return r, r.Validate()
}

// Collector runs the orca CLI to build this machine's Report.
type Collector struct {
	Orca     string        // the orca CLI; "" means "orca" on PATH
	Name     string        // machine name override
	Interval time.Duration // how often reports are sent, stated in each
	Limit    int           // worktree ps --limit; 0 means 2000
	// Data is the folder of Orca's stores, read read-only with SQLite;
	// "" means DefaultOrcaDataDir, "-" means do not read them.
	Data string
	// SQLite is the sqlite3 CLI; "" means "sqlite3" on PATH.
	SQLite string
}

const orcaTimeout = 20 * time.Second

func (c Collector) run(ctx context.Context, args ...string) ([]byte, error) {
	bin := c.Orca
	if bin == "" {
		bin = "orca"
	}
	ctx, cancel := context.WithTimeout(ctx, orcaTimeout)
	defer cancel()
	var stderr bytes.Buffer
	cmd := exec.CommandContext(ctx, bin, append(args, "--json")...)
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if err != nil {
		var ee *exec.ExitError
		if errors.As(err, &ee) && len(out) > 0 {
			return out, nil // the envelope says what went wrong
		}
		return nil, fmt.Errorf("orca %s: %w: %s", strings.Join(args, " "), err, clip(strings.TrimSpace(stderr.String()), 300))
	}
	return out, nil
}

// Collect runs the CLI and builds a Report.
func (c Collector) Collect(ctx context.Context) (Report, error) {
	limit := c.Limit
	if limit <= 0 {
		limit = 2000
	}
	var out OrcaOutput
	var err error
	if out.Hosts, err = c.run(ctx, "host", "list"); err != nil {
		return Report{}, err
	}
	if out.Bots, err = c.run(ctx, "bot", "list"); err != nil {
		return Report{}, err
	}
	if out.PS, err = c.run(ctx, "worktree", "ps", "--limit", fmt.Sprint(limit)); err != nil {
		return Report{}, err
	}
	var dataErr error
	if dir := c.dataDir(); dir != "" {
		out.Data, dataErr = ReadOrcaData(ctx, c.SQLite, dir)
	}
	r, err := BuildReport(out, c.Name, c.Interval, time.Now())
	if err == nil && dataErr != nil {
		// The report is still good without them; say what is missing.
		return r, &PartialError{dataErr}
	}
	return r, err
}

func (c Collector) dataDir() string {
	switch c.Data {
	case "-":
		return ""
	case "":
		return DefaultOrcaDataDir()
	}
	return c.Data
}

// PartialError is a Collect error that still returned a usable report:
// what Orca's stores add could not all be read.
type PartialError struct{ Err error }

func (e *PartialError) Error() string { return e.Err.Error() }
func (e *PartialError) Unwrap() error { return e.Err }

// Poll collects a report every interval and hands it to send, until ctx is
// done. Errors go to logf; a failed poll is retried at the next tick.
func (c Collector) Poll(ctx context.Context, send func(Report) error, logf func(string, ...any)) {
	interval := c.Interval
	if interval <= 0 {
		interval = 5 * time.Second
	}
	c.Interval = interval
	t := time.NewTicker(interval)
	defer t.Stop()
	var lastErr string
	for {
		r, err := c.Collect(ctx)
		var partial *PartialError
		if err == nil || errors.As(err, &partial) {
			if serr := send(r); serr != nil {
				err = serr
			}
		}
		if ctx.Err() != nil {
			return
		}
		switch {
		case err != nil && err.Error() != lastErr:
			logf("city: %v", err)
			lastErr = err.Error()
		case err == nil && lastErr != "":
			logf("city: reporting again")
			lastErr = ""
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

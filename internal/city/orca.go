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
		LinkedPR       *struct {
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
			rw.Agents = append(rw.Agents, ReportAgent{
				ID: aid, Parent: str(a.ParentPaneKey), Type: a.AgentType, State: a.State,
				Title: title, Task: a.Prompt, LastSaid: str(a.LastAssistantMessage),
				StateSince: a.StateStartedAt, UpdatedAt: a.UpdatedAt,
			})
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
	return BuildReport(out, c.Name, c.Interval, time.Now())
}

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
		if err == nil {
			err = send(r)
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

package city

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
)

// This file reads what the orca CLI does not show from Orca's own stores:
// bot items (Needs you, waiting), orchestration dispatches and mail (who
// dispatched a worker, how it ended, reports back, hand-offs, open
// questions) and agent session records (usage limits, failed turns). It
// runs the sqlite3 CLI on them read-only (mode=ro, -readonly) and never
// writes. Without sqlite3 or the files a report simply lacks these fields.

// OrcaData is what a report takes from Orca's stores. Every field is the
// machine's private data; BuildReport turns it into report fields.
type OrcaData struct {
	Items      []OrcaItem
	Dispatches []OrcaDispatch
	Mail       []OrcaMail
	Questions  []OrcaQuestion
	Sessions   []OrcaSession
}

// OrcaItem is an open bot item that waits: on the owner (needs_you) or on
// something else (waiting).
type OrcaItem struct {
	Chat     string `json:"chat"` // the Orca session id of the bot chat that owns it
	Status   string `json:"status"`
	Title    string `json:"title"`
	Question string `json:"question"` // the comment that asks the owner (needs_you)
	Note     string `json:"note"`     // what it waits on (waiting)
	Updated  int64  `json:"updated"`
}

// OrcaDispatch is one worker dispatch.
type OrcaDispatch struct {
	ID          string `json:"id"`
	Assignee    string `json:"assignee"`    // the worker's Orca session id
	Creator     string `json:"creator"`     // the lead's session id, when recorded
	Coordinator string `json:"coordinator"` // the run coordinator's session id
	Status      string `json:"status"`      // pending, dispatched, completed, failed, circuit_broken
	WorkerState string `json:"workerState"` // starting, ready, failed, succeeded, stopped, abandoned, …
	Progress    string `json:"progress"`
	Reported    int    `json:"reported"` // 1 when it sent worker_done
}

// OrcaMail is a recent report back (worker_done) or hand-off.
type OrcaMail struct {
	ID          string `json:"id"`
	Type        string `json:"type"`
	At          int64  `json:"at"`
	Dispatch    string `json:"dispatch"` // worker_done: its dispatch
	FromBot     string `json:"fromBot"`  // handoff: the sending bot, by name
	From        string `json:"from"`     // the sender's handle
	To          string `json:"to"`       // the receiver's handle
	ToSession   string `json:"toSession"`
	ToAssignee  string `json:"toAssignee"` // to a dispatch: its worker's session
	FromSession string `json:"fromSession"`
}

// OrcaQuestion is an unanswered question an agent asked another agent.
type OrcaQuestion struct {
	ID      string `json:"id"`
	Session string `json:"session"` // the asker's session id
	Subject string `json:"subject"`
	At      int64  `json:"at"`
}

// OrcaSession is an agent session whose last turn did not end well.
type OrcaSession struct {
	ID            string `json:"id"`
	UsageResetsAt int64  `json:"usageResetsAt"` // held by a usage limit until then
	LastOutcome   string `json:"lastOutcome"`   // success, failure, interruption, cancellation
	LastOutcomeAt int64  `json:"lastOutcomeAt"`
}

// DefaultOrcaDataDir is where Orca keeps its stores on this OS.
func DefaultOrcaDataDir() string {
	if runtime.GOOS == "darwin" {
		if h, err := os.UserHomeDir(); err == nil {
			return filepath.Join(h, "Library", "Application Support", "orca")
		}
	}
	if d, err := os.UserConfigDir(); err == nil {
		return filepath.Join(d, "orca")
	}
	return ""
}

// mailWindow is how far back a report's mail and open questions go.
const (
	mailWindow     = "-10 minutes"
	questionWindow = "-1 day"
	dispatchWindow = "-7 days"
)

var orcaQueries = []struct {
	file, sql string
	into      func(*OrcaData) any
}{
	{"bot-items.sqlite", `
select i.chat_id as chat, i.status, i.title, i.last_activity_at as updated,
  coalesce((select json_extract(e.data,'$.text') from item_events e where e.id = i.question_event), '') as question,
  coalesce((select json_extract(e.data,'$.note') from item_events e where e.id = i.wait_event), '') as note
from items i
where i.status in ('needs_you','waiting')
  and (i.snoozed_until is null or i.snoozed_until < cast(unixepoch('subsec')*1000 as integer))`,
		func(d *OrcaData) any { return &d.Items }},
	{"orchestration.db", `
select c.id, coalesce(c.assignee_orca_session_id,'') as assignee, coalesce(c.creator_orca_session_id,'') as creator,
  coalesce(r.coordinator_orca_session_id,'') as coordinator, c.status, coalesce(w.state,'') as workerState,
  coalesce(c.progress_note,'') as progress,
  c.id in (select json_extract(m.payload,'$.dispatchId') from messages m where m.type = 'worker_done') as reported
from dispatch_contexts c
left join worker_dispatches w on w.dispatch_id = c.id
left join runs r on r.id = c.run_id
where c.created_at > datetime('now','` + dispatchWindow + `') and c.assignee_orca_session_id is not null`,
		func(d *OrcaData) any { return &d.Dispatches }},
	{"orchestration.db", `
select m.id, m.type, cast(unixepoch(m.created_at)*1000 as integer) as at,
  coalesce(json_extract(m.payload,'$.dispatchId'),'') as dispatch,
  coalesce(json_extract(m.payload,'$.botRequest.from'),'') as fromBot,
  m.from_handle as "from", m.to_handle as "to",
  coalesce(r.coordinator_orca_session_id,'') as toSession,
  coalesce(dc.assignee_orca_session_id,'') as toAssignee,
  coalesce(fc.assignee_orca_session_id, case when m.from_handle like 'orca_session_id:%' then substr(m.from_handle,17) end, '') as fromSession
from messages m
left join runs r on m.to_handle = 'run:' || r.id
left join dispatch_contexts dc on m.to_handle = 'dispatch:' || dc.id
left join dispatch_contexts fc on fc.assignee_handle = m.from_handle
where m.type in ('worker_done','handoff') and m.created_at > datetime('now','` + mailWindow + `')`,
		func(d *OrcaData) any { return &d.Mail }},
	{"orchestration.db", `
select m.id, m.subject, cast(unixepoch(m.created_at)*1000 as integer) as at,
  coalesce(fc.assignee_orca_session_id, case when m.from_handle like 'orca_session_id:%' then substr(m.from_handle,17) end, '') as session
from messages m
left join dispatch_contexts fc on fc.assignee_handle = m.from_handle
where m.type = 'question' and m.created_at > datetime('now','` + questionWindow + `')
  and m.id not in (select a.reply_to from messages a where a.reply_to is not null)`,
		func(d *OrcaData) any { return &d.Questions }},
	{"agent-session-domain.db", `
select session_id as id,
  coalesce(json_extract(record_json,'$.usageLimitContinueCancel.resetsAt'),0) as usageResetsAt,
  coalesce(json_extract(record_json,'$.lastTurn.outcome'),'') as lastOutcome,
  coalesce(json_extract(record_json,'$.lastTurn.at'),0) as lastOutcomeAt
from agent_session_records
where json_extract(record_json,'$.usageLimitContinueCancel') is not null
   or json_extract(record_json,'$.lastTurn.outcome') in ('failure','interruption','cancellation')`,
		func(d *OrcaData) any { return &d.Sessions }},
}

// ReadOrcaData reads Orca's stores in dir with the sqlite3 CLI, read-only.
// A missing store or table leaves its part empty; the error says what was
// skipped, and the data that could be read is returned anyway.
func ReadOrcaData(ctx context.Context, sqlite3, dir string) (*OrcaData, error) {
	if sqlite3 == "" {
		sqlite3 = "sqlite3"
	}
	if _, err := exec.LookPath(sqlite3); err != nil {
		return nil, fmt.Errorf("orca data: %w", err)
	}
	d := &OrcaData{}
	var errs []error
	for _, q := range orcaQueries {
		path := filepath.Join(dir, q.file)
		if _, err := os.Stat(path); err != nil {
			errs = append(errs, fmt.Errorf("orca data: %s: not found", q.file))
			continue
		}
		ctx, cancel := context.WithTimeout(ctx, orcaTimeout)
		var stderr bytes.Buffer
		// mode=ro opens the file read-only; -readonly refuses writes too.
		cmd := exec.CommandContext(ctx, sqlite3, "-readonly", "-json", "file:"+path+"?mode=ro", q.sql)
		cmd.Stderr = &stderr
		out, err := cmd.Output()
		cancel()
		if err != nil {
			errs = append(errs, fmt.Errorf("orca data: %s: %w: %s", q.file, err, clip(strings.TrimSpace(stderr.String()), 200)))
			continue
		}
		if len(bytes.TrimSpace(out)) == 0 {
			continue // no rows
		}
		if err := json.Unmarshal(out, q.into(d)); err != nil {
			errs = append(errs, fmt.Errorf("orca data: %s: %w", q.file, err))
		}
	}
	return d, errors.Join(errs...)
}

// classifyWait turns a wait note into a Wait* code. The note is private
// text read on the reporting machine; only the code leaves it.
func classifyWait(note string, bots []string, own string) string {
	n := strings.ToLower(note)
	has := func(words ...string) bool {
		for _, w := range words {
			if strings.Contains(n, w) {
				return true
			}
		}
		return false
	}
	switch {
	case has("paused", "pause "):
		return WaitPaused
	case has(" ci", "ci ", "checks", "check run", "pipeline", "build ", "pr checks"):
		return WaitCI
	case has("review"):
		return WaitReview
	case has("deploy", "go-live", "go live", "release", "rollout", "roll out"):
		return WaitDeploy
	}
	for _, b := range bots {
		if b != "" && !strings.EqualFold(b, own) && strings.Contains(n, strings.ToLower(b)) {
			return WaitBot
		}
	}
	if has("bot", "worker", "agent", "answer", "mail") {
		return WaitBot
	}
	return WaitOther
}

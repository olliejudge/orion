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
	"time"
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

// OrcaUserData is where Orca keeps its data on goos, the same rule the orca
// CLI uses: $ORCA_USER_DATA_PATH if set, else ~/Library/Application
// Support/orca on macOS and $XDG_CONFIG_HOME/orca (~/.config/orca) elsewhere.
func OrcaUserData(goos, home string, getenv func(string) string) string {
	if p := getenv("ORCA_USER_DATA_PATH"); p != "" {
		return p
	}
	if goos == "darwin" {
		return filepath.Join(home, "Library", "Application Support", "orca")
	}
	if x := getenv("XDG_CONFIG_HOME"); x != "" {
		return filepath.Join(x, "orca")
	}
	return filepath.Join(home, ".config", "orca")
}

// DefaultOrcaDataDir is where Orca keeps its stores on this machine; "" if
// there is no home folder.
func DefaultOrcaDataDir() string {
	home, err := os.UserHomeDir()
	if err != nil || home == "" {
		return ""
	}
	return OrcaUserData(runtime.GOOS, home, os.Getenv)
}

// macSQLite is the sqlite3 CLI every Mac ships.
const macSQLite = "/usr/bin/sqlite3"

// FindSQLite picks the sqlite3 CLI: sqlite3 on PATH, else, on a Mac,
// /usr/bin/sqlite3 (launchd's PATH has /usr/bin, but a reporter started
// with an odd environment should still find it). "" when there is none.
func FindSQLite(goos string, lookPath func(string) (string, error), isExec func(string) bool) string {
	if p, err := lookPath("sqlite3"); err == nil {
		return p
	}
	if goos == "darwin" && isExec(macSQLite) {
		return macSQLite
	}
	return ""
}

func isExecFile(p string) bool {
	fi, err := os.Stat(p)
	return err == nil && !fi.IsDir() && fi.Mode().Perm()&0o111 != 0
}

// storeURI is a read-only SQLite URI for path. Orca's Mac folder has a
// space in it (Application Support), and a path may hold ? or #, so they
// are escaped as the URI form wants.
func storeURI(path string) string {
	r := strings.NewReplacer("%", "%25", " ", "%20", "?", "%3f", "#", "%23")
	return "file:" + r.Replace(filepath.ToSlash(path)) + "?mode=ro"
}

// storeBusy is how long a read waits for Orca to let go of a locked store
// before that part of the report is left out.
var storeBusy = 2 * time.Second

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
  and (i.snoozed_until is null or i.snoozed_until < cast((julianday('now') - 2440587.5) * 86400000 as integer))`,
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
select m.id, m.type, cast((julianday(m.created_at) - 2440587.5) * 86400000 as integer) as at,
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
select m.id, m.subject, cast((julianday(m.created_at) - 2440587.5) * 86400000 as integer) as at,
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
// A missing store leaves its part empty and is no error (an older Orca may
// not have it). A store that is locked past storeBusy, is not a database,
// or has another shape also leaves its part empty, and the error says so;
// the data that could be read is returned anyway.
func ReadOrcaData(ctx context.Context, sqlite3, dir string) (*OrcaData, error) {
	if sqlite3 == "" {
		sqlite3 = FindSQLite(runtime.GOOS, exec.LookPath, isExecFile)
	}
	if sqlite3 == "" {
		return nil, errors.New("orca data: no sqlite3 CLI")
	}
	if _, err := exec.LookPath(sqlite3); err != nil {
		return nil, fmt.Errorf("orca data: %w", err)
	}
	if fi, err := os.Stat(dir); err != nil || !fi.IsDir() {
		return nil, fmt.Errorf("orca data: no folder %s", dir)
	}
	d := &OrcaData{}
	var errs []error
	for _, q := range orcaQueries {
		path := filepath.Join(dir, q.file)
		if _, err := os.Stat(path); err != nil {
			continue // an Orca without this store: that part is just absent
		}
		ctx, cancel := context.WithTimeout(ctx, orcaTimeout)
		var stderr bytes.Buffer
		// mode=ro opens the file read-only; -readonly refuses writes too.
		// The busy timeout rides out a store Orca is writing to.
		busy := fmt.Sprintf(".timeout %d", storeBusy.Milliseconds())
		cmd := exec.CommandContext(ctx, sqlite3, "-readonly", "-json", "-cmd", busy, storeURI(path), q.sql)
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
		// A store with another shape gives rows that do not fit: leave that
		// part out whole rather than keep half of it.
		into := q.into(d)
		if err := json.Unmarshal(out, into); err != nil {
			errs = append(errs, fmt.Errorf("orca data: %s: unexpected rows (%w)", q.file, err))
			clearSlice(into)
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

// clearSlice empties the slice p points to.
func clearSlice(p any) {
	switch x := p.(type) {
	case *[]OrcaItem:
		*x = nil
	case *[]OrcaDispatch:
		*x = nil
	case *[]OrcaMail:
		*x = nil
	case *[]OrcaQuestion:
		*x = nil
	case *[]OrcaSession:
		*x = nil
	}
}

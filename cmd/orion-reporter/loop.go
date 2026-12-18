package main

import (
	"context"
	"errors"
	"io/fs"
	"math/rand/v2"
	"os"
	"os/exec"
	"strings"
	"time"

	"github.com/olliejudge/orion/internal/city"
)

// The reporting loop. It is written for a laptop: Orca may be closed, the
// server may be out of reach (asleep, off the tailnet), and the machine may
// sleep for hours between two ticks. None of that ends the process; it only
// changes what is sent and how soon the next attempt comes.

const (
	// maxBackoff caps the wait between failed attempts.
	maxBackoff = time.Minute
	// sleepGap is how far the wall clock must run ahead of the monotonic
	// clock (which stops while the machine sleeps) to count as a wake.
	sleepGap = 10 * time.Second
)

type reporter struct {
	collect  func(context.Context) (city.Report, error)
	send     func(context.Context, city.Report) error
	name     string // --name; "" means Orca's name, else the last one seen
	platform string
	interval time.Duration
	hostname func() (string, error)
	logf     func(string, ...any)
	reset    func() // drops idle connections after a failure or a wake

	last   city.Report // the last report Orca gave, for an idle report's name and bots
	status string      // the condition last logged; "" means reporting normally
}

// orcaDown says whether err means Orca is not there to ask: its CLI is
// missing, or the CLI answered that no Orca runtime is running.
func orcaDown(err error) bool {
	return errors.Is(err, exec.ErrNotFound) || errors.Is(err, fs.ErrNotExist) ||
		strings.Contains(err.Error(), "runtime_unavailable")
}

// idle is the report for a machine that is up while Orca is not: the
// machine, its bots as last seen, no workspaces and so no agents.
func (r *reporter) idle(now time.Time) city.Report {
	name := r.name
	if name == "" {
		name = r.last.Machine.Name
	}
	if name == "" && r.hostname != nil {
		if h, err := r.hostname(); err == nil {
			name = strings.TrimSuffix(h, ".local")
		}
	}
	bots := r.last.Bots
	if bots == nil {
		bots = []city.ReportBot{}
	}
	return city.Report{
		Version:     city.ReportVersion,
		Machine:     city.ReportMachine{Name: name, Platform: r.platform},
		SentAt:      now.UnixMilli(),
		IntervalSec: max(1, int(r.interval/time.Second)),
		Bots:        bots,
		Workspaces:  []city.ReportWorkspace{},
		Peers:       r.last.Peers,
	}
}

// step makes and sends one report. It returns the condition to log ("" for
// a normal report) and whether the attempt failed.
func (r *reporter) step(ctx context.Context) (status string, failed bool) {
	rep, err := r.collect(ctx)
	var partial *city.PartialError
	switch {
	case err == nil:
		r.last = rep
	case errors.As(err, &partial):
		// Orca's stores (items, dispatches, mail, sessions) could not all
		// be read: the report still has every agent, without that detail.
		r.last = rep
		status = "some of Orca's data is unreadable (" + firstLine(err.Error()) + "); reporting without it"
	case orcaDown(err):
		rep = r.idle(time.Now())
		if verr := rep.Validate(); verr != nil {
			return "Orca is not running and " + verr.Error() + "; pass --name", true
		}
		status = "Orca is not running (" + firstLine(err.Error()) + "); reporting this machine with no agents"
	default:
		return err.Error(), true
	}
	if err := r.send(ctx, rep); err != nil {
		return err.Error(), true
	}
	return status, false
}

func firstLine(s string) string {
	s, _, _ = strings.Cut(s, "\n")
	return clipText(s, 200)
}

func clipText(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n] + "…"
}

// run reports until ctx is done.
func (r *reporter) run(ctx context.Context) {
	fails := 0
	for {
		status, failed := r.step(ctx)
		if ctx.Err() != nil {
			return
		}
		if status != r.status {
			switch {
			case status != "":
				r.logf("%s", status)
			default:
				r.logf("reporting again")
			}
			r.status = status
		}
		delay := r.interval
		if failed {
			fails++
			delay = backoff(r.interval, fails)
			if r.reset != nil {
				r.reset()
			}
		} else {
			fails = 0
		}
		woke, done := wait(ctx, delay)
		if done {
			return
		}
		if woke {
			fails = 0
			if r.reset != nil {
				r.reset()
			}
		}
	}
}

// backoff is the wait after the n-th failure in a row: the interval,
// doubling per failure up to maxBackoff, with up to 10% jitter so a fleet
// does not retry in step.
func backoff(interval time.Duration, n int) time.Duration {
	d := interval
	for i := 1; i < n && d < maxBackoff; i++ {
		d *= 2
	}
	d = min(d, maxBackoff)
	return d + rand.N(d/10+1)
}

// wait waits d, or less if the machine sleeps and wakes meanwhile: the
// monotonic clock stops during sleep, so a timer set before it would fire
// up to d late after wake. It checks once a second whether the wall clock
// ran ahead, and reports woke if so. done means ctx ended.
func wait(ctx context.Context, d time.Duration) (woke, done bool) {
	start := time.Now()
	wallStart := start.Round(0) // without its monotonic reading
	t := time.NewTicker(min(d, time.Second))
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return false, true
		case <-t.C:
			now := time.Now()
			if slept(start, wallStart, now) {
				return true, false
			}
			if now.Sub(start) >= d {
				return false, false
			}
		}
	}
}

// slept says whether the wall clock moved sleepGap more than the monotonic
// clock between start (with its monotonic reading) and now.
func slept(start, wallStart, now time.Time) bool {
	mono := now.Sub(start)
	wall := now.Round(0).Sub(wallStart)
	return wall-mono > sleepGap
}

// timestamps says whether log lines need their own time: not under systemd,
// whose journal stamps them, but under launchd, which writes a plain file.
func timestamps() bool { return os.Getenv("JOURNAL_STREAM") == "" }

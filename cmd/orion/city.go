package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/olliejudge/orion/internal/city"
	"github.com/olliejudge/orion/internal/version"
)

// cityFlags are the --city* flags. Any of them turns the city feed on.
type cityFlags struct {
	on        bool
	orca      string
	orcaData  string
	poll      time.Duration
	password  string
	reporters string
	replay    string
	record    string
}

func (c *cityFlags) register(fs *flag.FlagSet) {
	fs.BoolVar(&c.on, "city", false, "serve the city feed under /api/city/: a public, redacted snapshot and stream, and a private one behind a login (see docs/city/feed.md)")
	fs.StringVar(&c.orca, "city-orca", "", "poll this machine's Orca through this orca CLI (e.g. orca) for the city feed")
	fs.StringVar(&c.orcaData, "city-orca-data", "", "folder of Orca's stores that --city-orca also reads, read-only, with the sqlite3 CLI (default: Orca's folder for this OS; - to skip)")
	fs.DurationVar(&c.poll, "city-poll", 5*time.Second, "how often --city-orca polls Orca")
	fs.StringVar(&c.password, "city-password-file", "", "file holding the city login password (default: the "+city.PasswordCredential+" systemd credential, else $"+city.PasswordEnv+")")
	fs.StringVar(&c.reporters, "city-reporter-tokens", "", "file of tokens reporters push with, one per line as TOKEN or MACHINE TOKEN (default: the "+city.ReporterCredential+" systemd credential, else $"+city.ReporterEnv+")")
	fs.StringVar(&c.replay, "city-replay", "", "play a city feed instead of live data: synthetic, synthetic:SEED, or a recording made with --city-record")
	fs.StringVar(&c.record, "city-record", "", "append every city input (private data) to this file, for --city-replay")
}

func (c *cityFlags) enabled() bool {
	return c.on || c.orca != "" || c.password != "" || c.reporters != "" || c.replay != "" || c.record != ""
}

// cityRun starts the feed's goroutines once the server is up.
type cityRun func(ctx context.Context, git city.GitSource, stderr io.Writer)

// setup builds the city handler, or returns nil if the feed is off.
func (c *cityFlags) setup(getenv func(string) string) (*city.Handler, cityRun, func(), error) {
	if !c.enabled() {
		return nil, nil, func() {}, nil
	}
	if c.orca != "" && c.replay != "" {
		return nil, nil, nil, errors.New("--city-orca and --city-replay cannot be used together")
	}
	if c.poll < time.Second {
		return nil, nil, nil, fmt.Errorf("invalid --city-poll %s: must be at least 1s", c.poll)
	}
	var seed uint64
	var replayFile *os.File
	switch {
	case c.replay == "synthetic":
		seed = 1
	case strings.HasPrefix(c.replay, "synthetic:"):
		n, err := strconv.ParseUint(strings.TrimPrefix(c.replay, "synthetic:"), 10, 64)
		if err != nil {
			return nil, nil, nil, fmt.Errorf("invalid --city-replay %q: want synthetic:NUMBER", c.replay)
		}
		seed = n
	case c.replay != "":
		f, err := os.Open(c.replay)
		if err != nil {
			return nil, nil, nil, fmt.Errorf("--city-replay: %w", err)
		}
		replayFile = f
	}
	auth, err := city.LoadAuth(
		city.SecretSource{File: c.password, Credential: city.PasswordCredential, Env: city.PasswordEnv},
		city.SecretSource{File: c.reporters, Credential: city.ReporterCredential, Env: city.ReporterEnv},
		getenv)
	if err != nil {
		closeFile(replayFile)
		return nil, nil, nil, err
	}
	opt := city.Options{Version: version.Version}
	var recordFile *os.File
	if c.record != "" {
		recordFile, err = os.OpenFile(c.record, os.O_WRONLY|os.O_CREATE|os.O_APPEND, 0o600)
		if err != nil {
			closeFile(replayFile)
			return nil, nil, nil, fmt.Errorf("--city-record: %w", err)
		}
		opt.Record = recordFile
	}
	feed := city.New(opt)
	h := &city.Handler{Feed: feed, Auth: auth}
	cleanup := func() {
		closeFile(replayFile)
		closeFile(recordFile)
	}
	run := func(ctx context.Context, git city.GitSource, stderr io.Writer) {
		go feed.Run(ctx)
		logf := func(format string, a ...any) { fmt.Fprintf(stderr, "orion: "+format+"\n", a...) }
		switch {
		case replayFile != nil:
			go func() {
				if err := city.Replay(ctx, replayFile, feed); err != nil {
					logf("city: %v", err)
				}
			}()
		case c.replay != "":
			go city.NewSynthetic(seed, nil).Run(ctx, feed, 2*time.Second)
		default:
			go city.FollowGit(ctx, git, feed)
			if c.orca != "" {
				col := city.Collector{Orca: c.orca, Interval: c.poll, Data: c.orcaData}
				go col.Poll(ctx, func(r city.Report) error { return feed.Report(r, "") }, logf)
			}
		}
	}
	return h, run, cleanup, nil
}

func closeFile(f *os.File) {
	if f != nil {
		_ = f.Close()
	}
}

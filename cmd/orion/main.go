// Command orion serves a live, animated map of a git repository.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/url"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"syscall"

	"github.com/olliejudge/orion/internal/gitx"
	"github.com/olliejudge/orion/internal/procgroup"
	"github.com/olliejudge/orion/internal/repo"
	"github.com/olliejudge/orion/internal/server"
	"github.com/olliejudge/orion/internal/version"
	"github.com/olliejudge/orion/internal/webassets"
)

// baseContext is the parent of run's signal context; tests replace it with a
// cancellable one to stand in for Ctrl-C.
var baseContext = context.Background

// tokenPath is where the auth token is kept, so orion's URL stays the same
// across runs. Tests point it at a temp dir.
var tokenPath = func() (string, error) {
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "orion", "token"), nil
}

// source is a repo.Engine or, for several repos, a repo.Workspace.
type source interface {
	server.Source
	Run(ctx context.Context) error
}

func main() {
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr))
}

// run parses args and executes the CLI, returning the process exit code:
// 0 ok (including Ctrl-C), 1 runtime error, 2 usage error.
func run(args []string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("orion", flag.ContinueOnError)
	fs.SetOutput(stderr)
	fs.Usage = func() {
		fmt.Fprintln(stderr, "usage: orion [path...] [--name NAME] [--port N] [--no-open] [--base BRANCH] [--repos-file FILE] [--allow-host HOST]... [--git-jobs N] [--city] [--city-orca CLI] [--city-orca-data DIR] [--city-reporter-tokens FILE] [--city-password-file FILE] [--city-replay SOURCE] [--dev] [--version]")
		fs.PrintDefaults()
	}
	port := fs.Int("port", 7070, "port to listen on (the next free port is used if taken); with a socket from systemd (LISTEN_FDS), that socket, which must be on this port")
	noOpen := fs.Bool("no-open", false, "do not open the browser, and print the URL without its token")
	base := fs.String("base", "", "branch to compare against (default: origin/HEAD, main, master, current)")
	dev := fs.Bool("dev", false, "serve only /ws; the UI comes from the Vite dev server")
	showVersion := fs.Bool("version", false, "print the version and exit")
	gitJobs := fs.Int("git-jobs", defaultGitJobs(), "the most git commands to run at once, across every repo and worktree (0: no limit)")
	reposFile := fs.String("repos-file", "", "also map the repos listed in this file, one path per line; re-read on SIGHUP to add or drop repos without a restart")
	name := fs.String("name", "", "with several repos, the project name (default: the repo names' common prefix)")
	var cf cityFlags
	cf.register(fs)
	var allowHosts []string
	fs.Func("allow-host", "also accept this exact hostname, e.g. behind a reverse proxy (repeatable)", func(v string) error {
		h, err := server.CheckAllowHost(v)
		if err == nil {
			allowHosts = append(allowHosts, h)
		}
		return err
	})

	// Go's flag package stops at the first positional argument; keep parsing
	// so `orion . --port 8080` works as well as `orion --port 8080 .`.
	var positional []string
	for {
		if err := fs.Parse(args); err != nil {
			if errors.Is(err, flag.ErrHelp) {
				return 0
			}
			return 2
		}
		if fs.NArg() == 0 {
			break
		}
		positional = append(positional, fs.Arg(0))
		args = fs.Args()[1:]
	}
	if *showVersion {
		fmt.Fprintf(stdout, "orion %s\n", version.Version)
		return 0
	}
	if *gitJobs < 0 {
		fmt.Fprintf(stderr, "orion: invalid --git-jobs %d: must be 0 (no limit) or more\n", *gitJobs)
		return 2
	}
	if *port < 0 || *port > server.MaxPort {
		fmt.Fprintf(stderr, "orion: invalid --port %d: must be 1-%d\n", *port, server.MaxPort)
		return 2
	}
	cityHandler, cityStart, cityCleanup, err := cf.setup(os.Getenv)
	if err != nil {
		fmt.Fprintln(stderr, "orion:", firstLine(err))
		return 1
	}
	defer cityCleanup()
	// Listen for SIGHUP before anything slow, so an early one is not fatal.
	var hup chan os.Signal
	if *reposFile != "" {
		hup = make(chan os.Signal, 1)
		signal.Notify(hup, syscall.SIGHUP)
		defer signal.Stop(hup)
	}
	repoPaths := func() ([]string, error) {
		if *reposFile == "" {
			if len(positional) == 0 {
				return []string{"."}, nil
			}
			return positional, nil
		}
		listed, err := readReposFile(*reposFile)
		if err != nil {
			return nil, err
		}
		return append(slices.Clone(positional), listed...), nil
	}
	paths, err := repoPaths()
	if err == nil && len(paths) == 0 {
		err = fmt.Errorf("%s lists no repos", *reposFile)
	}
	if err != nil {
		fmt.Fprintln(stderr, "orion:", firstLine(err))
		return 1
	}

	ctx, stop := signal.NotifyContext(baseContext(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	// Paths on the command line must open; a listed one that does not is
	// skipped with a warning, at startup as on a reload.
	required := len(paths)
	if *reposFile != "" {
		required = len(positional)
	}
	runner := gitx.Runner{Jobs: gitx.NewJobs(*gitJobs)}
	engines, dups, failed, err := repo.OpenAll(ctx, paths, required, *base, runner)
	if err == nil && len(engines) == 0 {
		err = fmt.Errorf("none of the repos in %s could be opened", *reposFile)
	}
	if err != nil {
		if ctx.Err() != nil {
			return 0 // Ctrl-C during startup interrupted git: not a failure
		}
		for _, f := range failed {
			fmt.Fprintln(stderr, "orion: skipping", firstLine(f))
		}
		fmt.Fprintln(stderr, "orion:", firstLine(err))
		return 1
	}
	for _, d := range dups {
		fmt.Fprintf(stderr, "orion: skipping %s: its repo is already listed\n", d)
	}
	for _, f := range failed {
		fmt.Fprintln(stderr, "orion: skipping", firstLine(f))
	}
	// One repo is served as-is; several, or a list that may grow, are
	// combined by a Workspace.
	var eng source = engines[0]
	var ws *repo.Workspace
	served := engines[0].Snapshot().Repo.Name
	if len(engines) > 1 || *reposFile != "" {
		ws = repo.NewWorkspace(*name, engines)
		eng = ws
		served = fmt.Sprintf("%s (%s)", ws.Name(), strings.Join(ws.Keys(), ", "))
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	tok, tokenFile := loadToken(stderr)
	// The token is a password: print it only to a person at a terminal who
	// may need to open the URL by hand, never into a log or service journal.
	showToken := !*noOpen && isTerminal(stdout)
	if tokenFile == "" && !showToken && (*noOpen || *dev) {
		// A one-off token that is neither printed nor handed to a browser
		// would leave nobody able to open the map.
		fmt.Fprintln(stderr, "orion: no usable token file, and with --no-open or --dev (or stdout not a terminal) the one-off token would be shown nowhere; fix the token file or run at a terminal without --no-open")
		return 1
	}
	srv, err := server.Start(ctx, eng, server.Options{
		Port: *port, Dev: *dev, Assets: webassets.FS(), Token: tok,
		AllowHosts: allowHosts, City: cityHandler,
	})
	if err != nil {
		if ctx.Err() != nil {
			return 0
		}
		fmt.Fprintln(stderr, "orion:", firstLine(err))
		return 1
	}
	u, err := url.Parse(srv.URL)
	if err != nil {
		fmt.Fprintln(stderr, "orion:", err)
		return 1
	}
	if *dev && *port != 0 && u.Port() != strconv.Itoa(*port) {
		// Vite's /ws proxy targets one fixed port, so a fallback port would
		// leave the dev UI talking to whatever holds the requested one.
		cancel()
		_ = srv.Wait()
		fmt.Fprintf(stderr, "orion: port %d is in use; --dev does not fall back to another port, as Vite proxies /ws to this one\n", *port)
		return 1
	}
	fmt.Fprintf(stdout, "orion %s serving %s\n  %s\n", version.Version, served, printedURL(u, showToken))
	if *dev {
		vite := &url.URL{Scheme: "http", Host: fmt.Sprintf("localhost:%d", server.VitePort), Path: "/", RawQuery: u.RawQuery}
		fmt.Fprintf(stdout, "  dev UI (Vite): %s\n", printedURL(vite, showToken))
	}
	if !showToken {
		fmt.Fprintf(stdout, "  %s\n", tokenHint(tokenFile))
	}
	if cityStart != nil {
		pub := url.URL{Scheme: u.Scheme, Host: u.Host, Path: "/api/city/public/snapshot"}
		fmt.Fprintf(stdout, "  city feed: %s\n", pub.String())
		cityStart(ctx, eng, stderr)
	}
	if !*noOpen && !*dev {
		if err := openBrowser(srv.URL); err != nil {
			fmt.Fprintln(stderr, "orion: could not open a browser:", err)
		}
	}

	runErr := make(chan error, 1)
	go func() { runErr <- eng.Run(ctx) }()
	if hup != nil {
		go func() {
			for {
				select {
				case <-ctx.Done():
					return
				case <-hup:
					reload(ctx, ws, repoPaths, *base, runner, stderr)
				}
			}
		}()
	}
	var engErr error
	select {
	case <-ctx.Done(): // Ctrl-C / SIGTERM
		stop() // a second Ctrl-C kills the process if shutdown stalls
		engErr = <-runErr
	case engErr = <-runErr: // the engine failed on its own
		cancel()
	}
	srvErr := srv.Wait() // every client has been sent a close frame
	for _, err := range []error{engErr, srvErr} {
		if err != nil {
			fmt.Fprintln(stderr, "orion:", firstLine(err))
			return 1
		}
	}
	return 0
}

// reload re-reads the repo list and brings ws in line with it, reporting
// what changed on stderr. On any error the map keeps its current repos.
func reload(ctx context.Context, ws *repo.Workspace, repoPaths func() ([]string, error), base string, r gitx.Runner, stderr io.Writer) {
	paths, err := repoPaths()
	if err != nil {
		fmt.Fprintln(stderr, "orion: reload:", firstLine(err))
		return
	}
	added, removed, dups, failed, err := ws.Reload(ctx, paths, base, r)
	for _, d := range dups {
		fmt.Fprintf(stderr, "orion: reload: skipping %s: its repo is already listed\n", d)
	}
	for _, f := range failed {
		fmt.Fprintln(stderr, "orion: reload: skipping", firstLine(f))
	}
	if err != nil {
		if ctx.Err() == nil {
			fmt.Fprintln(stderr, "orion: reload:", firstLine(err))
		}
		return
	}
	fmt.Fprintf(stderr, "orion: reloaded repos: %s (added %d, removed %d)\n", strings.Join(ws.Keys(), ", "), len(added), len(removed))
}

// readReposFile returns the repo paths listed in path: one per line, with
// blank lines and lines starting with # left out. A relative path is taken
// relative to the file's directory.
func readReposFile(path string) ([]string, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var paths []string
	for line := range strings.Lines(string(b)) {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		if !filepath.IsAbs(line) {
			line = filepath.Join(filepath.Dir(path), line)
		}
		paths = append(paths, line)
	}
	return paths, nil
}

// loadToken returns the stored token and the file it is kept in, or "" and
// "" (a random token for this run only) with a warning if it cannot be read
// or created.
func loadToken(stderr io.Writer) (tok, path string) {
	path, err := tokenPath()
	if err == nil {
		if tok, err = server.LoadToken(path); err == nil {
			return tok, path
		}
	}
	fmt.Fprintln(stderr, "orion: using a one-off URL, as the saved token is unavailable:", firstLine(err))
	return "", ""
}

// isTerminal reports whether w is a terminal. Tests replace it.
var isTerminal = func(w io.Writer) bool {
	f, ok := w.(*os.File)
	if !ok {
		return false
	}
	fi, err := f.Stat()
	return err == nil && fi.Mode()&os.ModeCharDevice != 0
}

// printedURL is u as printed: with its ?t= token only when showToken is set.
func printedURL(u *url.URL, showToken bool) string {
	if showToken {
		return u.String()
	}
	v := *u
	q := v.Query()
	q.Del("t")
	v.RawQuery = q.Encode()
	return v.String()
}

// tokenHint says where to find the token that printedURL left out.
func tokenHint(tokenFile string) string {
	const why = "not printed with --no-open or when stdout is not a terminal"
	if tokenFile == "" {
		return "(the one-off token for this run is " + why + "; it is in the URL opened in your browser)"
	}
	return fmt.Sprintf("(append ?t=TOKEN, with the token from %s; it is %s)", tokenFile, why)
}

// defaultGitJobs is --git-jobs' default: half the CPUs, at least two, so a
// burst of recomputes across many worktrees leaves the machine room.
func defaultGitJobs() int {
	return max(2, runtime.NumCPU()/2)
}

func firstLine(err error) string {
	s, _, _ := strings.Cut(err.Error(), "\n")
	return s
}

// openBrowser opens url with the platform's opener, without waiting for it.
// Tests replace it.
var openBrowser = func(url string) error {
	cmd, err := browserCommand(url)
	if err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	go func() { _ = cmd.Wait() }()
	return nil
}

// browserCommand builds the platform's opener for url, in its own process
// group so a Ctrl-C at orion's terminal does not reach it.
func browserCommand(url string) (*exec.Cmd, error) {
	var name string
	switch runtime.GOOS {
	case "darwin":
		name = "open"
	case "linux":
		name = "xdg-open"
	default:
		return nil, fmt.Errorf("unsupported platform %s", runtime.GOOS)
	}
	cmd := exec.Command(name, url)
	procgroup.Isolate(cmd)
	return cmd, nil
}

// Command orion-reporter is the reference city reporter: it reads this
// machine's Orca state through the orca CLI every few seconds and pushes it
// to an Orion server's POST /api/city/report. See docs/city/reporter.md.
package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"time"

	"github.com/olliejudge/orion/internal/city"
)

// tokenCredential is the reporter's token in systemd's credentials directory.
const tokenCredential = "orion-city-reporter-token"

func main() {
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr))
}

func run(args []string, stdout, stderr io.Writer) int {
	fs := flag.NewFlagSet("orion-reporter", flag.ContinueOnError)
	fs.SetOutput(stderr)
	server := fs.String("url", "", "the Orion server, e.g. http://127.0.0.1:7070 or https://box.example.ts.net")
	tokenFile := fs.String("token-file", "", "file holding the reporter token (default: the "+tokenCredential+" systemd credential, else $"+city.ReporterEnv+")")
	keychain := fs.String("token-keychain", "", "macOS: read the token from the login Keychain's generic password with this service name")
	orca := fs.String("orca", "", "the orca CLI (default: orca on PATH, else where Orca installs it)")
	name := fs.String("name", "", "machine name to report (default: Orca's name for this machine)")
	interval := fs.Duration("interval", 5*time.Second, "how often to report")
	once := fs.Bool("once", false, "report once and exit")
	orcaData := fs.String("orca-data", "", "folder of Orca's stores, read read-only with the sqlite3 CLI for items, dispatches, mail and usage limits (default: Orca's folder for this OS; - to skip)")
	print := fs.Bool("print", false, "print the report as JSON instead of sending it (it holds private text)")
	if err := fs.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return 0
		}
		return 2
	}
	if *interval < time.Second {
		fmt.Fprintln(stderr, "orion-reporter: --interval must be at least 1s")
		return 2
	}
	orcaFlag := *orca
	collect := func(ctx context.Context) (city.Report, error) {
		// Looked up on every report, so a CLI installed after the
		// reporter started is found without a restart.
		c := city.Collector{Orca: defaultFindOrca(orcaFlag, runtime.GOOS), Name: *name, Interval: *interval, Data: *orcaData}
		return c.Collect(ctx)
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if *print {
		r, err := collect(ctx)
		if err != nil {
			fmt.Fprintln(stderr, "orion-reporter:", err)
			return 1
		}
		enc := json.NewEncoder(stdout)
		enc.SetIndent("", "  ")
		_ = enc.Encode(r)
		return 0
	}
	if *server == "" {
		fmt.Fprintln(stderr, "orion-reporter: --url is required")
		return 2
	}
	endpoint := strings.TrimSuffix(*server, "/") + city.Prefix + "report"
	tokens := func(context.Context) (string, error) { return loadToken(*tokenFile) }
	if *keychain != "" {
		if *tokenFile != "" {
			fmt.Fprintln(stderr, "orion-reporter: give --token-file or --token-keychain, not both")
			return 2
		}
		tokens = func(ctx context.Context) (string, error) { return keychainToken(ctx, *keychain) }
	} else if _, err := loadToken(*tokenFile); err != nil {
		// A file or credential that is not there now will not appear
		// by retrying; say so and stop.
		fmt.Fprintln(stderr, "orion-reporter:", err)
		return 1
	}
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.IdleConnTimeout = 30 * time.Second
	client := &http.Client{Timeout: 15 * time.Second, Transport: transport}
	s := &sender{client: client, endpoint: endpoint, token: tokens}
	rep := &reporter{
		collect: collect, send: s.send, name: *name, platform: runtime.GOOS, interval: *interval,
		hostname: os.Hostname, logf: logger(stderr), reset: transport.CloseIdleConnections,
	}
	if *once {
		status, failed := rep.step(ctx)
		if failed {
			fmt.Fprintln(stderr, "orion-reporter:", status)
			return 1
		}
		if status != "" {
			fmt.Fprintln(stderr, "orion-reporter:", status)
		}
		return 0
	}
	rep.logf("reporting to %s every %s", endpoint, *interval)
	rep.run(ctx)
	return 0
}

// logger writes "orion-reporter: ..." lines, stamped with the time unless
// systemd's journal does that already.
func logger(w io.Writer) func(string, ...any) {
	stamp := timestamps()
	return func(format string, a ...any) {
		prefix := "orion-reporter: "
		if stamp {
			prefix = time.Now().Format(time.DateTime) + " " + prefix
		}
		fmt.Fprintf(w, prefix+format+"\n", a...)
	}
}

// sender pushes reports with a token it reads once and again after the
// server refuses it, so a token rotated in the Keychain is picked up.
type sender struct {
	client   *http.Client
	endpoint string
	token    func(context.Context) (string, error)
	cached   string
}

func (s *sender) send(ctx context.Context, r city.Report) error {
	if s.cached == "" {
		t, err := s.token(ctx)
		if err != nil {
			return err
		}
		s.cached = t
	}
	err := push(ctx, s.client, s.endpoint, s.cached, r)
	var he *httpError
	if errors.As(err, &he) && (he.code == http.StatusUnauthorized || he.code == http.StatusForbidden) {
		s.cached = ""
	}
	return err
}

// httpError is a report the server answered with something other than 204.
type httpError struct {
	code int
	msg  string
}

func (e *httpError) Error() string { return e.msg }

func loadToken(file string) (string, error) {
	if file == "" {
		if dir := os.Getenv("CREDENTIALS_DIRECTORY"); dir != "" {
			if p := filepath.Join(dir, tokenCredential); fileExists(p) {
				file = p
			}
		}
	}
	if file == "" {
		if t := os.Getenv(city.ReporterEnv); t != "" {
			return t, nil
		}
		return "", fmt.Errorf("no token: give --token-file, the %s credential or $%s", tokenCredential, city.ReporterEnv)
	}
	f, err := os.Open(file)
	if err != nil {
		return "", err
	}
	defer func() { _ = f.Close() }()
	fi, err := f.Stat()
	if err != nil {
		return "", err
	}
	// The same check as the server's: 0600, or a systemd credential whose
	// directory and file are owned by root or this user and shut to others.
	if err := city.CheckSecretMode(file, fi, os.Getenv); err != nil {
		return "", err
	}
	b, err := io.ReadAll(f)
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(string(b)), nil
}

func fileExists(p string) bool {
	_, err := os.Stat(p)
	return err == nil
}

func push(ctx context.Context, client *http.Client, endpoint, token string, r city.Report) error {
	body, err := json.Marshal(r)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusNoContent {
		msg, _ := io.ReadAll(io.LimitReader(resp.Body, 500))
		return &httpError{code: resp.StatusCode, msg: fmt.Sprintf("%s answered %s: %s", endpoint, resp.Status, strings.TrimSpace(string(msg)))}
	}
	return nil
}

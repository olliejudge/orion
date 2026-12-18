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
	orca := fs.String("orca", "orca", "the orca CLI")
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
	col := city.Collector{Orca: *orca, Name: *name, Interval: *interval, Data: *orcaData}
	// collect warns about a partial report (Orca's stores unreadable) and sends it anyway.
	collect := func(ctx context.Context) (city.Report, error) {
		r, err := col.Collect(ctx)
		var partial *city.PartialError
		if errors.As(err, &partial) {
			fmt.Fprintln(stderr, "orion-reporter: warning:", err)
			err = nil
		}
		return r, err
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
	token, err := loadToken(*tokenFile)
	if err != nil {
		fmt.Fprintln(stderr, "orion-reporter:", err)
		return 1
	}
	client := &http.Client{Timeout: 15 * time.Second}
	send := func(r city.Report) error { return push(ctx, client, endpoint, token, r) }
	if *once {
		r, err := collect(ctx)
		if err == nil {
			err = send(r)
		}
		if err != nil {
			fmt.Fprintln(stderr, "orion-reporter:", err)
			return 1
		}
		return 0
	}
	fmt.Fprintf(stderr, "orion-reporter: reporting to %s every %s\n", endpoint, *interval)
	col.Poll(ctx, send, func(format string, a ...any) { fmt.Fprintf(stderr, "orion-reporter: "+format+"\n", a...) })
	return 0
}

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
	fi, err := os.Stat(file)
	if err != nil {
		return "", err
	}
	if fi.Mode().Perm()&0o077 != 0 {
		return "", fmt.Errorf("%s is readable by group or others; chmod 600 it", file)
	}
	b, err := os.ReadFile(file)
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
		return fmt.Errorf("%s answered %s: %s", endpoint, resp.Status, strings.TrimSpace(string(msg)))
	}
	return nil
}

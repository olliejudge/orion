package main

import (
	"os"
	"os/exec"
	"path/filepath"

	"github.com/olliejudge/orion/internal/city"
)

// orcaUserData is where Orca keeps its data on goos (see city.OrcaUserData):
// the CLI lives under it, and so do the stores the reporter reads.
func orcaUserData(goos, home string, getenv func(string) string) string {
	return city.OrcaUserData(goos, home, getenv)
}

// orcaCandidates lists, in order, where the orca CLI may be when it is not on
// PATH. That matters most under launchd, whose PATH is only
// /usr/bin:/bin:/usr/sbin:/sbin, so a CLI installed into /usr/local/bin or
// /opt/homebrew/bin is not found by name.
func orcaCandidates(goos, home string, getenv func(string) string) []string {
	c := []string{filepath.Join(orcaUserData(goos, home, getenv), "cli", "bin", "orca")}
	if goos == "darwin" {
		c = append(c,
			"/usr/local/bin/orca",
			"/opt/homebrew/bin/orca",
			"/Applications/Orca.app/Contents/Resources/bin/orca",
			filepath.Join(home, "Applications", "Orca.app", "Contents", "Resources", "bin", "orca"),
		)
	} else {
		c = append(c, "/usr/local/bin/orca")
	}
	return c
}

// findOrca picks the orca CLI to run. An explicit --orca wins; then "orca"
// on PATH; then the first candidate that exists and is executable. When
// none is found it returns "orca", so the error says the CLI is missing.
func findOrca(flagValue, goos, home string, getenv func(string) string, lookPath func(string) (string, error), isExec func(string) bool) string {
	if flagValue != "" {
		return flagValue
	}
	if p, err := lookPath("orca"); err == nil {
		return p
	}
	if home != "" {
		for _, p := range orcaCandidates(goos, home, getenv) {
			if isExec(p) {
				return p
			}
		}
	}
	return "orca"
}

func isExecutable(p string) bool {
	fi, err := os.Stat(p)
	return err == nil && !fi.IsDir() && fi.Mode().Perm()&0o111 != 0
}

// defaultFindOrca is findOrca on this machine.
func defaultFindOrca(flagValue, goos string) string {
	home, _ := os.UserHomeDir()
	return findOrca(flagValue, goos, home, os.Getenv, exec.LookPath, isExecutable)
}

//go:build darwin

package main

import (
	"bytes"
	"context"
	"fmt"
	"os/exec"
	"strings"
	"time"
)

// keychainToken reads the reporter token from the login Keychain's generic
// password with this service name, through /usr/bin/security. The token
// travels on security's stdout only: never in argv, the environment or a
// file. An item added with `security add-generic-password` already trusts
// /usr/bin/security, so reading it raises no prompt.
func keychainToken(ctx context.Context, service string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	var stdout, stderr bytes.Buffer
	cmd := exec.CommandContext(ctx, "/usr/bin/security", "find-generic-password", "-s", service, "-w")
	cmd.Stdout, cmd.Stderr = &stdout, &stderr
	if err := cmd.Run(); err != nil {
		return "", fmt.Errorf("keychain item %q: %w: %s", service, err, strings.TrimSpace(stderr.String()))
	}
	t := strings.TrimSpace(stdout.String())
	if t == "" {
		return "", fmt.Errorf("keychain item %q is empty", service)
	}
	return t, nil
}

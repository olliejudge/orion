//go:build !darwin

package main

import (
	"context"
	"errors"
)

func keychainToken(context.Context, string) (string, error) {
	return "", errors.New("--token-keychain works on macOS only")
}

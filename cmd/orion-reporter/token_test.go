package main

import (
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

// systemd's LoadCredential= leaves the token 0440 in a directory shut to
// others (its group bits may be an ACL mask): accepted there, refused
// anywhere else.
func TestLoadTokenFromCredentialsDirectory(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("POSIX file modes")
	}
	const token = "0123456789abcdef0123456789abcdef"
	dir := filepath.Join(t.TempDir(), "credentials")
	if err := os.Mkdir(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	p := filepath.Join(dir, tokenCredential)
	if err := os.WriteFile(p, []byte(token+"\n"), 0o440); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(p, 0o440); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CREDENTIALS_DIRECTORY", dir)
	if got, err := loadToken(""); err != nil || got != token {
		t.Errorf("credential: %q, %v", got, err)
	}
	if got, err := loadToken(p); err != nil || got != token {
		t.Errorf("credential named by flag: %q, %v", got, err)
	}
	if err := os.Chmod(dir, 0o750); err != nil {
		t.Fatal(err)
	}
	if got, err := loadToken(""); err != nil || got != token {
		t.Errorf("credential in a 0750 directory (ACL mask): %q, %v", got, err)
	}
	if err := os.Chmod(dir, 0o705); err != nil {
		t.Fatal(err)
	}
	if _, err := loadToken(""); err == nil {
		t.Error("credential accepted from a directory others can enter")
	}
	if err := os.Chmod(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CREDENTIALS_DIRECTORY", t.TempDir())
	if _, err := loadToken(p); err == nil {
		t.Error("0440 token accepted outside the credentials directory")
	}
}

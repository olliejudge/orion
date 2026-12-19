package city

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

// credsDir makes a fake systemd credentials directory holding the city
// password with mode 0440, as LoadCredential= leaves it, and returns the
// directory and a getenv that names it.
func credsDir(t *testing.T, mode os.FileMode) (dir string, getenv func(string) string) {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("POSIX file modes")
	}
	dir = filepath.Join(t.TempDir(), "credentials")
	if err := os.Mkdir(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	p := filepath.Join(dir, PasswordCredential)
	if err := os.WriteFile(p, []byte(testPassword+"\n"), 0o440); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(p, 0o440); err != nil { // past the umask
		t.Fatal(err)
	}
	// 0500 in production; the test keeps the owner's write bit so that
	// t.TempDir can clean up.
	if err := os.Chmod(dir, mode); err != nil {
		t.Fatal(err)
	}
	return dir, func(k string) string {
		if k == "CREDENTIALS_DIRECTORY" {
			return dir
		}
		return ""
	}
}

func loadPassword(file string, getenv func(string) string) error {
	_, err := LoadAuth(SecretSource{File: file, Credential: PasswordCredential}, SecretSource{}, getenv)
	return err
}

func TestCredentialsDirectoryAcceptsGroupReadable(t *testing.T) {
	dir, getenv := credsDir(t, 0o700)
	// Found through $CREDENTIALS_DIRECTORY, and named outright.
	a, err := LoadAuth(SecretSource{Credential: PasswordCredential}, SecretSource{}, getenv)
	if err != nil || !a.HasPassword() {
		t.Fatalf("0440 credential refused: %v", err)
	}
	if err := loadPassword(filepath.Join(dir, PasswordCredential), getenv); err != nil {
		t.Errorf("0440 credential named by flag refused: %v", err)
	}
	// A credentials directory reached through a symlink is still itself.
	link := filepath.Join(t.TempDir(), "creds-link")
	if err := os.Symlink(dir, link); err != nil {
		t.Fatal(err)
	}
	viaLink := func(k string) string {
		if k == "CREDENTIALS_DIRECTORY" {
			return link
		}
		return ""
	}
	if err := loadPassword(filepath.Join(link, PasswordCredential), viaLink); err != nil {
		t.Errorf("credential through a symlinked directory refused: %v", err)
	}
}

func TestCredentialsDirectoryRefusesOutside(t *testing.T) {
	dir, getenv := credsDir(t, 0o700)
	outside := filepath.Join(filepath.Dir(dir), "outside")
	if err := os.Mkdir(outside, 0o700); err != nil {
		t.Fatal(err)
	}
	secret := filepath.Join(outside, "password")
	if err := os.WriteFile(secret, []byte(testPassword), 0o440); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(secret, 0o440); err != nil {
		t.Fatal(err)
	}
	wantRefused := func(name, file string, getenv func(string) string) {
		t.Helper()
		err := loadPassword(file, getenv)
		if err == nil || !strings.Contains(err.Error(), "readable by group or others") {
			t.Errorf("%s: got %v, want a refusal", name, err)
		}
	}
	none := func(string) string { return "" }
	wantRefused("same file, no credentials directory", filepath.Join(dir, PasswordCredential), none)
	wantRefused("file outside the directory", secret, getenv)
	// filepath.Join would clean the ../ away before the check sees it.
	wantRefused("../ out of the directory", dir+string(filepath.Separator)+".."+string(filepath.Separator)+"outside"+string(filepath.Separator)+"password", getenv)
	// The directory's path as a prefix of a sibling's must not count.
	sibling := dir + "-evil"
	if err := os.Mkdir(sibling, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(secret, filepath.Join(sibling, "password")); err != nil {
		t.Fatal(err)
	}
	wantRefused("sibling sharing the prefix", filepath.Join(sibling, "password"), getenv)
	if err := os.Rename(filepath.Join(sibling, "password"), secret); err != nil {
		t.Fatal(err)
	}
	// A symlink inside the directory pointing out of it.
	if err := os.Chmod(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(dir, "escape")
	if err := os.Symlink(secret, link); err != nil {
		t.Fatal(err)
	}
	wantRefused("symlink out of the directory", link, getenv)
}

func TestCredentialsDirectoryRefusedWhenOpen(t *testing.T) {
	for _, mode := range []os.FileMode{0o750, 0o705, 0o755} {
		dir, getenv := credsDir(t, mode)
		err := loadPassword(filepath.Join(dir, PasswordCredential), getenv)
		if err == nil || !strings.Contains(err.Error(), "readable by group or others") {
			t.Errorf("credentials directory %o: got %v, want a refusal", mode, err)
		}
		if _, err := LoadAuth(SecretSource{Credential: PasswordCredential}, SecretSource{}, getenv); err == nil {
			t.Errorf("credentials directory %o: credential accepted", mode)
		}
	}
}

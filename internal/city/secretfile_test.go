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
	for _, mode := range []os.FileMode{0o705, 0o755, 0o701} {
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

// With a POSIX ACL the group bits show the ACL mask, so a directory with
// group bits set is still accepted when others have none.
func TestCredentialsDirectoryIgnoresGroupBits(t *testing.T) {
	dir, getenv := credsDir(t, 0o750)
	if err := loadPassword(filepath.Join(dir, PasswordCredential), getenv); err != nil {
		t.Errorf("0750 credentials directory refused: %v", err)
	}
}

// fakeOwners pretends the process is uid 1000 and that every file is owned
// by root, except those whose base name is in other, owned by that uid.
func fakeOwners(other map[string]int) owners {
	return owners{
		uid: func() int { return 1000 },
		owner: func(fi os.FileInfo) (int, bool) {
			if uid, ok := other[fi.Name()]; ok {
				return uid, true
			}
			return 0, true
		},
	}
}

// rootCreds lays out what systemd 255 leaves for a unit whose user reads
// its credentials through an ACL: a 0550 directory holding 0440 files, all
// owned by root (faked through o).
func rootCreds(t *testing.T, dirMode, fileMode os.FileMode) (dir string, getenv func(string) string) {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("POSIX file modes")
	}
	dir = filepath.Join(t.TempDir(), "orion.service")
	if err := os.Mkdir(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{PasswordCredential, ReporterCredential} {
		p := filepath.Join(dir, name)
		if err := os.WriteFile(p, []byte("x"), 0o600); err != nil {
			t.Fatal(err)
		}
		if err := os.Chmod(p, fileMode); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Chmod(dir, dirMode); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(dir, 0o700) })
	return dir, func(k string) string {
		if k == "CREDENTIALS_DIRECTORY" {
			return dir
		}
		return ""
	}
}

func check(t *testing.T, path string, getenv func(string) string, o owners) error {
	t.Helper()
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = f.Close() }()
	fi, err := f.Stat()
	if err != nil {
		t.Fatal(err)
	}
	return checkSecretMode(path, fi, getenv, o)
}

func TestCredentialsACLLayoutAccepted(t *testing.T) {
	dir, getenv := rootCreds(t, 0o550, 0o440)
	for _, name := range []string{PasswordCredential, ReporterCredential} {
		if err := check(t, filepath.Join(dir, name), getenv, fakeOwners(nil)); err != nil {
			t.Errorf("root-owned 0440 %s in a 0550 directory refused: %v", name, err)
		}
	}
	// Owned by the process's own user is as good as root.
	self := fakeOwners(map[string]int{"orion.service": 1000, PasswordCredential: 1000})
	if err := check(t, filepath.Join(dir, PasswordCredential), getenv, self); err != nil {
		t.Errorf("own 0440 credential in own 0550 directory refused: %v", err)
	}
}

func TestCredentialsACLLayoutRefused(t *testing.T) {
	cases := []struct {
		name              string
		dirMode, fileMode os.FileMode
		other             map[string]int
	}{
		{"directory open to others (r)", 0o554, 0o440, nil},
		{"directory open to others (x)", 0o551, 0o440, nil},
		{"file readable by others", 0o550, 0o444, nil},
		{"directory owned by another user", 0o550, 0o440, map[string]int{"orion.service": 1234}},
		{"file owned by another user", 0o550, 0o440, map[string]int{PasswordCredential: 1234}},
	}
	for _, c := range cases {
		dir, getenv := rootCreds(t, c.dirMode, c.fileMode)
		err := check(t, filepath.Join(dir, PasswordCredential), getenv, fakeOwners(c.other))
		if err == nil || !strings.Contains(err.Error(), "readable by group or others") {
			t.Errorf("%s: got %v, want a refusal", c.name, err)
		}
	}
	// An owner that cannot be told is not trusted.
	dir, getenv := rootCreds(t, 0o550, 0o440)
	unknown := owners{uid: func() int { return 1000 }, owner: func(os.FileInfo) (int, bool) { return 0, false }}
	if err := check(t, filepath.Join(dir, PasswordCredential), getenv, unknown); err == nil {
		t.Error("credential with an unknown owner accepted")
	}
}

func TestCredentialsACLEscapesRefused(t *testing.T) {
	dir, getenv := rootCreds(t, 0o700, 0o440) // writable until the link is planted
	o := fakeOwners(nil)
	parent := filepath.Dir(dir)
	sep := string(filepath.Separator)
	put := func(p string) string {
		t.Helper()
		if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte("x"), 0o600); err != nil {
			t.Fatal(err)
		}
		if err := os.Chmod(p, 0o440); err != nil {
			t.Fatal(err)
		}
		return p
	}
	outside := put(filepath.Join(parent, "outside", "password"))
	sibling := put(filepath.Join(dir+"-evil", "password"))
	link := filepath.Join(dir, "escape")
	if err := os.Symlink(outside, link); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(dir, 0o550); err != nil {
		t.Fatal(err)
	}
	for name, p := range map[string]string{
		"file outside":     outside,
		"../ out":          dir + sep + ".." + sep + "outside" + sep + "password",
		"symlink out":      link,
		"sibling prefix":   sibling,
		"directory itself": dir,
	} {
		if err := check(t, p, getenv, o); err == nil {
			t.Errorf("%s: 0440 accepted", name)
		}
	}
	// Outside the directory a 0600 file is still fine, and nothing looser.
	if err := os.Chmod(outside, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := check(t, outside, getenv, o); err != nil {
		t.Errorf("0600 file outside refused: %v", err)
	}
	if err := os.Chmod(outside, 0o640); err != nil {
		t.Fatal(err)
	}
	if err := check(t, outside, getenv, o); err == nil {
		t.Error("0640 file outside accepted")
	}
}

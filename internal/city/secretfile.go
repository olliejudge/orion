package city

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// CheckSecretMode refuses a secret file at path, whose opened file is fi, if
// group or others can read it, unless it lies inside systemd's credentials
// directory ($CREDENTIALS_DIRECTORY) and that directory is closed to group
// and others. systemd's LoadCredential= files are not 0600 by design (often
// 0440, and they cannot be chmodded) but sit in a per-unit directory that
// only the unit's user can enter. Every other path must be 0600 or tighter.
func CheckSecretMode(path string, fi os.FileInfo, getenv func(string) string) error {
	if fi.Mode().Perm()&0o077 == 0 || inCredentialsDir(path, fi, getenv("CREDENTIALS_DIRECTORY")) {
		return nil
	}
	return fmt.Errorf("%s is readable by group or others; chmod 600 it", path)
}

// inCredentialsDir reports whether path, once cleaned and with symlinks
// resolved, is inside dir (also resolved), dir is closed to group and
// others, and the file at that resolved path is the one already opened (fi),
// so neither ../ nor a symlink, nor a file swapped in after opening, can
// borrow the directory's exemption.
func inCredentialsDir(path string, fi os.FileInfo, dir string) bool {
	if dir == "" {
		return false
	}
	d, err := filepath.EvalSymlinks(filepath.Clean(dir))
	if err != nil {
		return false
	}
	if d, err = filepath.Abs(d); err != nil {
		return false
	}
	dfi, err := os.Stat(d)
	if err != nil || !dfi.IsDir() || dfi.Mode().Perm()&0o077 != 0 {
		return false
	}
	p, err := filepath.EvalSymlinks(filepath.Clean(path))
	if err != nil {
		return false
	}
	if p, err = filepath.Abs(p); err != nil {
		return false
	}
	rel, err := filepath.Rel(d, p)
	if err != nil || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) || filepath.IsAbs(rel) {
		return false
	}
	pfi, err := os.Stat(p)
	return err == nil && os.SameFile(pfi, fi)
}

package city

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// owners says who the process is and who owns a file, so tests can stand in
// for root-owned files they cannot make.
type owners struct {
	uid   func() int                       // the process's own uid; -1 if none
	owner func(fi os.FileInfo) (int, bool) // fi's owner uid; false if unknown
}

var systemOwners = owners{uid: os.Getuid, owner: fileOwner}

// CheckSecretMode refuses a secret file at path, whose opened file is fi, if
// group or others can read it, unless it lies inside systemd's credentials
// directory ($CREDENTIALS_DIRECTORY).
//
// Inside that directory the group bits are not checked: systemd may grant
// the unit's user access through a POSIX ACL (dr-xr-x--- root:root plus
// user:<unit user>:r-x), and with an ACL the group bits of the mode show the
// ACL mask, not the owning group. There the directory and the file must each
// be owned by root or by this process's user and have no bits for others.
// Every other path must be 0600 or tighter.
func CheckSecretMode(path string, fi os.FileInfo, getenv func(string) string) error {
	return checkSecretMode(path, fi, getenv, systemOwners)
}

func checkSecretMode(path string, fi os.FileInfo, getenv func(string) string, o owners) error {
	if fi.Mode().Perm()&0o077 == 0 || inCredentialsDir(path, fi, getenv("CREDENTIALS_DIRECTORY"), o) {
		return nil
	}
	return fmt.Errorf("%s is readable by group or others; chmod 600 it", path)
}

// trusted reports whether fi is owned by root or by this process's user and
// has no permission bits for others.
func (o owners) trusted(fi os.FileInfo) bool {
	if fi.Mode().Perm()&0o007 != 0 {
		return false
	}
	uid, ok := o.owner(fi)
	if !ok {
		return false
	}
	return uid == 0 || (uid >= 0 && uid == o.uid())
}

// inCredentialsDir reports whether path, once cleaned and with symlinks
// resolved, is inside dir (also resolved), dir and the file are trusted, and
// the file at that resolved path is the one already opened (fi), so neither
// ../ nor a symlink, nor a file swapped in after opening, can borrow the
// directory's exemption.
func inCredentialsDir(path string, fi os.FileInfo, dir string, o owners) bool {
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
	if err != nil || !dfi.IsDir() || !o.trusted(dfi) {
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
	return err == nil && os.SameFile(pfi, fi) && fi.Mode().IsRegular() && o.trusted(fi)
}

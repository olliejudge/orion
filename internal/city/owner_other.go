//go:build !unix

package city

import "os"

// fileOwner cannot tell who owns a file here, so the credentials directory
// is never trusted and every secret file must be 0600.
func fileOwner(os.FileInfo) (int, bool) { return 0, false }

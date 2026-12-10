//go:build !darwin && !linux

package watch

import (
	"fmt"
	"runtime"
)

// New reports that file watching is unsupported on this platform.
func New(opts ...Option) (Watcher, error) {
	_ = newOptions(opts).skip
	return nil, fmt.Errorf("watch: %s is not supported (orion runs on macOS and Linux)", runtime.GOOS)
}

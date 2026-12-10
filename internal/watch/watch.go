// Package watch turns the OS file-watching API into a stream of absolute
// paths: FSEvents on darwin, recursive inotify (via fsnotify) on linux. It
// knows nothing about git.
package watch

// Event is one filesystem change. Path is absolute and symlink-resolved.
// Rescan is true when the OS dropped or coalesced events under Path (the
// watched root on linux): the consumer must recompute everything there.
type Event struct {
	Path   string
	Rescan bool
}

// Watcher watches directory trees recursively.
//
// Add's error and every error on Errors is an *fs.PathError naming the
// affected directory where one is known. Errors never blocks the watcher: an
// error that cannot be buffered becomes a Rescan event for its root instead.
type Watcher interface {
	Events() <-chan Event
	Errors() <-chan error
	Add(root string) error // watch a root recursively (idempotent)
	Remove(root string) error
	Close() error // stops all watches and closes Events and Errors
}

// Option configures New.
type Option func(*options)

type options struct {
	skip func(dir string) bool
}

// SkipDirs makes the watcher leave out every directory below a root for
// which skip returns true, and everything under it. It is asked about each
// directory other than a root that a walk finds: when a root is added, and
// when a directory is created. Watchers that do not walk the tree (FSEvents
// on darwin watches it as a whole) ignore it.
func SkipDirs(skip func(dir string) bool) Option {
	return func(o *options) { o.skip = skip }
}

func newOptions(opts []Option) options {
	var o options
	for _, f := range opts {
		f(&o)
	}
	return o
}

// Pruner is implemented by watchers that walk the tree (inotify). Prune
// releases the watches on dir and everything under it, for a directory
// found to be one SkipDirs would have left out after it was walked. A root,
// or a directory not watched, is left alone.
type Pruner interface {
	Prune(dir string)
}

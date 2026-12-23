package store

import (
	"context"
	"log"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/fsnotify/fsnotify"
)

// Watcher monitors project board markdown files via OS file notifications (fsnotify)
// with debouncing, plus a periodic ticker that updates 3-day auto-stalled statuses.
type Watcher struct {
	store           *Store
	debounce        time.Duration
	stalledInterval time.Duration
}

// NewWatcher creates a file & stalled-status watcher for store.
func NewWatcher(s *Store, debounce, stalledInterval time.Duration) *Watcher {
	if debounce <= 0 {
		debounce = 60 * time.Millisecond
	}
	if stalledInterval <= 0 {
		stalledInterval = 60 * time.Second
	}
	return &Watcher{
		store:           s,
		debounce:        debounce,
		stalledInterval: stalledInterval,
	}
}

// Run blocks until ctx is cancelled, watching all board directories and refreshing on changes.
func (w *Watcher) Run(ctx context.Context) error {
	fw, err := fsnotify.NewWatcher()
	if err != nil {
		return err
	}
	defer fw.Close()

	watchDirs := w.collectWatchDirs()
	for _, dir := range watchDirs {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			continue
		}
		if err := fw.Add(dir); err != nil {
			log.Printf("[watcher] warn: failed to watch %s: %v", dir, err)
		}
	}

	var debounceTimer *time.Timer
	var debounceCh <-chan time.Time

	stalledTicker := time.NewTicker(w.stalledInterval)
	defer stalledTicker.Stop()

	indexBase := filepath.Base(w.store.IndexPath())
	indexDir := filepath.Dir(w.store.IndexPath())

	for {
		select {
		case <-ctx.Done():
			if debounceTimer != nil {
				debounceTimer.Stop()
			}
			return nil

		case ev, ok := <-fw.Events:
			if !ok {
				return nil
			}
			if !isRelevantEvent(ev, indexDir, indexBase) {
				continue
			}
			// If a new subdirectory inside boardDir was created, watch it too
			if ev.Has(fsnotify.Create) {
				if info, err := os.Stat(ev.Name); err == nil && info.IsDir() {
					_ = fw.Add(ev.Name)
				}
			}

			if debounceTimer == nil {
				debounceTimer = time.NewTimer(w.debounce)
				debounceCh = debounceTimer.C
			} else {
				if !debounceTimer.Stop() {
					select {
					case <-debounceTimer.C:
					default:
					}
				}
				debounceTimer.Reset(w.debounce)
			}

		case err, ok := <-fw.Errors:
			if !ok {
				return nil
			}
			log.Printf("[watcher] fsnotify error: %v", err)

		case <-debounceCh:
			debounceCh = nil
			if _, err := w.store.ReloadAndNotify(); err != nil {
				log.Printf("[watcher] reload error: %v", err)
			}

		case <-stalledTicker.C:
			w.store.RefreshStalledStatuses()
		}
	}
}

func (w *Watcher) collectWatchDirs() []string {
	snap := w.store.Snapshot()
	seen := make(map[string]bool)
	var dirs []string
	add := func(d string) {
		if d == "" {
			return
		}
		c := filepath.Clean(d)
		if !seen[c] {
			seen[c] = true
			dirs = append(dirs, c)
		}
	}

	add(filepath.Dir(snap.Project.IndexFilePath))
	add(snap.Project.ResolvedBoard)
	add(filepath.Join(snap.Project.ResolvedBoard, "goals"))
	add(filepath.Join(snap.Project.ResolvedBoard, "tasks"))
	add(filepath.Join(snap.Project.ResolvedBoard, "comms"))
	if info, err := os.Stat(filepath.Join(snap.Project.ResolvedBoard, "architectures")); err == nil && info.IsDir() {
		add(filepath.Join(snap.Project.ResolvedBoard, "architectures"))
	}
	return dirs
}

func isRelevantEvent(ev fsnotify.Event, indexDir, indexBase string) bool {
	if ev.Op == fsnotify.Chmod {
		return false
	}
	base := filepath.Base(ev.Name)
	if strings.HasPrefix(base, ".pboard-tmp-") {
		return false
	}
	// Ignore changes in indexDir unless they match indexBase or board dirs
	if filepath.Dir(ev.Name) == indexDir && base != indexBase {
		// Allow directory creation events (e.g. .pboard)
		if ev.Has(fsnotify.Create) {
			if info, err := os.Stat(ev.Name); err == nil && info.IsDir() {
				return true
			}
		}
		return false
	}
	return strings.HasSuffix(base, ".md")
}

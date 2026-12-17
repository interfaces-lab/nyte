package cli

import (
	"context"
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"time"
)

const (
	logLimit       = 16 << 20
	lookAtLogEvery = 5 * time.Minute
)

// stderrIs reports whether the process writes its stderr to file.
func stderrIs(file os.FileInfo) bool {
	stderr, err := os.Stderr.Stat() //nolint:forbidigo // server run's log is the process's own stderr.
	return err == nil && os.SameFile(stderr, file)
}

func keepLog(ctx context.Context, log *slog.Logger, path string, hangups <-chan os.Signal) {
	look := time.NewTicker(lookAtLogEvery)
	defer look.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-hangups:
		case <-look.C:
		}

		info, err := os.Stat(path)
		switch {
		case err == nil && info.Size() > logLimit:
			if err := os.Rename(path, path+".1"); err != nil {
				log.Warn("the log can't be moved aside", "path", path, "error", err)
				continue
			}
		case err == nil && stderrIs(info):
			continue
		}

		file, err := os.OpenFile(filepath.Clean(path), os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
		if err == nil {
			err = errors.Join(dup2(int(file.Fd()), int(os.Stdout.Fd())), dup2(int(file.Fd()), int(os.Stderr.Fd())), file.Close()) //nolint:forbidigo // server run points its own stdout and stderr at the new log.
		}
		if err != nil {
			log.Warn("the log can't be made again", "path", path, "error", err)
		}
	}
}

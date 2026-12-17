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

func writesLog(path string) bool {
	held, err := os.Stat(path)
	if err != nil {
		return false
	}
	return stderrIs(held)
}

func stderrIs(held os.FileInfo) bool {
	written, err := os.Stderr.Stat() //nolint:forbidigo // server run's log is the process's own stderr.
	return err == nil && os.SameFile(written, held)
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

		held, err := os.Stat(path)
		switch {
		case err == nil && held.Size() > logLimit:
			if moveErr := os.Rename(path, path+".1"); moveErr != nil {
				log.Warn("the log can't be moved aside", "path", path, "error", moveErr)
				continue
			}
		case err == nil && stderrIs(held):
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

//go:build !unix

package supervisor

import (
	"context"
	"errors"
)

func Run(context.Context, Command) (Exit, error) {
	return Exit{}, errors.New("running commands isn't supported on this operating system yet")
}

func Watcher([]string) (code int, ok bool) {
	return 0, false
}

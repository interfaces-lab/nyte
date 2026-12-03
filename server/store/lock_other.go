//go:build !unix

package store

import (
	"errors"
	"os"
)

func lock(string) (*os.File, error) {
	return nil, errors.New("the store can't take its lock on this operating system yet")
}

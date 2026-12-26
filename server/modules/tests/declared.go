package tests

import (
	"errors"
	"fmt"
	"maps"
	"regexp"
	"slices"
	"strings"
)

// Declared is what a folder declares for its tests.
type Declared struct {
	// Runners are rows tried before the built-in ones, in their order.
	Runners []Runner
	// Untested are the folders of packages that have no tests, relative to
	// the folder, with slashes. No runner is started in one.
	Untested []string
	// Unused is why none of it is used, as a clause: the folder is not
	// trusted, or its file can't be read. It is empty when it is used.
	Unused string
	// Trusts says whether a folder below is trusted too. A declared runner
	// isn't run in one that isn't, nor with its programs.
	Trusts func(dir string) bool
}

// Valid says what is wrong with a row a folder declares, as a clause. A
// built-in row is valid as it is written.
func (r *Runner) Valid() error {
	known := func(what, name string, among []string) error {
		if slices.Contains(among, name) {
			return nil
		}
		slices.Sort(among)
		return fmt.Errorf("%s is %q; it is one of %s", what, name, strings.Join(among, ", "))
	}
	switch {
	case r.Name == "":
		return errors.New("name is empty")
	case r.Marker == "":
		return errors.New("marker is empty")
	case r.Command == "":
		return errors.New("command is empty")
	}
	if _, err := regexp.Compile(`^(?:` + r.Matches + `)$`); err != nil {
		return fmt.Errorf("matches is not a regular expression: %w", err)
	}
	if r.Reader != "" {
		if err := known("reader", r.Reader, slices.Collect(maps.Keys(readers))); err != nil {
			return err
		}
	}
	if r.Finds != nil {
		if err := r.Finds.valid(); err != nil {
			return err
		}
	}
	if r.Cover != nil {
		if err := known("cover.reader", r.Cover.Reader, slices.Collect(maps.Keys(covers))); err != nil {
			return err
		}
	}
	if r.Profile != nil {
		if len(r.Profile.Kinds) == 0 {
			return errors.New("profile.kinds is empty")
		}
		return known("profile.reader", r.Profile.Reader, slices.Collect(maps.Keys(profilers)))
	}
	return nil
}

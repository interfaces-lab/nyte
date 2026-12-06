package terminals

import (
	"path/filepath"
	"slices"
	"strings"
	"uuid"
)

// resumable returns the command line that continues the agent session argv
// runs, or nil when argv runs no agent the server knows or doesn't name its
// session. A session that is only found by guessing, such as the latest one
// in a folder, is never named.
func resumable(argv []string) []string {
	if len(argv) > 1 && slices.Contains([]string{"node", "bun", "deno"}, program(argv[0])) {
		argv = argv[1:]
	}

	if len(argv) == 0 {
		return nil
	}

	args := argv[1:]
	if end := slices.Index(args, "--"); end >= 0 {
		args = args[:end]
	}

	switch program(argv[0]) {
	case "claude":
		if slices.Contains(args, "-p") || slices.Contains(args, "--print") {
			return nil
		}

		session := flagValue(args, "--resume", "-r", "--session-id")
		if _, err := uuid.Parse(session); err == nil {
			return []string{"claude", "--resume", session}
		}
	case "codex":
		if session := codexSession(args); session != "" {
			return []string{"codex", "resume", session}
		}
	case "opencode":
		if len(args) > 0 && args[0] == "run" {
			return nil
		}

		if session := flagValue(args, "--session", "-s"); session != "" {
			return []string{"opencode", "--session", session}
		}
	}

	return nil
}

// codexSession finds the session codex resume names: the word right after
// resume, or else the one UUID among its arguments that isn't an option's
// value. Options differ between versions and some take several values, so
// any other shape names no session.
func codexSession(args []string) string {
	if len(args) < 2 || args[0] != "resume" {
		return ""
	}

	rest := args[1:]
	if !strings.HasPrefix(rest[0], "-") {
		return rest[0]
	}

	var found []string

	for i, arg := range rest {
		if strings.HasPrefix(rest[max(i-1, 0)], "-") {
			continue
		}

		if _, err := uuid.Parse(arg); err == nil {
			found = append(found, arg)
		}
	}

	if len(found) != 1 {
		return ""
	}

	return found[0]
}

// program is the name a path runs as, without its folder or extension:
// codex for .../bin/codex.js.
func program(path string) string {
	name := filepath.Base(path)

	return strings.TrimSuffix(name, filepath.Ext(name))
}

// flagValue finds the value of the first of flags in args, given as the
// next argument or after =, and returns "" when none has one.
func flagValue(args []string, flags ...string) string {
	for i, arg := range args {
		for _, flag := range flags {
			if value, ok := strings.CutPrefix(arg, flag+"="); ok {
				return value
			}

			if arg == flag && i+1 < len(args) && !strings.HasPrefix(args[i+1], "-") {
				return args[i+1]
			}
		}
	}

	return ""
}

// commandLine is argv as a line a shell runs as it is.
func commandLine(argv []string) string {
	quoted := make([]string, len(argv))

	for i, arg := range argv {
		quoted[i] = "'" + strings.ReplaceAll(arg, "'", `'\''`) + "'"
	}

	return strings.Join(quoted, " ")
}

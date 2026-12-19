package terminals

import (
	"path/filepath"
	"slices"
	"strings"
	"uuid"
)

// resumable returns the command that resumes the agent session argv names,
// for claude, codex or opencode, run directly or by node, bun or deno. It
// returns nil when argv names no session, or runs an agent in a mode that
// can't be resumed, such as claude -p.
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

// codexSession returns the session codex resume args name: the first
// argument after resume when it isn't a flag, or else the one UUID among the
// arguments that isn't a flag's value. It returns "" when there is none, or
// more than one.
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

// program returns the name of the program at path, without its extension.
func program(path string) string {
	name := filepath.Base(path)

	return strings.TrimSuffix(name, filepath.Ext(name))
}

// flagValue returns the value of the first flag in args that is one of
// flags, given as flag=value or as flag value, or "" when there is none.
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

// commandLine quotes each argument of argv for sh, and joins them with
// spaces.
func commandLine(argv []string) string {
	quoted := make([]string, len(argv))

	for i, arg := range argv {
		quoted[i] = "'" + strings.ReplaceAll(arg, "'", `'\''`) + "'"
	}

	return strings.Join(quoted, " ")
}

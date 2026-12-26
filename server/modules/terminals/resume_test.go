//go:build darwin || linux

package terminals

import (
	"slices"
	"testing"
	"uuid"
)

func TestOnlyASessionNamedInAnAgentsArgumentsIsResumed(t *testing.T) {
	t.Parallel()

	session := uuid.NewV7().String()
	claude := []string{"claude", "--resume", session}

	for _, c := range []struct{ argv, want []string }{
		{[]string{"claude", "--session-id", session}, claude},
		{[]string{"claude", "-r", session}, claude},
		{[]string{"claude", "--resume=" + session}, claude},
		{[]string{"claude", "-r", "fix the build"}, nil},
		{[]string{"claude"}, nil},
		{[]string{"codex", "resume", "thread-1"}, []string{"codex", "resume", "thread-1"}},
		{[]string{"codex", "resume", "--last"}, nil},
		{[]string{"opencode", "-s", "ses_1"}, []string{"opencode", "--session", "ses_1"}},
		{[]string{"opencode"}, nil},
		{[]string{"claude", "--", "--session-id=" + session}, nil},
		{[]string{"claude", "--", "-r", session}, nil},
		{[]string{"claude", "-p", "--resume", session, "hello"}, nil},
		{[]string{"codex", "resume", "--model", "example", session}, []string{"codex", "resume", session}},
		{[]string{"codex", "resume", "-i", "a.png", "b.png", "thread-2"}, nil},
		{[]string{"codex", "exec", "resume", session}, nil},
		{[]string{"opencode", "run", "--session", "ses_1", "hello"}, nil},
	} {
		if got := resumable(c.argv); !slices.Equal(got, c.want) {
			t.Errorf("resumable(%q) = %q, want %q", c.argv, got, c.want)
		}
	}
}

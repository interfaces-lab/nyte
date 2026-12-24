package cli_test

import (
	"context"
	"encoding/json/v2"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/interfaces-lab/nyte/server/api"
)

// theirs stands for the nyte of a server's own build: it prints whether the
// command was handed over, its arguments and its input, and exits 7.
const theirs = "#!/bin/sh\nprintf 'theirs %s' \"$NYTE_HANDED_OVER\"\nprintf ' [%s]' \"$@\"\ncat\nexit 7\n"

// onAnotherBuild serves server.version alone, as a server whose build is none
// of this nyte's.
func onAnotherBuild(t *testing.T) string {
	t.Helper()

	type version struct {
		api.Object

		Build string `json:"build"`
	}
	return serveOnly(t, func(*standIn) api.Method {
		return api.Define("server.version", "Report the build.", func(context.Context, api.Owner, api.None) (version, error) {
			return version{Build: "another"}, nil
		})
	}).home
}

// linkNyte puts script where a server at home keeps the link to its own
// executable, in the link's place when there is one.
func linkNyte(t *testing.T, home, script string) {
	t.Helper()

	bin := filepath.Join(home, "server", "bin")
	if err := os.MkdirAll(bin, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(bin, "script"), []byte(script), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(filepath.Join(bin, "script"), filepath.Join(bin, "nyte")); err != nil {
		t.Fatal(err)
	}
}

// given runs nyte with home as NYTE_HOME, unless it is empty, and typed on
// its input.
func given(t *testing.T, home, typed string, args ...string) (stdout, stderr string, code int) {
	t.Helper()

	cmd := exec.CommandContext(context.WithoutCancel(t.Context()), nyte, args...)
	if home != "" {
		cmd.Env = append(os.Environ(), "NYTE_HOME="+home)
	}
	var out, told strings.Builder
	cmd.Stdin, cmd.Stdout, cmd.Stderr = strings.NewReader(typed), &out, &told
	err := cmd.Run()
	if exited, ok := errors.AsType[*exec.ExitError](err); ok {
		return out.String(), told.String(), exited.ExitCode()
	}
	if err != nil {
		t.Fatal(err)
	}
	return out.String(), told.String(), 0
}

func TestACommandForAServerOnAnotherBuildIsRunByThatServersNyte(t *testing.T) {
	t.Parallel()

	home := onAnotherBuild(t)
	linkNyte(t, home, theirs)

	for _, c := range []struct {
		home string
		args []string
	}{
		{"", []string{"api", "list", "--home", home}},
		{"", []string{"--home", home, "code", "calls", "Total"}},
		{"", []string{"a-command-this-build-lacks", "--home=" + home}},
		{"/another/home", []string{"api", "call", "chats.send", "-", "--home", home}},
		{home, []string{"code", "refs", "Total", "--json"}},
		{home, []string{"help", "code"}},
		{home, []string{"--help"}},
	} {
		want := "theirs 1 [" + strings.Join(c.args, "] [") + "]typed"
		if stdout, stderr, code := given(t, c.home, "typed", c.args...); stdout != want || stderr != "" || code != 7 {
			t.Errorf("nyte %v with NYTE_HOME=%q = exit %d, stdout=%q stderr=%q; want the server's nyte to run it and print %q", c.args, c.home, code, stdout, stderr, want)
		}
	}
}

func TestTheServerCommandsTheVersionAndTheChatAppStayWithTheNyteThatWasRun(t *testing.T) {
	t.Parallel()

	home := onAnotherBuild(t)
	linkNyte(t, home, theirs)

	if stdout, _, code := given(t, home, "", "version"); stdout != "dev\n" || code != 0 {
		t.Errorf("nyte version = exit %d, %q; want this nyte's own, dev", code, stdout)
	}

	stdout, _, code := given(t, home, "", "server", "status", "--json")
	var status struct {
		State     string `json:"state"`
		Build     string `json:"build"`
		ThisBuild string `json:"this_build"`
	}
	if err := json.Unmarshal([]byte(stdout), &status); err != nil || code != 0 || status.State != "running" || status.Build != "another" || status.ThisBuild == "" || status.ThisBuild == "another" {
		t.Errorf("nyte server status --json = exit %d, %q (%v); want the server's build beside this nyte's own", code, stdout, err)
	}

	if stdout, stderr, code := given(t, home, "", "server", "start", "--engine=false"); code != 0 || stdout != "" || !strings.Contains(stderr, "on a different build than this nyte") {
		t.Errorf("nyte server start = exit %d, stdout=%q stderr=%q; want this nyte to say the server is on another build", code, stdout, stderr)
	}

	empty := t.TempDir()
	for _, args := range [][]string{
		{"server", "run", "--help"},
		{"--home", home, "server", "stop", "--help"},
		{"server", "restart", "--help"},
		{"server", "schema"},
		{},
		{"-p", "hello"},
		{"--home", home, "--resume"},
	} {
		cmd := exec.CommandContext(t.Context(), nyte, args...)
		cmd.Env = append(os.Environ(), "NYTE_HOME="+home, "PATH="+empty)
		if printed, _ := cmd.Output(); strings.HasPrefix(string(printed), "theirs") {
			t.Errorf("nyte %v was handed to the server's nyte, which printed %q; want it run by the nyte it was given to", args, printed)
		}
	}
}

func TestACommandIsHandedOverOnce(t *testing.T) {
	t.Parallel()

	home := onAnotherBuild(t)
	ran := filepath.Join(t.TempDir(), "ran")
	linkNyte(t, home, "#!/bin/sh\necho \"$*\" >> '"+ran+"'\nexec '"+nyte+"' \"$@\"\n")

	_, stderr, code := given(t, home, "", "a-command-no-build-has")
	if code != 2 || !strings.Contains(stderr, `nyte has no command "a-command-no-build-has"`) {
		t.Errorf("nyte a-command-no-build-has = exit %d, %q; want the nyte it was handed to to run it and refuse it", code, stderr)
	}
	if logged, err := os.ReadFile(ran); err != nil || string(logged) != "a-command-no-build-has\n" {
		t.Errorf("the link ran %q (%v), want the command once", logged, err)
	}
}

func TestACommandStaysWhereNoServerOnAnotherBuildCanTakeIt(t *testing.T) {
	t.Parallel()

	stopped := shortHome(t, "nh-")
	linkNyte(t, stopped, theirs)
	if stdout, stderr, code := given(t, stopped, "", "api", "list"); code != 2 || stdout != "" || !strings.Contains(stderr, "it isn't running") || !strings.Contains(stderr, "nyte server start") {
		t.Errorf("nyte api list with a link no server keeps = exit %d, stdout=%q stderr=%q; want this nyte to say no server runs", code, stdout, stderr)
	}

	gone := onAnotherBuild(t)
	if err := os.MkdirAll(filepath.Join(gone, "server", "bin"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(gone, "deleted"), filepath.Join(gone, "server", "bin", "nyte")); err != nil {
		t.Fatal(err)
	}
	unusable := onAnotherBuild(t)
	linkNyte(t, unusable, "")
	for name, home := range map[string]string{"a link to an executable that is gone": gone, "a link that can't be run": unusable, "no link": onAnotherBuild(t)} {
		if _, stderr, code := given(t, home, "", "a-command-no-build-has"); code != 2 || !strings.Contains(stderr, `nyte has no command "a-command-no-build-has"`) {
			t.Errorf("with %s, nyte a-command-no-build-has = exit %d, %q; want this nyte to run it and refuse it", name, code, stderr)
		}
	}

	same := serve(t)
	linkNyte(t, same, theirs)
	if stdout, stderr, code := given(t, same, "", "api", "list"); code != 0 || !strings.Contains(stdout, "server.version") || stderr != "" {
		t.Errorf("nyte api list for a server on this build = exit %d, stdout=%q stderr=%q; want this nyte to list the methods", code, stdout, stderr)
	}
}

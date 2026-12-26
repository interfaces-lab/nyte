package cli_test

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
)

type askedParams struct {
	api.Object
	Folder string `json:"folder"`
	Symbol string `json:"symbol,omitzero"`
	ID     string `json:"id,omitzero"`
}

// waits is a method that says it was asked and answers only once it is
// canceled.
func waits(name string, asked chan<- struct{}) func(*standIn) api.Method {
	return func(*standIn) api.Method {
		return api.Define(name, "Wait.", func(ctx context.Context, _ api.Owner, _ askedParams) (api.None, error) {
			asked <- struct{}{}
			<-ctx.Done()
			return api.None{}, ctx.Err()
		})
	}
}

func TestAnInterruptEndsACommandWhateverItStillHasToAsk(t *testing.T) {
	t.Parallel()

	symbols := strings.Fields("a b c d e f g h i j k l")
	shared := func(*standIn) api.Method {
		return api.Define("code.references", "Refuse.", func(context.Context, api.Owner, askedParams) (api.None, error) {
			return api.None{}, &api.Error{Code: api.CodeBadRequest, Message: "host names 2 symbols; address one:\na.ts:1:5 function host\nb.ts:1:5 function host"}
		})
	}

	for name, tc := range map[string]struct {
		args    []string
		waiting string
		others  []func(*standIn) api.Method
		asked   int
	}{
		"more symbols than are asked about at once": {append([]string{"code", "refs"}, symbols...), "code.references", nil, 8},
		"the symbols of a shared name":              {[]string{"code", "refs", "host"}, "code.show", []func(*standIn) api.Method{shared}, 1},
		"a saved profile":                           {[]string{"profile", "top", "3f9a2c1e"}, "profile.top", nil, 1},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			asked := make(chan struct{}, len(symbols))
			s := serveOnly(t, append(tc.others, waits(tc.waiting, asked))...)

			within, cancel := context.WithTimeout(t.Context(), 30*time.Second)
			defer cancel()
			cmd := exec.CommandContext(within, nyte, append(tc.args, "--home", s.home)...)
			cmd.Dir = t.TempDir()
			var stdout, stderr strings.Builder
			cmd.Stdout, cmd.Stderr = &stdout, &stderr
			if err := cmd.Start(); err != nil {
				t.Fatal(err)
			}
			for range tc.asked {
				select {
				case <-asked:
				case <-time.After(10 * time.Second):
					t.Fatalf("nyte %v never asked %s %d times", tc.args, tc.waiting, tc.asked)
				}
			}
			if err := cmd.Process.Signal(os.Interrupt); err != nil {
				t.Fatal(err)
			}
			err := cmd.Wait()
			exited, ok := errors.AsType[*exec.ExitError](err)
			if !ok || exited.ExitCode() != 130 || stdout.String() != "" || stderr.String() != "  Stopped waiting.\n" {
				t.Errorf("nyte %v, interrupted = %v, stdout %q, stderr %q; want exit 130 and Stopped waiting.", tc.args, err, stdout.String(), stderr.String())
			}
			if len(asked) != 0 {
				t.Errorf("nyte %v asked %d more questions after it was interrupted", tc.args, len(asked))
			}
		})
	}
}

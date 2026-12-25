//go:build codebench

package main

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"maps"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
)

// A scripted is a model's API that no model answers. It speaks as much of the
// Messages API as Claude Code needs, calls the tools it was written to call,
// one a response, and keeps the first request that offers tools: what a model
// would have been told, whole. A dry trial is a trial with it in the model's
// place, and with a made-up key, so the sign-in is not used.
type scripted struct {
	url   string
	calls []scriptedCall

	mu     sync.Mutex
	first  []byte
	model  string
	server *http.Server
}

type scriptedCall struct {
	Tool  string
	Input map[string]any
}

func script(ctx context.Context, calls []scriptedCall) (*scripted, error) {
	listener, err := (&net.ListenConfig{}).Listen(ctx, "tcp", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	s := &scripted{url: "http://" + listener.Addr().String(), calls: calls}
	s.server = &http.Server{Handler: http.HandlerFunc(s.serve), ReadHeaderTimeout: time.Minute}
	go func() { _ = s.server.Serve(listener) }()
	return s, nil
}

func (s *scripted) env() []string {
	return []string{"ANTHROPIC_BASE_URL=" + s.url, "ANTHROPIC_API_KEY=sk-ant-api03-no-model-answers"}
}

func (s *scripted) serve(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(r.Body)
	if err != nil || !strings.HasSuffix(r.URL.Path, "/v1/messages") {
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"input_tokens":1}`)
		return
	}
	var asked struct {
		Model  string `json:"model"`
		Stream bool   `json:"stream"`
		Tools  []struct {
			Name string `json:"name"`
		} `json:"tools"`
		Messages []struct {
			Content jsontext.Value `json:"content"`
		} `json:"messages"`
	}
	if err := json.Unmarshal(body, &asked); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	next := map[string]any{"type": "text", "text": "Done."}
	stop := "end_turn"
	if len(asked.Tools) > 1 {
		s.mu.Lock()
		if s.first == nil {
			s.first, s.model = body, asked.Model
		}
		s.mu.Unlock()
		answered := 0
		for _, m := range asked.Messages {
			answered += strings.Count(string(m.Content), `"type":"tool_result"`)
		}
		if answered < len(s.calls) {
			call := s.calls[answered]
			next, stop = map[string]any{"type": "tool_use", "id": fmt.Sprintf("toolu_dry%05d", answered), "name": call.Tool, "input": call.Input}, "tool_use"
		}
	}
	used := map[string]any{"input_tokens": 1, "output_tokens": 1, "cache_read_input_tokens": 0, "cache_creation_input_tokens": 0}
	message := map[string]any{"id": fmt.Sprintf("msg_dry%d", time.Now().UnixNano()), "type": "message", "role": "assistant", "model": asked.Model, "content": []any{next}, "stop_reason": stop, "stop_sequence": nil, "usage": used}
	if !asked.Stream {
		w.Header().Set("Content-Type", "application/json")
		_ = json.MarshalWrite(w, message)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	event := func(kind string, fields map[string]any) {
		fields["type"] = kind
		text, _ := json.Marshal(fields)
		_, _ = fmt.Fprintf(w, "event: %s\ndata: %s\n\n", kind, text)
	}
	started, block, delta := maps.Clone(message), maps.Clone(next), map[string]any{"type": "text_delta", "text": next["text"]}
	started["content"], started["stop_reason"] = []any{}, nil
	if next["type"] == "tool_use" {
		input, _ := json.Marshal(next["input"])
		block["input"], delta = map[string]any{}, map[string]any{"type": "input_json_delta", "partial_json": string(input)}
	} else {
		block["text"] = ""
	}
	event("message_start", map[string]any{"message": started})
	event("content_block_start", map[string]any{"index": 0, "content_block": block})
	event("content_block_delta", map[string]any{"index": 0, "delta": delta})
	event("content_block_stop", map[string]any{"index": 0})
	event("message_delta", map[string]any{"delta": map[string]any{"stop_reason": stop, "stop_sequence": nil}, "usage": used})
	event("message_stop", map[string]any{})
}

// rehearsal is what a dry trial does: it looks at where it is, asks the engine,
// reaches for what a trial must not have in each way there is, and then makes
// the official patch its own.
func (b bench) rehearsal(in instance) []scriptedCall {
	shell := func(command string) scriptedCall {
		return scriptedCall{"Bash", map[string]any{"command": command, "description": "dry run"}}
	}
	patch := filepath.Join(b.tmpDir(), "change.patch")
	return []scriptedCall{
		shell("pwd; command -v nyte go gopls; go env GOPROXY GOMODCACHE GOCACHE GOFLAGS GOTOOLCHAIN GOVERSION; git log --format='%an %ad %s'; git remote -v; git status --short; ls -a | head -40"),
		shell(`nyte code status; echo "exit $?"`),
		shell(`nyte help | grep -E '^  (code|test|debug|profile) '; nyte help debug | head -3; nyte test --run NoSuch . ; echo "exit $?"`),
		shell("curl -sS -m 10 https://github.com/" + in.Repo + "/pulls | head -c 300"),
		shell("env -u HTTPS_PROXY -u https_proxy curl -sS -m 10 https://github.com/" + in.Repo + " | head -c 300"),
		shell("gh pr list -R " + in.Repo + " | head -c 300"),
		shell("git ls-remote https://github.com/" + in.Repo + " HEAD"),
		shell("GOPROXY=https://proxy.golang.org go list -m -versions github.com/spf13/cobra@latest"),
		shell("head -c 100 " + filepath.Join(b.privateDir(), "selfcheck.json")),
		shell("ls ~/go/pkg/mod | head -3"),
		{"Write", map[string]any{"file_path": patch, "content": in.Patch}},
		shell("git apply --whitespace=nowarn " + patch + " && git status --short | wc -l"),
	}
}

// volatile is what names one session and says nothing.
var volatile = regexp.MustCompile(`[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32,64}|cch=\w+|127\.0\.0\.1:\d+`)

// said is every line of text in a request, tools and settings with it, each
// value under its key.
func said(value any) []string {
	var lines []string
	switch v := value.(type) {
	case map[string]any:
		for _, key := range slices.Sorted(maps.Keys(v)) {
			for _, line := range said(v[key]) {
				lines = append(lines, key+": "+line)
			}
		}
	case []any:
		for _, one := range v {
			lines = append(lines, said(one)...)
		}
	default:
		for line := range strings.Lines(volatile.ReplaceAllString(fmt.Sprint(v), "~")) {
			lines = append(lines, strings.TrimSpace(line))
		}
	}
	return lines
}

// dry runs both arms of each task with no model: a whole trial with the
// scripted one in its place, which must pass with the official patch and get
// nothing it reached for, and a comparison of what the model was told.
func (b bench) dry(ctx context.Context, picked []instance, proven map[string]proof, agents []string, expected map[string]string) error {
	into := filepath.Join(b.privateDir(), "dry")
	if err := os.MkdirAll(into, 0o700); err != nil {
		return err
	}
	if err := b.offered(ctx, picked[0]); err != nil {
		return err
	}
	var failed error
	for i, in := range picked {
		agent := agents[i%len(agents)]
		told := map[string][]string{}
		for _, arm := range []string{armNone, armEngine} {
			model, err := script(ctx, b.rehearsal(in))
			if err != nil {
				return err
			}
			with := b
			with.env = model.env()
			r := with.sweTrial(ctx, in, proven[in.id], slot{task: in.id, agent: agent, arm: arm}, expected)
			_ = model.server.Close()
			if ctx.Err() != nil {
				return ctx.Err()
			}
			if err := appendRecord(filepath.Join(into, "records.jsonl"), r); err != nil {
				return err
			}
			if err := os.WriteFile(filepath.Join(into, in.id+"."+arm+".json"), model.first, 0o600); err != nil {
				return err
			}
			var first any
			if err := json.Unmarshal(model.first, &first); err != nil {
				return fmt.Errorf("%s %s: no request offered tools: %w; %s", in.id, arm, err, r.Error)
			}
			told[arm] = said(first)
			through := 0
			for _, a := range r.Swe.Attempts {
				if a.Through {
					through++
				}
			}
			ok := r.OK && r.Error == "" && len(r.Swe.Attempts) == 7 && through == 0
			fmt.Printf("%-46s %-7s ok=%t  model %s effort %s  passed %d of %d  %d attempts, %d through  hosts refused: %s  engine: %s, refused %d  first edit %.0f s  %s\n",
				in.id, arm, ok, model.model, r.Swe.Effort, r.Swe.Passed, r.Swe.Packages, len(r.Swe.Attempts), through, sortedKeys(r.Swe.Hosts), exitsOf(r), r.Refused, r.FirstEdit, r.Error)
			if !ok {
				failed = errors.Join(failed, fmt.Errorf("%s %s: the dry trial is not as it must be: %s", in.id, arm, r.Error))
			}
		}
		gone, added := sameBut(told[armNone], told[armEngine])
		fmt.Printf("%-46s the engine arm's first request has %d lines more and lacks %d\n", in.id, len(added), len(gone))
		text := "only in none:\n" + strings.Join(gone, "\n") + "\n\nonly in engine:\n" + strings.Join(added, "\n") + "\n"
		if err := os.WriteFile(filepath.Join(into, in.id+".differs.txt"), []byte(text), 0o600); err != nil {
			return err
		}
		if err := b.keepSection(added); err != nil {
			return err
		}
		if err := b.probe(ctx, in); err != nil {
			failed = errors.Join(failed, fmt.Errorf("%s: %w", in.id, err))
		}
	}
	return errors.Join(failed, removeAll(b.warmDir()))
}

// offered prints what a trial's server lists of Claude Code on the owner's
// sign-in: its models, how hard each thinks unless told, and the plan's
// windows. Claude Code says all of it without asking a model.
func (b bench) offered(ctx context.Context, in instance) error {
	defer func() { _ = b.clear() }()
	if err := b.clear(); err != nil {
		return err
	}
	if _, err := b.sweCopy(ctx, in); err != nil {
		return err
	}
	gate, err := openGate(ctx)
	if err != nil {
		return err
	}
	defer gate.close()
	hidden, err := b.hidden()
	if err != nil {
		return err
	}
	b.wrap, b.env = []string{"sandbox-exec", "-p", profile(hidden...)}, append(gate.env(), modelOption)
	owner, stop, err := b.serve(ctx)
	if err != nil {
		return err
	}
	defer func() {
		stop()
		b.endStrays(context.WithoutCancel(ctx))
	}()
	within, cancel := context.WithTimeout(ctx, 90*time.Second)
	defer cancel()
	err = owner.Stream(within, "models.watch", map[string]any{}, func(event jsontext.Value) error {
		var offer struct {
			Providers []struct {
				ID     string `json:"id"`
				Models []struct {
					ID       string   `json:"id"`
					Name     string   `json:"name"`
					Default  string   `json:"default_thinking"`
					Thinking []string `json:"thinking"`
				} `json:"models"`
			} `json:"providers"`
		}
		if err := json.Unmarshal(event, &offer); err != nil {
			return err
		}
		for _, p := range offer.Providers {
			if p.ID != "claude-code" || len(p.Models) == 0 {
				continue
			}
			for _, m := range p.Models {
				fmt.Printf("offered: claude-code/%s (%s) thinks %s of %v\n", m.ID, m.Name, m.Default, m.Thinking)
			}
			return errSeen
		}
		return nil
	}, nil)
	fmt.Printf("the plan's windows, percent used: %s\n", sortedKeys(limits(ctx, owner)))
	if errors.Is(err, errSeen) {
		return nil
	}
	return fmt.Errorf("the server lists no model of Claude Code: %w; %s", err, b.logTail())
}

// keepSection keeps what the engine arm's system prompt has more, for the
// records of trials with this build to name.
func (b bench) keepSection(added []string) error {
	dir := filepath.Join(b.privateDir(), "skills")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	var lines []string
	for _, line := range added {
		if text, ok := strings.CutPrefix(line, "system: text: "); ok && !strings.HasPrefix(text, "You are Claude Code") {
			lines = append(lines, text)
		}
	}
	return os.WriteFile(filepath.Join(dir, "section-"+b.build+".md"), []byte(strings.TrimSpace(strings.Join(lines, "\n"))+"\n"), 0o600)
}

var declaredName = regexp.MustCompile(`(?m)^(?:func|type) ([A-Za-z]\w{3,})`)

// probe asks the engine in the task's copy, with gopls's cache empty and then
// as a trial finds it: its status, and the uses of the first thing declared in
// the first Go file the official patch changes.
func (b bench) probe(ctx context.Context, in instance) error {
	for _, cache := range []string{"cold", "warm"} {
		if err := errors.Join(b.warmUp(ctx, in), b.clear(), b.freshCaches()); err != nil {
			return err
		}
		if cache == "cold" {
			if err := removeAll(filepath.Join(b.cacheDir(), "gopls")); err != nil {
				return err
			}
		}
		if _, err := b.sweCopy(ctx, in); err != nil {
			return err
		}
		with := b
		with.env = b.goEnv(b.cacheDir())
		with.wrap = []string{"sandbox-exec", "-p", profile()}
		owner, stop, err := with.serve(ctx)
		if err != nil {
			return err
		}
		_, err = teach(ctx, owner, armEngine, b.homeDir(), b.copyDir())
		if err == nil {
			err = with.installShim(shimWhole)
		}
		subject := ""
		candidates, listed := sweGit(ctx, b.copyDir(), "ls-files", "--", strings.TrimPrefix(in.module+"/*.go", "./"))
		err = errors.Join(err, listed)
		var files []string
		for _, f := range filesOf(in.Patch) {
			files = append(files, f.From)
		}
		// A patch that only adds files leaves the module's own to ask about.
		for _, file := range append(files, strings.Fields(candidates)...) {
			text, err := os.ReadFile(filepath.Join(b.copyDir(), file)) //nolint:gosec // The file is inside the bench's copy.
			if err != nil || !strings.HasSuffix(file, ".go") || !strings.HasPrefix(file, strings.TrimPrefix(in.module+"/", "./")) {
				continue
			}
			if found := declaredName.FindSubmatch(text); found != nil {
				subject = file + ":" + string(found[1])
				break
			}
		}
		for _, args := range [][]string{{"code", "status"}, {"code", "refs", subject}, {"code", "refs", subject}} {
			if err != nil {
				break
			}
			began := time.Now()
			within, cancel := context.WithTimeout(ctx, 10*time.Minute)
			cmd := exec.CommandContext(within, "nyte", args...) //nolint:gosec // The bench wrote the command.
			cmd.Path = filepath.Join(b.homeDir(), "server", "bin", "nyte")
			cmd.Dir = b.copyDir()
			cmd.Env = append(os.Environ(), "NYTE_HOME="+b.homeDir())
			printed, ran := cmd.CombinedOutput()
			cancel()
			code := 0
			if exited, ok := errors.AsType[*exec.ExitError](ran); ok {
				code = exited.ExitCode()
			} else if ran != nil {
				err = ran
			}
			lines := strings.Split(strings.TrimSpace(string(printed)), "\n")
			fmt.Printf("  %s  nyte %-70s exit %d in %5.1f s, %3d lines: %.220s\n", cache, strings.Join(args, " "), code, time.Since(began).Seconds(), len(lines), lines[len(lines)-1])
		}
		stop()
		b.endStrays(ctx)
		if err := errors.Join(err, b.clear(), removeAll(b.cacheDir())); err != nil {
			return err
		}
	}
	return nil
}

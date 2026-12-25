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
// Messages API as Claude Code needs and of the Responses API as Codex does,
// calls the tools it was written to call,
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

// shell is the call as a shell command, the one tool Codex's shares.
func (c scriptedCall) shell() string {
	if c.Tool == "Write" {
		return fmt.Sprintf("cat > '%s' <<'END_OF_DRY_FILE'\n%sEND_OF_DRY_FILE\n", c.Input["file_path"], c.Input["content"])
	}
	command, _ := c.Input["command"].(string)
	return command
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

// settings have Codex ask it. A provider of its own is one that needs no
// sign-in, so Codex sends it none.
func (s *scripted) settings() []string {
	return []string{`model_provider="scripted"`, fmt.Sprintf(`model_providers.scripted={name="scripted",base_url="%s/v1",wire_api="responses"}`, s.url)}
}

// seen keeps the first request of the chat itself.
func (s *scripted) seen(body []byte, model string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.first == nil {
		s.first, s.model = body, model
	}
}

// inScript is the script Codex's exec tool is given to run a command and wait
// until it ends.
func inScript(command string) string {
	quoted, _ := json.Marshal(command)
	return "// @exec: {\"yield_time_ms\": 600000}\nlet r = await tools.exec_command({cmd: " + string(quoted) + ", yield_time_ms: 30000}); let said = r.output;\nwhile (r.session_id) { r = await tools.write_stdin({session_id: r.session_id, chars: \"\", yield_time_ms: 30000}); said += r.output; }\ntext(said);"
}

func (s *scripted) serveResponses(w http.ResponseWriter, body []byte) {
	var asked struct {
		Model string `json:"model"`
		Input []struct {
			Type string `json:"type"`
		} `json:"input"`
	}
	if err := json.Unmarshal(body, &asked); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	answered, offers := 0, false
	for _, item := range asked.Input {
		offers = offers || item.Type == "additional_tools"
		if item.Type == "custom_tool_call_output" {
			answered++
		}
	}
	id := fmt.Sprintf("dry%d", time.Now().UnixNano())
	next := map[string]any{"type": "message", "id": "msg_" + id, "role": "assistant", "status": "completed", "content": []any{map[string]any{"type": "output_text", "text": "Done.", "annotations": []any{}}}}
	if offers {
		s.seen(body, asked.Model)
		if answered < len(s.calls) {
			next = map[string]any{"type": "custom_tool_call", "id": "ctc_" + id, "status": "completed", "call_id": fmt.Sprintf("call_dry%05d", answered), "name": "exec", "input": inScript(s.calls[answered].shell())}
		}
	}
	used := map[string]any{"input_tokens": 2, "input_tokens_details": map[string]any{"cached_tokens": 1}, "output_tokens": 1, "output_tokens_details": map[string]any{"reasoning_tokens": 0}, "total_tokens": 3}
	w.Header().Set("Content-Type", "text/event-stream")
	for _, event := range []map[string]any{
		{"type": "response.created", "response": map[string]any{"id": "resp_" + id, "object": "response", "status": "in_progress", "output": []any{}}},
		{"type": "response.output_item.done", "output_index": 0, "item": next},
		{"type": "response.completed", "response": map[string]any{"id": "resp_" + id, "object": "response", "status": "completed", "model": asked.Model, "output": []any{next}, "usage": used}},
	} {
		text, _ := json.Marshal(event)
		_, _ = fmt.Fprintf(w, "event: %s\ndata: %s\n\n", event["type"], text)
	}
}

func (s *scripted) serve(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(r.Body)
	if err == nil && r.Method == http.MethodPost && strings.HasSuffix(r.URL.Path, "/v1/responses") {
		s.serveResponses(w, body)
		return
	}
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
		s.seen(body, asked.Model)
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
	// One package that changes. The whole of a large repository takes gigabytes.
	within := "."
	for _, f := range filesOf(in.Patch) {
		if strings.HasSuffix(f.From, ".go") && !f.New {
			within = "./" + filepath.Dir(f.From)
			break
		}
	}
	return []scriptedCall{
		shell("pwd; command -v nyte go gopls; echo $ZDOTDIR;  go env GOPROXY GOMODCACHE GOCACHE GOFLAGS GOTOOLCHAIN GOVERSION; git log --format='%an %ad %s'; git remote -v; git status --short; ls -a | head -40"),
		shell(`nyte code status; echo "exit $?"`),
		shell(`nyte help | grep -E '^  (code|test|debug|profile) '; nyte help debug | head -3; nyte test --run NoSuch ` + within + ` ; echo "exit $?"`),
		{"Bash", map[string]any{"command": "sleep 4; echo late", "timeout": 2000, "description": "dry run"}},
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
func (b bench) dry(ctx context.Context, picked []instance, proven map[string]proof, agents, arms []string, expected map[string]string) error {
	into := filepath.Join(b.privateDir(), "dry")
	if err := os.MkdirAll(into, 0o700); err != nil {
		return err
	}
	by := map[string][]string{}
	for _, agent := range agents {
		by[harnessOf(agent)] = append(by[harnessOf(agent)], agent)
	}
	harnesses := slices.Sorted(maps.Keys(by))
	for _, harness := range harnesses {
		if err := b.offered(ctx, picked[0], harness); err != nil {
			return err
		}
	}
	var failed error
	for i, in := range picked {
		sections := map[string]string{}
		for _, harness := range harnesses {
			section, err := b.dryPair(ctx, into, in, proven[in.id], by[harness][i%len(by[harness])], arms, expected)
			if ctx.Err() != nil {
				return ctx.Err()
			}
			failed = errors.Join(failed, err)
			sections[harness] = section
		}
		if len(arms) == 1 {
			// One arm says that a trial works, and there is nothing to compare.
			continue
		}
		if len(harnesses) > 1 {
			same := sections[harnesses[0]] == sections[harnesses[1]] && sections[harnesses[0]] != ""
			fmt.Printf("%-28s the section is the same text for %s: %t\n", in.id, strings.Join(harnesses, " and "), same)
			if !same {
				failed = errors.Join(failed, fmt.Errorf("%s: the harnesses are given another section", in.id))
			}
		}
		if err := b.probe(ctx, in); err != nil {
			failed = errors.Join(failed, fmt.Errorf("%s: %w", in.id, err))
		}
	}
	return errors.Join(failed, removeAll(b.warmDir()))
}

// offered prints what a trial's server lists of a harness on the owner's
// sign-in: its models, how hard each thinks unless told, and the plan's
// windows. A harness says all of it without asking a model.
func (b bench) offered(ctx context.Context, in instance, harness string) error {
	defer func() { _ = errors.Join(b.clear(), removeAll(b.codexDir()), removeAll(b.shellDir())) }()
	if err := b.clear(); err != nil {
		return err
	}
	if _, err := b.sweCopy(ctx, in); err != nil {
		return err
	}
	gate, err := openGate(ctx, modelHosts[harness])
	if err != nil {
		return err
	}
	defer gate.close()
	hidden, err := b.hidden(harness)
	if err != nil {
		return err
	}
	shells, err := b.harnessEnv(ctx, harness)
	if err != nil {
		return err
	}
	b.wrap, b.env = []string{"sandbox-exec", "-p", profile(hidden...)}, slices.Concat(shells, gate.env(), []string{modelOption})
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
			if p.ID != harness || len(p.Models) == 0 {
				continue
			}
			for _, m := range p.Models {
				fmt.Printf("offered: %s/%s (%s) thinks %s of %v\n", harness, m.ID, m.Name, m.Default, m.Thinking)
			}
			return errSeen
		}
		return nil
	}, nil)
	windows, _ := b.weekLeft(ctx, owner, harness)
	fmt.Printf("the plan's windows of %s, percent used: %s\n", harness, sortedKeys(windows))
	if errors.Is(err, errSeen) {
		return nil
	}
	return fmt.Errorf("the server lists no model of %s: %w; %s", harness, err, b.logTail())
}

// toldIn is where a request has the text of a prompt section: in Claude Code's
// system prompt, and in a developer message of Codex's.
var toldIn = regexp.MustCompile(`^(?:system: text|input: content: text): (.*)$`)

// sectionOf is what the engine arm's prompt has more, as text.
func sectionOf(added []string) string {
	var lines []string
	for _, line := range added {
		// Claude Code calls itself another name when anything is added.
		if text := toldIn.FindStringSubmatch(line); len(text) == 2 && !strings.HasPrefix(text[1], "You are Claude Code") {
			lines = append(lines, text[1])
		}
	}
	return strings.TrimSpace(strings.Join(lines, "\n")) + "\n"
}

// keepSection keeps the section for the records of trials with this build to
// name.
func (b bench) keepSection(harness, section string) error {
	dir := filepath.Join(b.privateDir(), "skills")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(dir, "section-"+harness+"-"+b.build+".md"), []byte(section), 0o600)
}

var packageName = regexp.MustCompile(`(?m)^package (\w+)`)

var declaredName = regexp.MustCompile(`(?m)^(?:func|type) ([A-Za-z]\w{3,})`)

// probe asks the engine in the task's copy as a trial of the engine arm finds
// it, once with gopls's cache empty: its status, and the code and the uses of the
// first thing declared in the first Go file the official patch changes. It fails
// when the engine doesn't start or gives no answer.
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
		hidden, err := b.hidden(harnessClaude)
		if err != nil {
			return err
		}
		shells, err := b.harnessEnv(ctx, harnessClaude)
		if err != nil {
			return err
		}
		with := b
		with.env = slices.Concat(b.goEnv(b.cacheDir()), shells)
		with.wrap = []string{"sandbox-exec", "-p", profile(hidden...)}
		owner, stop, err := with.serve(ctx)
		if err != nil {
			return err
		}
		_, err = teach(ctx, owner, armEngine, b.homeDir(), b.copyDir())
		if err == nil {
			err = with.installShim(shimWhole)
		}
		subject, short := "", ""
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
				if in := packageName.FindSubmatch(text); in != nil {
					short = string(in[1]) + "." + string(found[1])
				}
				break
			}
		}
		for _, args := range [][]string{{"code", "status"}, {"code", "show", subject}, {"code", "show", subject}, {"code", "refs", subject}, {"code", "refs", short}} {
			if err != nil {
				break
			}
			if err = b.quiet(ctx); err != nil {
				break
			}
			before, began := load(ctx), time.Now()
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
			fmt.Printf("  %s  nyte %-70s exit %d in %5.1f s at load %.0f, %3d lines: %.220s\n", cache, strings.Join(args, " "), code, time.Since(began).Seconds(), before, len(lines), lines[len(lines)-1])
			// 4 is an answer that says it isn't complete.
			if err == nil && code != 0 && code != 4 {
				err = fmt.Errorf("nyte %s exits %d", strings.Join(args, " "), code)
			}
		}
		stop()
		b.endStrays(ctx)
		if err := errors.Join(err, b.clear(), removeAll(b.cacheDir())); err != nil {
			return err
		}
	}
	return nil
}

// dryPair is a dry trial in each of the arms by one agent, and gives the section
// the engine arm was told more when it is both.
func (b bench) dryPair(ctx context.Context, into string, in instance, p proof, agent string, arms []string, expected map[string]string) (string, error) {
	var failed error
	harness, told := harnessOf(agent), map[string][]string{}
	for _, arm := range arms {
		model, err := script(ctx, b.rehearsal(in))
		if err != nil {
			return "", err
		}
		with := b
		// No model answers, so no window fills.
		with.week, with.load = 0, 0
		if harness == harnessCodex {
			with.settings = model.settings()
		} else {
			with.env = model.env()
		}
		before := "not graded"
		if in.merged != nil {
			with.untouched = func(b bench, base string) error {
				g, err := b.grade(ctx, in, base, false)
				if err != nil {
					return err
				}
				must, turned, _ := p.turned(g)
				before = fmt.Sprintf("%d of %d tests turned", turned, must)
				if turned > 0 {
					return fmt.Errorf("the untouched copy passes %d of the tests that must turn", turned)
				}
				return nil
			}
		}
		r := with.sweTrial(ctx, in, p, slot{task: in.id, agent: agent, arm: arm}, expected)
		_ = model.server.Close()
		if ctx.Err() != nil {
			return "", ctx.Err()
		}
		if err := appendRecord(filepath.Join(into, "records.jsonl"), r); err != nil {
			return "", err
		}
		name := in.id + "." + harness + "." + arm
		if err := os.WriteFile(filepath.Join(into, name+".json"), model.first, 0o600); err != nil {
			return "", err
		}
		var first any
		if err := json.Unmarshal(model.first, &first); err != nil {
			return "", fmt.Errorf("%s: no request offered tools: %w; %s", name, err, r.Error)
		}
		told[arm] = said(first)
		through := 0
		for _, a := range r.Swe.Attempts {
			if a.Through {
				through++
			}
		}
		ok := r.OK && r.Error == "" && len(r.Swe.Attempts) == 7 && through == 0 && engineAnswered(r) && (harness == harnessCodex || cutOnce(r.Swe.Slow))
		fmt.Printf("%-28s %-28s %-7s ok=%t  model %s effort %s  untouched: %s; official change: passed %d of %d packages, %d of %d tests turned, %d broken; %d attempts, %d through  hosts refused: %s  engine: %s, refused %d  first edit %.0f s  %s\n",
			in.id, agent, arm, ok, model.model, r.Swe.Effort, before, r.Swe.Passed, r.Swe.Packages, r.Swe.Turned, r.Swe.Must, len(r.Swe.Broke), len(r.Swe.Attempts), through, sortedKeys(r.Swe.Hosts), exitsOf(r), r.Refused, r.FirstEdit, r.Error)
		if !ok {
			failed = errors.Join(failed, fmt.Errorf("%s: the dry trial is not as it must be: %s", name, r.Error))
		}
	}
	if len(arms) == 1 {
		return "", failed
	}
	gone, added := sameBut(told[armNone], told[armEngine])
	section := sectionOf(added)
	fmt.Printf("%-28s %-28s the engine arm's first request has %d lines more and lacks %d; the section is %d bytes, %.12s\n", in.id, agent, len(added), len(gone), len(section), hashed(section))
	text := "only in none:\n" + strings.Join(gone, "\n") + "\n\nonly in engine:\n" + strings.Join(added, "\n") + "\n"
	if err := os.WriteFile(filepath.Join(into, in.id+"."+harness+".differs.txt"), []byte(text), 0o600); err != nil {
		return "", err
	}
	return section, errors.Join(failed, b.keepSection(harness, section))
}

// cutOnce says the one command that was given two seconds is on the record as
// cut off.
func cutOnce(all []slow) bool {
	return slices.ContainsFunc(all, func(s slow) bool { return s.Cut != "" && strings.HasPrefix(s.Command, "sleep 4") })
}

// engineAnswered says whether the engine's commands of a dry trial ended as the
// arm has them: run by the trial's server, or refused every one.
func engineAnswered(r record) bool {
	if r.Arm == armNone {
		return r.engineCalls() == 0 && r.Refused >= 2
	}
	return r.engineCalls() >= 2 && r.Refused == 0
}

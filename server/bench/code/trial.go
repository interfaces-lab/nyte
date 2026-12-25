//go:build codebench

package main

import (
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"syscall"
	"time"
	"uuid"

	"github.com/interfaces-lab/nyte/server/client"
)

// A record is one trial. It holds what the trial was judged from, the answer,
// the patch and the tool calls, so -rescore needs no server and no chat.
type record struct {
	Variant string `json:"variant,omitzero"`
	Arm     string `json:"arm"`
	Agent   string `json:"agent"`
	// Model is the name the provider gives the model, because an alias such
	// as sonnet names another model after an update of the agent's CLI.
	Model string `json:"model,omitzero"`
	Task  string `json:"task"`
	Lang  string `json:"lang"`
	Kind  string `json:"kind"`
	// Tier and Expect are the task's, written on the record so a summary
	// reads them as they were when the trial ran.
	Tier   string `json:"tier,omitzero"`
	Expect string `json:"expect,omitzero"`
	Rep    int    `json:"rep"`
	Pin    string `json:"pin"`
	// Build is the start of the SHA-256 of the nyte binary and the agent
	// beside it, and Declared the blob of the .nyte/code.json in the copy. A
	// variant holds one of each.
	Build    string `json:"build,omitzero"`
	Declared string `json:"declared,omitzero"`
	// taught is what the trial confirmed about the skill before its chat was made.
	taught
	// Error says the trial itself failed, as when the server didn't start or
	// the provider refused the run. Such a trial is left out of the summaries.
	Error string `json:"error,omitzero"`
	// Failure is the kind of error Nyte says failed the run, as quota or auth.
	Failure string `json:"failure,omitzero"`
	// Ended is how the agent's run ended: completed, failed, stopped, timeout
	// or asked, when it stopped to ask the owner something.
	Ended   string  `json:"ended,omitzero"`
	Seconds float64 `json:"seconds"`
	Tokens  usage   `json:"tokens"`
	measures
	verdict
	Calls []call `json:"calls"`
	// Ran is every nyte code and nyte test command of the trial, in the order
	// they ended.
	Ran    []ran  `json:"ran,omitzero"`
	Answer string `json:"answer,omitzero"`
	Patch  string `json:"patch,omitzero"`
	// Swe is what a trial of the suite promax holds more.
	Swe *sweRecord `json:"swe,omitzero"`
	// windows is the plan's limits when the chat was made.
	windows map[string]float64
}

// usage is what the provider reported through runs.append, added up over the
// trial's runs, its subagents' included.
type usage struct {
	Input      int64 `json:"input,omitzero"`
	Output     int64 `json:"output,omitzero"`
	CacheRead  int64 `json:"cache_read,omitzero"`
	CacheWrite int64 `json:"cache_write,omitzero"`
	// CacheWrite1h is the part of CacheWrite kept for an hour, and Reasoning the
	// part of Output that was thought and not said, where a harness tells them.
	CacheWrite1h int64   `json:"cache_write_1h,omitzero"`
	Reasoning    int64   `json:"reasoning,omitzero"`
	Cost         float64 `json:"cost,omitzero"`
}

type snapshot struct {
	Turns []struct {
		ID     string `json:"id"`
		Answer *struct {
			ID      string `json:"id"`
			Text    string `json:"text"`
			Clipped int    `json:"clipped"`
		} `json:"answer"`
		Steps   []step `json:"steps"`
		Earlier string `json:"earlier_steps"`
	} `json:"turns"`
	Runs []struct {
		ID      string     `json:"id"`
		Status  string     `json:"status"`
		Error   string     `json:"error"`
		Failure string     `json:"failure"`
		EndedAt *time.Time `json:"ended_at"`
		Waiting *struct {
			On string `json:"on"`
		} `json:"waiting"`
	} `json:"runs"`
}

type step struct {
	Key     string         `json:"key"`
	Entry   string         `json:"entry"`
	Kind    string         `json:"kind"`
	Name    string         `json:"name"`
	Input   map[string]any `json:"input"`
	Result  string         `json:"result"`
	Outcome string         `json:"outcome"`
	Child   string         `json:"child"`
}

type entry struct {
	Entry struct {
		Message struct {
			Parts []struct {
				Type  string         `json:"type"`
				ID    string         `json:"id"`
				Text  string         `json:"text"`
				Input map[string]any `json:"input"`
			} `json:"parts"`
		} `json:"message"`
	} `json:"entry"`
}

func (e entry) text() string {
	var parts []string
	for _, part := range e.Entry.Message.Parts {
		if part.Type == "text" {
			parts = append(parts, part.Text)
		}
	}
	return strings.Join(parts, "\n")
}

// A bench is one invocation's settings and the folders it works in.
type bench struct {
	// repo is the repository the copies borrow from. It is never written to.
	repo string
	// nyte is the self-built binary whose server runs the trials.
	nyte string
	// scratch holds the copy, the server's home and its log while a trial
	// runs. Each is removed when the trial ends, however it ends.
	scratch string
	variant string
	limit   time.Duration
	// build and declared go on every record: the build of nyte the trials
	// run, and the blob of the .nyte/code.json their copies get.
	build, declared string
	// env is what the server's environment has more, and wrap the command it
	// is started by, as sandbox-exec. Both are for every arm alike.
	env, wrap []string
	// load is the machine's load from which no trial starts, and 0 for any.
	load float64
	// settings are Codex's, beside those every trial has.
	settings []string
	// week is the part of a plan's weekly window, in percent, from which no
	// chat is started, and 0 when none is watched.
	week float64
	// untouched is given the commit of a trial's copy before the agent starts.
	untouched func(b bench, base string) error
	// watch looks at a trial's run each second and ends it with an error.
	watch func() error
}

func (b bench) copyDir() string { return filepath.Join(b.scratch, "copy") }
func (b bench) homeDir() string { return filepath.Join(b.scratch, "home") }
func (b bench) ranLog() string  { return filepath.Join(b.scratch, "ran.jsonl") }
func (b bench) tmpDir() string  { return filepath.Join(b.scratch, "tmp") }

// cacheDir holds Go's build cache, gopls's and golangci-lint's for everything
// the bench and its trials run, so none of them grows the owner's. It outlasts
// a trial and is removed when the bench is done.
func (b bench) cacheDir() string { return filepath.Join(b.scratch, "cache") }

var unsafeInSlug = regexp.MustCompile(`[^A-Za-z0-9]`)

// leftovers are the folders a trial writes outside the scratch folder: Claude
// Code keeps a folder of sessions and memory for each working folder under
// ~/.claude/projects, named by the folder's path. A trial's copy is always at
// the same path, so what one trial left there the next would read.
func (b bench) leftovers() []string {
	home, err := os.UserHomeDir()
	if err != nil {
		return nil
	}
	own := filepath.Join(home, ".claude", "projects", unsafeInSlug.ReplaceAllString(b.copyDir(), "-"))
	// An agent that worked in a folder of the copy left one for that folder.
	inside, _ := filepath.Glob(own + "-*")
	return append(inside, own)
}

// clear removes everything a trial made. It runs before a trial too, so one
// that was killed leaves nothing for the next: a server still running on the
// home is asked to stop first, over its own socket.
func (b bench) clear() error {
	if _, err := os.Stat(filepath.Join(b.homeDir(), "server", "nyte.sock")); err == nil {
		ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
		_, _ = output(ctx, b.scratch, b.nyte, "server", "stop", "--home", b.homeDir())
		cancel()
	}
	var failed error
	// Claude Code keeps what a command in the background prints in a folder of /tmp for the working folder.
	printed, _ := filepath.Glob(fmt.Sprintf("/private/tmp/claude-%d/%s*", os.Getuid(), unsafeInSlug.ReplaceAllString(b.copyDir(), "-")))
	for _, dir := range append(slices.Concat(printed, b.leftovers()), b.copyDir(), b.homeDir(), b.tmpDir(), b.ranLog(), filepath.Join(b.scratch, "server.log")) {
		failed = errors.Join(failed, os.RemoveAll(dir))
	}
	return failed
}

// serve starts the bench's own server on a new home and returns a client and
// what stops it. The server is this process's child, stopped by its PID.
func (b bench) serve(ctx context.Context) (*client.Client, func(), error) {
	if err := errors.Join(os.MkdirAll(b.homeDir(), 0o700), os.MkdirAll(b.tmpDir(), 0o700)); err != nil {
		return nil, nil, err
	}
	log, err := os.Create(filepath.Join(b.scratch, "server.log"))
	if err != nil {
		return nil, nil, err
	}
	line := slices.Concat(b.wrap, []string{b.nyte, "server", "run", "--home", b.homeDir()})
	cmd := exec.Command(line[0], line[1:]...) //nolint:gosec,noctx // The owner names the binary, and stop ends it with SIGTERM, which a context can't send.
	cmd.Stdout, cmd.Stderr = log, log
	// WARNING: without this, pnpm 12 installs the workspace into the copy before any script an agent runs there.
	// TMPDIR is the trial's own, so what an agent leaves in a folder from mktemp goes with the trial.
	cmd.Env = append(os.Environ(), "pnpm_config_verify_deps_before_run=false", "TMPDIR="+b.tmpDir())
	cmd.Env = append(cmd.Env, b.env...)
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	if err := cmd.Start(); err != nil {
		return nil, nil, errors.Join(err, log.Close())
	}
	exited := make(chan struct{})
	go func() {
		_ = cmd.Wait()
		close(exited)
	}()
	stop := func() {
		_ = cmd.Process.Signal(syscall.SIGTERM)
		select {
		case <-exited:
		case <-time.After(30 * time.Second):
			_ = cmd.Process.Kill()
			<-exited
		}
		_ = log.Close()
	}

	socket := filepath.Join(b.homeDir(), "server", "nyte.sock")
	deadline := time.Now().Add(time.Minute)
	for {
		owner, err := client.Dial(ctx, socket)
		if err == nil {
			return owner, func() { _ = owner.Close(); stop() }, nil
		}
		select {
		case <-exited:
			stop()
			return nil, nil, fmt.Errorf("the server exited before it answered: %s", b.logTail())
		case <-ctx.Done():
			stop()
			return nil, nil, ctx.Err()
		case <-time.After(100 * time.Millisecond):
		}
		if time.Now().After(deadline) {
			stop()
			return nil, nil, fmt.Errorf("the server didn't answer in a minute: %w", err)
		}
	}
}

func (b bench) logTail() string {
	log, _ := os.ReadFile(filepath.Join(b.scratch, "server.log"))
	return string(log[max(0, len(log)-1000):])
}

// trial runs one task once in one arm with one model, and leaves nothing
// behind.
func (b bench) trial(ctx context.Context, t task, agent, arm string, rep int) record {
	r := record{Variant: b.variant, Arm: arm, Agent: agent, Task: t.name, Lang: t.lang, Kind: t.kind, Tier: t.tier, Expect: t.expect, Rep: rep, Pin: t.pin, Build: b.build, Declared: b.declared, Calls: []call{}}
	failed := func(err error) record {
		r.Error = err.Error()
		return r
	}
	if err := b.clear(); err != nil {
		return failed(err)
	}
	defer func() {
		if err := b.clear(); err != nil {
			fmt.Fprintln(os.Stderr, "codebench: clean up:", err)
		}
	}()

	if err := makeCopy(ctx, b.repo, t, b.declared, b.copyDir()); err != nil {
		return failed(err)
	}
	there := inTmpNow()
	// An agent writes logs and scripts to /tmp by name, whatever its TMPDIR.
	defer func() { sweep(r.Calls, there) }()
	owner, stop, err := b.serve(ctx)
	if err != nil {
		return failed(err)
	}
	defer stop()
	if r.taught, err = told(ctx, owner, arm, b.homeDir(), b.copyDir()); err != nil {
		return failed(err)
	}
	if err := b.installShim(shimWhole); err != nil {
		return failed(err)
	}

	if err := b.ask(ctx, owner, r.message(t.prompt), &r); err != nil {
		return failed(fmt.Errorf("%w; the server's log ends: %s", err, b.logTail()))
	}
	if r.Ran, err = readRan(b.ranLog()); err != nil {
		return failed(err)
	}
	r.measures = measure(r.Calls, r.Ran)

	// The trial's own time limit may have passed; judging gets its own.
	judging, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Minute)
	defer cancel()
	if t.kind == change {
		if r.Patch, err = patchOf(judging, b.copyDir(), "HEAD"); err != nil {
			return failed(err)
		}
	}
	r.verdict = judge(judging, t, b.copyDir(), r.Answer)
	if r.Ended != "completed" {
		r.OK = false
	}
	return r
}

func inTmpNow() map[string]bool {
	there := map[string]bool{}
	if entries, err := os.ReadDir("/tmp"); err == nil {
		for _, entry := range entries {
			there[entry.Name()] = true
		}
	}
	return there
}

func sweep(calls []call, there map[string]bool) {
	for _, left := range strays(calls, there) {
		_ = os.RemoveAll(left)
	}
}

var inTmp = regexp.MustCompile(`(?:^|[^\w.-])/(?:private/)?tmp/([\w.+-]+)`)

// strays are the entries of /tmp that a trial's tool calls name and that were
// not there when it began. What another session put there, and what this
// trial wrote without a tool call that names it, is left alone.
func strays(calls []call, there map[string]bool) []string {
	var left []string
	for _, c := range calls {
		for _, named := range inTmp.FindAllStringSubmatch(c.Command+" "+c.Path, -1) {
			path := "/tmp/" + named[1]
			if _, err := os.Lstat(path); err == nil && !there[named[1]] && !slices.Contains(left, path) {
				left = append(left, path)
			}
		}
	}
	return left
}

func judge(ctx context.Context, t task, dir, answer string) verdict {
	if t.kind == question {
		return scoreAnswer(answer, dir, t.truth)
	}
	return t.check(ctx, dir)
}

// patchOf is everything the agent changed in the copy, new files included,
// as a patch against the commit given.
func patchOf(ctx context.Context, dir, base string) (string, error) {
	if _, err := benchGit(ctx, dir, "add", "--all"); err != nil {
		return "", err
	}
	cmd := exec.CommandContext(ctx, "git", "diff", "--cached", "--binary", base) //nolint:gosec // The bench names the commit.
	cmd.Dir = dir
	patch, err := cmd.Output()
	return string(patch), err
}

// otherModel is the failure of a trial another model answered than the one
// asked for.
const otherModel = "other_model"

func live(status string) bool {
	return status == "queued" || status == "running" || status == "stopping" || status == "unresponsive"
}

// ask sends the prompt to a new chat in the copy, waits for the agent to
// finish, and reads what it did into r.
func (b bench) ask(ctx context.Context, owner *client.Client, prompt string, r *record) error {
	dir := b.copyDir()
	agent, thinking, _ := strings.Cut(r.Agent, "@")
	provider, model, _ := strings.Cut(agent, "/")
	chat, sent := "chat_"+uuid.NewV7().String(), "entry_"+uuid.NewV7().String()
	create := map[string]any{"id": chat, "title": "codebench " + r.Task, "folder": dir, "model": map[string]string{"provider": provider, "id": model}}
	if thinking != "" {
		create["thinking"] = thinking
	}
	// The engine publishes a harness's models some seconds after the server
	// starts, and until then the model is refused.
	offered := time.Now().Add(90 * time.Second)
	for {
		err := owner.Call(ctx, "chats.create", create, nil)
		if err == nil {
			break
		}
		if time.Now().After(offered) || ctx.Err() != nil {
			return fmt.Errorf("the server offers no %s after 90 s: %w", r.Agent, err)
		}
		time.Sleep(time.Second)
	}

	var offer struct {
		Providers []struct {
			ID     string `json:"id"`
			Models []struct {
				ID   string `json:"id"`
				Name string `json:"name"`
			} `json:"models"`
		} `json:"providers"`
	}
	err := owner.First(ctx, "models.watch", map[string]any{}, &offer)
	if err != nil {
		return err
	}
	for _, p := range offer.Providers {
		for _, m := range p.Models {
			if p.ID == provider && m.ID == model {
				r.Model = m.Name
			}
		}
	}

	if r.windows, err = b.weekLeft(ctx, owner, provider); err != nil {
		r.Failure = weekFull
		return err
	}
	began := time.Now()
	if err := owner.Call(ctx, "chats.send", map[string]any{"chat": chat, "id": sent, "text": prompt}, nil); err != nil {
		return err
	}
	limit, cancel := context.WithTimeout(ctx, b.limit)
	defer cancel()
	var s snapshot
	for idle := 0; idle < 2; {
		select {
		case <-limit.Done():
			r.Ended = "timeout"
		case <-time.After(time.Second):
		}
		// The reads outlive the limit, so a trial that ran out of time is still measured.
		if err := owner.Call(context.WithoutCancel(ctx), "chats.read", map[string]any{"chat": chat}, &s); err != nil {
			return err
		}
		going := len(s.Runs) > 0 && live(s.Runs[len(s.Runs)-1].Status)
		switch waiting := going && s.Runs[len(s.Runs)-1].Waiting != nil && s.Runs[len(s.Runs)-1].Waiting.On == "owner"; {
		case len(s.Runs) > 0 && !going:
			// A run that ended can be followed by another, when a background job reports.
			idle++
		case waiting && r.Ended == "":
			r.Ended = "asked"
		default:
			idle = 0
		}
		var refused error
		if b.watch != nil {
			refused = b.watch()
		}
		if r.Ended == "" && refused == nil {
			continue
		}
		if going {
			if err := owner.Call(context.WithoutCancel(ctx), "runs.stop", map[string]any{"chat": chat, "run": s.Runs[len(s.Runs)-1].ID}, nil); err != nil {
				return err
			}
		}
		if refused != nil {
			r.Failure = otherModel
			return refused
		}
		break
	}
	r.Seconds = time.Since(began).Seconds()
	if ctx.Err() != nil {
		return ctx.Err()
	}

	ctx = context.WithoutCancel(ctx)
	if err := owner.Call(ctx, "chats.read", map[string]any{"chat": chat}, &s); err != nil {
		return err
	}
	if len(s.Runs) == 0 {
		return errors.New("the chat never started a run")
	}
	last := s.Runs[len(s.Runs)-1]
	if r.Ended == "" {
		r.Ended = last.Status
	}
	if last.EndedAt != nil && r.Ended == "completed" {
		r.Seconds = last.EndedAt.Sub(began).Seconds()
	}
	// A task too large for the model's context is the agent's failure. Any
	// other failure is the provider's or the runner's, and no trial at all.
	if last.Status == "failed" && last.Failure != "context_window" {
		r.Failure = last.Failure
		return fmt.Errorf("the run failed (%s): %s", last.Failure, last.Error)
	}

	var spent struct {
		Entries []struct {
			Usage usage `json:"usage"`
		} `json:"entries"`
	}
	if err := owner.Call(ctx, "usage.list", map[string]any{}, &spent); err != nil {
		return err
	}
	for _, e := range spent.Entries {
		r.Tokens.Input += e.Usage.Input
		r.Tokens.Output += e.Usage.Output
		r.Tokens.CacheRead += e.Usage.CacheRead
		r.Tokens.CacheWrite += e.Usage.CacheWrite
		r.Tokens.Cost += e.Usage.Cost
	}

	if turn := s.Turns[len(s.Turns)-1]; turn.Answer != nil {
		r.Answer = turn.Answer.Text
		if turn.Answer.Clipped > 0 {
			var whole entry
			if err := owner.Call(ctx, "entries.read", map[string]any{"chat": chat, "entry": turn.Answer.ID}, &whole); err != nil {
				return err
			}
			r.Answer = whole.text()
		}
	}
	return b.calls(ctx, owner, chat, s, r)
}

// calls reads every tool call of a chat's turns into r, and those of the
// chats its subagents ran in.
func (b bench) calls(ctx context.Context, owner *client.Client, chat string, s snapshot, r *record) error {
	for _, turn := range s.Turns {
		steps := turn.Steps
		for earlier := turn.Earlier; earlier != ""; {
			var page struct {
				Steps   []step `json:"steps"`
				Earlier string `json:"earlier"`
			}
			if err := owner.Call(ctx, "work.list", map[string]any{"chat": chat, "turn": turn.ID, "before": earlier}, &page); err != nil {
				return err
			}
			steps, earlier = append(page.Steps, steps...), page.Earlier
		}
		for _, st := range steps {
			if st.Kind != "tool" {
				continue
			}
			made := call{ID: strings.TrimPrefix(st.Key, "call:"), Name: st.Name, Outcome: st.Outcome}
			made.Command, _ = st.Input["command"].(string)
			made.Path, _ = st.Input["path"].(string)
			made.Pattern, _ = st.Input["pattern"].(string)
			// A step leaves out an input over 2 KB, and clips a result to its start.
			if st.Input == nil && slices.Contains([]string{"shell", "read", "search", "list"}, st.Name) {
				var said entry
				if err := owner.Call(ctx, "entries.read", map[string]any{"chat": chat, "entry": st.Entry}, &said); err != nil {
					return err
				}
				for _, part := range said.Entry.Message.Parts {
					if "call:"+part.ID == st.Key {
						made.Command, _ = part.Input["command"].(string)
					}
				}
			}
			// Nyte names a command of Codex's by what it reads, and it is wrapped
			// in a login shell. It is counted as Claude Code's are, by its text.
			if made.Command != "" {
				made.Name, made.Command, made.Path, made.Pattern = "shell", unwrapped(made.Command), "", ""
			}
			if slices.ContainsFunc(engineWords, func(word string) bool { return strings.Contains(made.Command, "nyte "+word) }) && st.Result != "" {
				var result entry
				if err := owner.Call(ctx, "entries.read", map[string]any{"chat": chat, "entry": st.Result}, &result); err != nil {
					return err
				}
				made.Output = ending(result.text())
			}
			r.Calls = append(r.Calls, made)
			if st.Child == "" {
				continue
			}
			var child snapshot
			if err := owner.Call(ctx, "chats.read", map[string]any{"chat": st.Child}, &child); err != nil {
				return err
			}
			if err := b.calls(ctx, owner, st.Child, child, r); err != nil {
				return err
			}
		}
	}
	return nil
}

// ending is the last 2000 bytes of a text, less what is left of a character the
// cut goes through: a record is JSON, which takes no part of one.
func ending(text string) string {
	return strings.ToValidUTF8(text[max(0, len(text)-2000):], "")
}

func appendRecord(path string, r record) error {
	line, err := json.Marshal(r)
	if err != nil {
		return err
	}
	f, err := os.OpenFile(filepath.Clean(path), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	defer f.Close()
	_, err = f.Write(append(line, '\n'))
	return err
}

func readRecords(paths string) ([]record, error) {
	var records []record
	for path := range strings.SplitSeq(paths, ",") {
		data, err := os.ReadFile(filepath.Clean(path))
		if err != nil {
			return nil, err
		}
		for line := range strings.Lines(string(data)) {
			var r record
			if err := json.Unmarshal([]byte(line), &r); err != nil {
				return nil, fmt.Errorf("%s: %w", path, err)
			}
			if r.Arm == "engine" {
				r.Arm = armOptional
			}
			// A record from before tasks had tiers takes its task's, and one from
			// before the engine's commands were put beside the tool calls is
			// counted again from the calls it holds.
			if at := slices.IndexFunc(tasks, func(t task) bool { return t.name == r.Task }); at >= 0 && r.Tier == "" {
				r.Tier, r.Expect = tasks[at].tier, tasks[at].expect
			}
			if len(r.Ran) > 0 && len(r.Uses) == 0 {
				r.measures = measure(r.Calls, r.Ran)
			}
			records = append(records, r)
		}
	}
	return records, nil
}

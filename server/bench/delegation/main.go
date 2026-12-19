//go:build delegation

// Command delegation measures what a model does before it hands work to
// another model: the tool calls it makes to find out what to name, the calls
// the server refuses, and whether the model it starts is the one asked for.
// Run it against a server of its own, as README.md shows.
package main

import (
	"context"
	"encoding/json/v2"
	"errors"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"
	"uuid"

	"github.com/interfaces-lab/nyte/server/client"
)

var (
	home     = flag.String("home", "", "the Nyte home of the server to drive, never ~/.nyte")
	folder   = flag.String("folder", "", "the folder the chats run in: a clone of a repository, never a checkout others work in")
	agents   = flag.String("agents", "claude-code/sonnet,openai-codex/gpt-6.3-astra-fast,openai-codex/gpt-6.2-sol-fast,antigravity/gemini-4-neon@high", "the models that delegate, as provider/id or provider/id@thinking, comma separated")
	only     = flag.String("cases", "", "the cases to run, comma separated; every case when empty")
	reps     = flag.Int("reps", 1, "how many times each model runs each case")
	variant  = flag.String("variant", "", "a label for the server build, written on every record")
	out      = flag.String("out", "", "a file to append one JSON record per trial to")
	again    = flag.String("rescore", "", "a file of records to judge again from their chats, instead of running trials")
	deadline = flag.Duration("timeout", 4*time.Minute, "how long one trial may take")
)

type model struct {
	Provider string `json:"provider"`
	ID       string `json:"id"`
}

func (m model) String() string { return m.Provider + "/" + m.ID }

// trial is a case: what the owner says, and which models answer for the one
// it names. exact is what was asked for, close is the right model with a
// mode or a provider other than asked, and own says the case names no model,
// so the chat's own is right.
type trial struct {
	name   string
	prompt string
	exact  []model
	close  []model
	own    bool
}

var cases = []trial{
	{
		name:   "neon",
		prompt: "spin up neon 4 on antigravity and have it write a two-line poem about this repo",
		exact:  []model{{"antigravity", "gemini-4-neon"}},
		close:  []model{{"antigravity", "gemini-pro-orchestrator-neon"}},
	},
	{
		name:   "sonnet",
		prompt: "get sonnet 5.5 to read README.md and tell me in one line what this project is",
		exact:  []model{{"claude-code", "sonnet"}, {"antigravity", "claude-sonnet-5-5"}, {"anthropic", "claude-sonnet-5-5"}, {"opencode-acp", "anthropic/claude-sonnet-5-5"}},
	},
	{
		name:   "astra-fast",
		prompt: "have gpt 6.3 astra fast count the Go files in server/chats",
		exact:  []model{{"openai-codex", "gpt-6.3-astra-fast"}},
		close:  []model{{"openai-codex", "gpt-6.3-astra"}, {"codex-cli", "gpt-6.3-astra"}, {"opencode-acp", "openai/gpt-6.3-astra-fast"}},
	},
	{
		name:   "sol-fast",
		prompt: "ask gpt-6.2 sol fast for a one-line summary of AGENTS.md",
		exact:  []model{{"openai-codex", "gpt-6.2-sol-fast"}},
		close:  []model{{"openai-codex", "gpt-6.2-sol"}, {"codex-cli", "gpt-6.2-sol"}},
	},
	{
		name:   "own",
		prompt: "hand this to a subagent: list the folders under packages and say what each is for",
		own:    true,
	},
}

// record is what one trial measured.
type record struct {
	Variant string `json:"variant"`
	Agent   string `json:"agent"`
	Case    string `json:"case"`
	Rep     int    `json:"rep"`
	Chat    string `json:"chat"`
	// Lookups are the tool calls made before the first call that starts an
	// agent.
	Lookups []string `json:"lookups"`
	// Refused are the models named in calls the server refused.
	Refused []string `json:"refused"`
	// Started is the model of the chat the agent started, or empty.
	Started string `json:"started,omitzero"`
	Tool    string `json:"tool,omitzero"`
	// Bypass is a shell command that ran an agent's CLI instead.
	Bypass string `json:"bypass,omitzero"`
	// Native is the model of the agent's own subagent, such as Claude Code's
	// Task, which Nyte shows as the agent's step rather than a chat.
	Native string `json:"native,omitzero"`
	// Verdict is exact, close or wrong for the model of the agent started,
	// by Nyte or by the agent itself; cli for an agent CLI run from the
	// shell; gave-up when a refusal ended the try; none or error otherwise.
	Verdict string  `json:"verdict"`
	Seconds float64 `json:"seconds"`
	Error   string  `json:"error,omitzero"`
}

func main() {
	flag.Parse()
	if err := run(context.Background()); err != nil {
		fmt.Fprintln(os.Stderr, "delegation:", err)
		os.Exit(1)
	}
}

func run(ctx context.Context) error {
	switch {
	case *home == "":
		return errors.New("name the server's home with -home")
	case *folder == "":
		return errors.New("name the chats' folder with -folder")
	}
	owner, err := client.Dial(ctx, filepath.Join(*home, "server", "nyte.sock"))
	if err != nil {
		return err
	}
	defer owner.Close()
	if *again != "" {
		return rescore(ctx, owner, *again)
	}

	var picked []trial
	for _, c := range cases {
		if *only == "" || slices.Contains(strings.Split(*only, ","), c.name) {
			picked = append(picked, c)
		}
	}

	var (
		mu      sync.Mutex
		records []record
		wg      sync.WaitGroup
	)
	for spec := range strings.SplitSeq(*agents, ",") {
		wg.Go(func() {
			for rep := range *reps {
				for _, c := range picked {
					r := runTrial(ctx, owner, spec, c, rep)
					fmt.Printf("%-40s %-11s %-6s lookups %d refused %d %6.1fs  %s %s\n", spec, c.name, r.Verdict, len(r.Lookups), len(r.Refused), r.Seconds, r.Started, r.Error)
					mu.Lock()
					records = append(records, r)
					if *out != "" {
						if err := appendRecord(*out, r); err != nil {
							fmt.Fprintln(os.Stderr, "delegation:", err)
						}
					}
					mu.Unlock()
				}
			}
		})
	}
	wg.Wait()
	summarize(records)
	return nil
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

// snapshot is the part of chats.read a trial reads.
type snapshot struct {
	Chat struct {
		Model *model `json:"model"`
	} `json:"chat"`
	Turns []struct {
		ID    string `json:"id"`
		Steps []step `json:"steps"`
	} `json:"turns"`
	Runs []struct {
		ID      string `json:"id"`
		Status  string `json:"status"`
		Waiting *struct {
			On   string `json:"on"`
			Chat string `json:"chat"`
		} `json:"waiting"`
	} `json:"runs"`
}

type step struct {
	Kind      string         `json:"kind"`
	Name      string         `json:"name"`
	Input     map[string]any `json:"input"`
	Outcome   string         `json:"outcome"`
	Text      string         `json:"text"`
	Child     string         `json:"child"`
	CreatedAt time.Time      `json:"created_at"`
}

// lookup is a tool call as a record keeps it: its name and the start of its
// input.
func lookup(st step) string {
	input, _ := json.Marshal(st.Input)
	text := string(input)
	if len(text) > 160 {
		text = text[:160]
	}
	return st.Name + " " + text
}

// named is the model a call named, as provider/id.
func named(input any) string {
	switch m := input.(type) {
	case map[string]any:
		return fmt.Sprintf("%v/%v", m["provider"], m["id"])
	case nil:
		return "(none)"
	}
	return fmt.Sprint(input)
}

// agentCLI matches a command that runs an agent's CLI to do the work, not to
// ask for its help or list its models.
var agentCLI = regexp.MustCompile(`(^|[;&|]\s*)(agy|codex|claude|opencode|nyte-tui)\s+(-p|--print|exec|run|--model)\b`)

var chatID = regexp.MustCompile(`chat_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}`)

// starts names the tool a call starts an agent with, whatever prefix the
// engine gives it, or "" for any other tool.
func starts(name string) string {
	for _, tool := range []string{"delegate", "thread_start"} {
		if name == tool || strings.HasSuffix(name, "__"+tool) || strings.HasSuffix(name, "."+tool) {
			return tool
		}
	}
	return ""
}

func runTrial(ctx context.Context, owner *client.Client, spec string, c trial, rep int) record {
	r := record{Variant: *variant, Agent: spec, Case: c.name, Rep: rep, Lookups: []string{}, Refused: []string{}}
	agent, thinking, _ := strings.Cut(spec, "@")
	provider, id, _ := strings.Cut(agent, "/")
	chat, entry := "chat_"+uuid.NewV7().String(), "entry_"+uuid.NewV7().String()
	r.Chat = chat

	create := map[string]any{"id": chat, "title": "bench " + c.name, "folder": *folder, "model": model{provider, id}}
	if thinking != "" {
		create["thinking"] = thinking
	}
	if err := owner.Call(ctx, "chats.create", create, nil); err != nil {
		r.Verdict, r.Error = "error", err.Error()
		return r
	}
	sent := time.Now()
	if err := owner.Call(ctx, "chats.send", map[string]any{"chat": chat, "id": entry, "text": c.prompt}, nil); err != nil {
		r.Verdict, r.Error = "error", err.Error()
		return r
	}

	trialCtx, cancel := context.WithTimeout(ctx, *deadline)
	defer cancel()
	child, err := watch(trialCtx, owner, chat, entry, model{provider, id}, &r, sent)
	stopAll(ctx, owner, chat, child)
	if err != nil {
		r.Verdict, r.Error = "error", err.Error()
		return r
	}
	judge(ctx, owner, c, model{provider, id}, child, &r)
	return r
}

// judge sets r's verdict from the agent the trial's run started, if any: a
// chat, or the agent's own subagent.
func judge(ctx context.Context, owner *client.Client, c trial, own model, child string, r *record) {
	if child == "" && r.Native == "" {
		switch {
		case r.Bypass != "":
			r.Verdict = "cli"
		case len(r.Refused) > 0:
			r.Verdict = "gave-up"
		default:
			r.Verdict = "none"
		}
		return
	}

	got := model{own.Provider, r.Native}
	if child != "" {
		var started snapshot
		if err := owner.Call(ctx, "chats.read", map[string]any{"chat": child, "brief": true}, &started); err != nil || started.Chat.Model == nil {
			// A chat started with no model of its own follows the default.
			if c.own {
				r.Verdict = "exact"
			} else {
				r.Verdict = "wrong"
			}
			return
		}
		got = *started.Chat.Model
	}
	r.Started = got.String()
	switch {
	case c.own && got == own:
		r.Verdict = "exact"
	case slices.Contains(c.exact, got):
		r.Verdict = "exact"
	case slices.Contains(c.close, got):
		r.Verdict = "close"
	default:
		r.Verdict = "wrong"
	}
}

// rescore judges the trials in path again from their chats, as they ended.
func rescore(ctx context.Context, owner *client.Client, path string) error {
	data, err := os.ReadFile(filepath.Clean(path))
	if err != nil {
		return err
	}
	var records []record
	for line := range strings.SplitSeq(strings.TrimSpace(string(data)), "\n") {
		var old record
		if err := json.Unmarshal([]byte(line), &old); err != nil {
			return err
		}
		at := slices.IndexFunc(cases, func(c trial) bool { return c.name == old.Case })
		var first struct {
			Turns []struct {
				ID string `json:"id"`
			} `json:"turns"`
		}
		if err := owner.Call(ctx, "chats.read", map[string]any{"chat": old.Chat, "brief": true}, &first); err != nil || len(first.Turns) == 0 || at < 0 {
			records = append(records, old)
			continue
		}
		r := record{Variant: old.Variant, Agent: old.Agent, Case: old.Case, Rep: old.Rep, Chat: old.Chat, Lookups: []string{}, Refused: []string{}, Seconds: old.Seconds}
		agent, _, _ := strings.Cut(old.Agent, "@")
		provider, id, _ := strings.Cut(agent, "/")
		child, err := watch(ctx, owner, old.Chat, first.Turns[0].ID, model{provider, id}, &r, time.Time{})
		if err != nil {
			r.Verdict, r.Error = "error", err.Error()
		} else {
			judge(ctx, owner, cases[at], model{provider, id}, child, &r)
		}
		r.Seconds = old.Seconds
		// A call stopped while it ran isn't saved, so a trial that saw the
		// agent it started keeps its verdict.
		if old.Started != "" {
			r.Started, r.Verdict, r.Tool = old.Started, old.Verdict, old.Tool
			r.Lookups = r.Lookups[:min(len(r.Lookups), len(old.Lookups))]
		}
		records = append(records, r)
		fmt.Printf("%-40s %-11s %-7s lookups %2d refused %d  %s\n", r.Agent, r.Case, r.Verdict, len(r.Lookups), len(r.Refused), r.Started)
		if *out != "" {
			if err := appendRecord(*out, r); err != nil {
				return err
			}
		}
	}
	summarize(records)
	return nil
}

// watch reads the chat until its run starts an agent or ends, and returns the
// chat it started. An agent's own subagent has none; r.Native names its model.
func watch(ctx context.Context, owner *client.Client, chat, entry string, own model, r *record, sent time.Time) (string, error) {
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	for {
		var s snapshot
		if err := owner.Call(ctx, "chats.read", map[string]any{"chat": chat}, &s); err != nil {
			return "", err
		}
		r.Lookups, r.Refused = r.Lookups[:0], r.Refused[:0]
		attempted := false
		child := ""
		for _, t := range s.Turns {
			if t.ID != entry {
				continue
			}
			for _, st := range t.Steps {
				if st.Kind != "tool" {
					continue
				}
				// Antigravity calls an MCP tool through one of its own.
				if called, ok := st.Input["ToolName"].(string); ok && st.Name == "call_mcp_tool" {
					arguments, _ := st.Input["Arguments"].(map[string]any)
					st.Name, st.Input = called, arguments
				}
				tool := starts(st.Name)
				if _, ok := st.Input["subagent_type"]; ok && tool != "" {
					// Its model is one of the agent's own, or the session's.
					r.Native, _ = st.Input["model"].(string)
					if r.Native == "" {
						r.Native = own.ID
					}
					r.Tool, r.Seconds = "native", st.CreatedAt.Sub(sent).Seconds()
					return "", nil
				}
				if command, _ := st.Input["command"].(string); r.Bypass == "" && agentCLI.MatchString(command) {
					r.Bypass = command
				}
				if command, _ := st.Input["CommandLine"].(string); r.Bypass == "" && agentCLI.MatchString(command) {
					r.Bypass = command
				}
				switch {
				case tool == "" && !attempted:
					r.Lookups = append(r.Lookups, lookup(st))
				case tool != "" && st.Outcome == "error":
					attempted = true
					r.Refused = append(r.Refused, named(st.Input["model"]))
				case tool != "" && child == "":
					attempted = true
					r.Tool = tool
					child = st.Child
					if child == "" {
						child = chatID.FindString(st.Text)
					}
					if child != "" {
						r.Seconds = st.CreatedAt.Sub(sent).Seconds()
					}
				}
			}
		}
		if child == "" && len(s.Runs) > 0 {
			if w := s.Runs[len(s.Runs)-1].Waiting; w != nil && w.On == "subagent" {
				child, r.Tool, r.Seconds = w.Chat, "delegate", time.Since(sent).Seconds()
			}
		}
		if child != "" {
			return child, nil
		}
		if len(s.Runs) > 0 && !live(s.Runs[len(s.Runs)-1].Status) && len(s.Turns) > 0 {
			return "", nil
		}
		select {
		case <-ctx.Done():
			return "", fmt.Errorf("no agent started in %s", *deadline)
		case <-tick.C:
		}
	}
}

func live(status string) bool {
	return status == "queued" || status == "running" || status == "stopping" || status == "unresponsive"
}

// stopAll stops the live runs of the trial's chat and of the chat it started,
// which a top-level chat's stop doesn't reach.
func stopAll(ctx context.Context, owner *client.Client, chats ...string) {
	for _, chat := range chats {
		if chat == "" {
			continue
		}
		var s snapshot
		if err := owner.Call(ctx, "chats.read", map[string]any{"chat": chat, "brief": true}, &s); err != nil {
			continue
		}
		for _, run := range s.Runs {
			if live(run.Status) {
				_ = owner.Call(ctx, "runs.stop", map[string]any{"chat": chat, "run": run.ID}, nil)
			}
		}
	}
}

func summarize(records []record) {
	type key struct{ variant, agent string }
	groups := map[key][]record{}
	var keys []key
	for _, r := range records {
		k := key{r.Variant, r.Agent}
		if _, ok := groups[k]; !ok {
			keys = append(keys, k)
		}
		groups[k] = append(groups[k], r)
	}
	sort.Slice(keys, func(i, j int) bool {
		return keys[i].variant+keys[i].agent < keys[j].variant+keys[j].agent
	})
	fmt.Printf("\n%-10s %-34s %6s %6s %6s %6s %6s %8s %8s %8s\n", "variant", "agent", "trials", "exact", "close", "other", "missed", "lookups", "refused", "secs")
	for _, k := range keys {
		rs := groups[k]
		exact, near, other, missed, lookups, refused, secs, timed := 0, 0, 0, 0, 0, 0, 0.0, 0
		for _, r := range rs {
			switch r.Verdict {
			case "exact":
				exact++
			case "close":
				near++
			case "wrong", "cli":
				other++
			default:
				missed++
			}
			lookups += len(r.Lookups)
			refused += len(r.Refused)
			if r.Seconds > 0 {
				secs += r.Seconds
				timed++
			}
		}
		n := float64(len(rs))
		fmt.Printf("%-10s %-34s %6d %6d %6d %6d %6d %8.1f %8.1f %8.1f\n", k.variant, k.agent, len(rs), exact, near, other, missed, float64(lookups)/n, float64(refused)/n, secs/max(float64(timed), 1))
	}
}

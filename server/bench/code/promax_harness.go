//go:build codebench

package main

import (
	"bufio"
	"cmp"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/interfaces-lab/nyte/server/client"
)

const (
	harnessClaude = "claude-code"
	harnessCodex  = "codex-cli"
)

func harnessOf(agent string) string {
	harness, _, _ := strings.Cut(agent, "/")
	return harness
}

// modelHosts are the only hosts a trial of each harness reaches: its model's
// and its sign-in's.
var modelHosts = map[string][]string{
	harnessClaude: {"anthropic.com", "claude.ai", "claude.com"},
	harnessCodex:  {"chatgpt.com", "openai.com"},
}

// A harness's command line of its own, which a trial's Codex is started with.
//
// Codex reads the owner's ~/.codex/config.toml, and nothing in the copy can
// take back what it has there. So a folder first on the server's PATH has a
// codex that is the owner's, given these settings, which come before the
// file's: nothing that reaches the web or drives a browser or the machine, no
// plugin, no app of the owner's ChatGPT account, one of which reads GitHub
// through a host the gate lets through, no hook, and the standard service tier
// and not the owner's.
//
// The effort is not here. Nyte sends it, as the trial names it. The owner's file
// also has a longer context than Codex gives by itself, past the length from
// which OpenAI charges double, and a server of Codex's own lists, which a
// setting of the trial's keeps apart from the owner's.
var codexSettings = []string{
	`web_search="disabled"`, `service_tier="default"`,
	// What Codex 0.179.0 has for both models with no file of settings.
	`model_verbosity="low"`, `personality="pragmatic"`, `model_context_window=272000`, `model_auto_compact_token_limit=244800`,
}

var codexOff = []string{"context_management", "apps", "plugins", "remote_plugin", "hooks", "browser_use", "browser_use_external", "in_app_browser", "computer_use", "image_generation", "goals", "skill_mcp_dependency_install", "tool_suggest"}

// codexServers are the MCP servers of the owner's file, by the names its
// headings have. Nothing else of the file is read.
func codexServers(home string) []string {
	text, err := os.ReadFile(filepath.Join(home, ".codex", "config.toml")) //nolint:gosec // The owner's own file, of which the headings are read.
	if err != nil {
		return nil
	}
	var names []string
	for _, heading := range regexp.MustCompile(`(?m)^\[mcp_servers\.([\w-]+)`).FindAllStringSubmatch(string(text), -1) {
		if !slices.Contains(names, heading[1]) {
			names = append(names, heading[1])
		}
	}
	return names
}

const codexProject = ".codex/config.toml"

// codexProjectFile gives the copy a file of settings of its own that turns off
// the MCP servers of the owner's file, and of Nyte's tools those Claude Code is
// denied. It can't be done on the command line: Nyte names its server when it
// starts a chat, and Codex then takes that for all the command line said of MCP
// servers. git doesn't see the file.
func (b bench) codexProjectFile() error {
	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	var text strings.Builder
	for _, server := range codexServers(home) {
		fmt.Fprintf(&text, "[mcp_servers.%s]\nenabled = false\n\n", server)
	}
	var off []string
	for _, tool := range toolsOff {
		if name, ok := strings.CutPrefix(tool, "mcp__nyte__"); ok {
			off = append(off, strconv.Quote(name))
		}
	}
	fmt.Fprintf(&text, "[mcp_servers.nyte]\ndisabled_tools = [%s]\n", strings.Join(off, ", "))
	at := filepath.Join(b.copyDir(), codexProject)
	if exists(at) {
		return fmt.Errorf("the repository has a %s of its own", codexProject)
	}
	exclude, err := os.OpenFile(filepath.Join(b.copyDir(), ".git", "info", "exclude"), os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	_, err = exclude.WriteString("/" + codexProject + "\n")
	return errors.Join(err, exclude.Close(), os.MkdirAll(filepath.Dir(at), 0o750), os.WriteFile(at, []byte(text.String()), 0o600))
}

// codexHidden are the owner's own chats and what Codex remembers of them, as
// they are when the trial starts. Codex writes the trial's own chat beside them.
func codexHidden(home string) []string {
	own := filepath.Join(home, ".codex")
	hidden := []string{filepath.Join(own, "archived_sessions"), filepath.Join(own, "memories"), filepath.Join(own, "history.jsonl"), filepath.Join(own, "attachments")}
	// Codex files by the trial's clock, which is UTC, and the owner's by theirs.
	today := []string{time.Now().Format("2006/01/02"), time.Now().UTC().Format("2006/01/02")}
	days, _ := filepath.Glob(filepath.Join(own, "sessions", "*", "*", "*"))
	for _, day := range days {
		if slices.ContainsFunc(today, func(date string) bool { return strings.HasSuffix(day, date) }) {
			files, _ := filepath.Glob(filepath.Join(day, "*"))
			hidden = append(hidden, files...)
			continue
		}
		hidden = append(hidden, day)
	}
	return hidden
}

func (b bench) codexDir() string { return filepath.Join(b.scratch, "codex") }
func (b bench) shellDir() string { return filepath.Join(b.scratch, "zsh") }

func quoteShell(word string) string { return "'" + strings.ReplaceAll(word, "'", `'\''`) + "'" }

// harnessEnv makes the folders a trial's environment names and gives the
// environment, the same in both arms.
//
// Every shell of a trial starts from a folder of the bench's and not from the
// owner's zsh files, which put their own nyte before the server's in a login
// shell, as Codex's are. The two lines in it keep the PATH the server gave:
// macOS's /etc/zprofile would put Homebrew first, and with it another Go than
// the repositories pin and the caches were filled by.
func (b bench) harnessEnv(ctx context.Context, harness string) ([]string, error) {
	if err := errors.Join(os.RemoveAll(b.shellDir()), os.MkdirAll(b.shellDir(), 0o700)); err != nil {
		return nil, err
	}
	for name, line := range map[string]string{".zshenv": "BENCH_PATH=$PATH\n", ".zprofile": "PATH=$BENCH_PATH\n"} {
		if err := os.WriteFile(filepath.Join(b.shellDir(), name), []byte(line), 0o600); err != nil {
			return nil, err
		}
	}
	env := []string{"ZDOTDIR=" + b.shellDir()}
	if harness != harnessCodex {
		return env, nil
	}
	installed, err := output(ctx, b.scratch, "/bin/sh", "-c", "command -v codex")
	if err != nil {
		return nil, fmt.Errorf("codex isn't installed: %w", err)
	}
	// Codex's own lists of chats, kept with the trial and not in ~/.codex.
	lists := filepath.Join(b.codexDir(), "lists")
	if err := errors.Join(os.RemoveAll(b.codexDir()), os.MkdirAll(lists, 0o700)); err != nil {
		return nil, err
	}
	line := []string{"exec", quoteShell(strings.TrimSpace(installed))}
	for _, setting := range slices.Concat(codexSettings, []string{fmt.Sprintf("sqlite_home=%q", lists)}, b.settings) {
		line = append(line, "-c", quoteShell(setting))
	}
	line = append(line, "-c", quoteShell(fmt.Sprintf("projects.%q.trust_level=%q", b.copyDir(), "trusted")))
	for _, feature := range codexOff {
		line = append(line, "--disable", feature)
	}
	if err := os.WriteFile(filepath.Join(b.codexDir(), "codex"), []byte("#!/bin/sh\n"+strings.Join(line, " ")+` "$@"`+"\n"), 0o700); err != nil { //nolint:gosec // It must be executable, by the owner only.
		return nil, err
	}
	return append(env, "PATH="+b.codexDir()+string(os.PathListSeparator)+os.Getenv("PATH")), nil
}

// codexSessions are the files Codex keeps of the chats that ran in the copy or
// a folder of it, found by the folder their first line names. Codex files a
// session by the day it began, so the last two days are looked through.
func (b bench) codexSessions() []string {
	home, err := os.UserHomeDir()
	if err != nil {
		return nil
	}
	var found []string
	for _, day := range []time.Time{time.Now().AddDate(0, 0, -1), time.Now(), time.Now().UTC()} {
		files, _ := filepath.Glob(filepath.Join(home, ".codex", "sessions", day.Format("2006/01/02"), "rollout-*.jsonl"))
		for _, file := range files {
			if at := workedIn(file); (at == b.copyDir() || strings.HasPrefix(at, b.copyDir()+"/")) && !slices.Contains(found, file) {
				found = append(found, file)
			}
		}
	}
	return found
}

func workedIn(file string) string {
	f, err := os.Open(file) //nolint:gosec // Codex names the file.
	if err != nil {
		return ""
	}
	defer f.Close()
	first, _ := bufio.NewReaderSize(f, 1<<20).ReadString('\n')
	var line struct {
		Payload struct {
			Cwd string `json:"cwd"`
		} `json:"payload"`
	}
	_ = json.Unmarshal([]byte(first), &line)
	return line.Payload.Cwd
}

// endCodexSessions deletes the files of the copy's sessions, and nothing else
// in ~/.codex. Codex's lists that name them are the trial's own.
func (b bench) endCodexSessions() error {
	var failed error
	for _, file := range b.codexSessions() {
		failed = errors.Join(failed, os.Remove(file))
	}
	return failed
}

// weekFull is the failure of a trial that was not begun, for the plan's weekly
// window.
const weekFull = "week"

// weekLeft waits for the plan's windows and refuses when the weekly one is as
// full as the bench may fill it, or isn't told. Both harnesses tell them some
// seconds after the server starts.
func (b bench) weekLeft(ctx context.Context, owner *client.Client, harness string) (map[string]float64, error) {
	until := time.Now().Add(time.Minute)
	for {
		windows := limits(ctx, owner, harness)
		used, told := windows[weekWindow]
		switch {
		case b.week == 0:
			return windows, nil
		case told && used >= b.week:
			return windows, fmt.Errorf("the weekly window of %s is %.0f%% used, and no trial begins from %.0f%%", harness, used, b.week)
		case told:
			return windows, nil
		case ctx.Err() != nil || time.Now().After(until):
			return windows, fmt.Errorf("%s doesn't tell its weekly window: -week 0 runs without watching it", harness)
		}
		time.Sleep(time.Second)
	}
}

// kept are the files a harness keeps of the trial's chat.
func (b bench) kept(harness string) []string {
	if harness == harnessCodex {
		return b.codexSessions()
	}
	return b.leftovers()
}

func (b bench) session(harness string) (session, error) {
	if harness == harnessCodex {
		return readCodex(b.codexSessions())
	}
	return readSession(b.leftovers())
}

// weekAfter stops the run once a trial left the weekly window as full as the
// bench may fill it.
func (b bench) weekAfter(r record) error {
	if used := r.Swe.After[weekWindow]; b.week > 0 && used >= b.week {
		return fmt.Errorf("stopped: the weekly window of %s is %.0f%% used, and the bench stops at %.0f%%. Start the same command again once it is reset", harnessOf(r.Agent), used, b.week)
	}
	return nil
}

type codexUsage struct {
	Input     int64 `json:"input_tokens"`
	Cached    int64 `json:"cached_input_tokens"`
	Written   int64 `json:"cache_write_input_tokens"`
	Output    int64 `json:"output_tokens"`
	Reasoning int64 `json:"reasoning_output_tokens"`
}

// usage counts as the bench does: Codex's input holds what the cache gave and
// took, and its output what the model reasoned.
func (u codexUsage) usage() usage {
	return usage{Input: max(0, u.Input-u.Cached-u.Written), CacheRead: u.Cached, CacheWrite: u.Written, Output: u.Output, Reasoning: u.Reasoning}
}

// readCodex reads Codex's own files of a trial's chat: each response's model
// and tokens, the effort of its turn, each call of a tool with its answer and
// the plan's weekly window as the last response told it.
func readCodex(files []string) (session, error) {
	var s session
	tools := map[string]int{}
	for _, file := range files {
		data, err := os.ReadFile(file) //nolint:gosec // The bench found it by the trial's own folder.
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return s, err
		}
		main, effort := true, ""
		for line := range strings.Lines(string(data)) {
			var l struct {
				Type      string         `json:"type"`
				Timestamp time.Time      `json:"timestamp"`
				Payload   jsontext.Value `json:"payload"`
			}
			if json.Unmarshal([]byte(line), &l) != nil {
				continue
			}
			var p struct {
				Type         string         `json:"type"`
				ThreadSource string         `json:"thread_source"`
				Version      string         `json:"cli_version"`
				Effort       string         `json:"effort"`
				Response     string         `json:"response_id"`
				Model        string         `json:"model"`
				Usage        *codexUsage    `json:"usage"`
				Call         string         `json:"call_id"`
				Name         string         `json:"name"`
				Input        string         `json:"input"`
				Arguments    string         `json:"arguments"`
				Output       jsontext.Value `json:"output"`
				Began        int64          `json:"started_at_ms"`
				Item         struct {
					Type     string   `json:"type"`
					ID       string   `json:"id"`
					Command  []string `json:"command"`
					Printed  string   `json:"aggregated_output"`
					Exit     int      `json:"exit_code"`
					Duration struct {
						Secs  float64 `json:"secs"`
						Nanos float64 `json:"nanos"`
					} `json:"duration"`
				} `json:"item"`
				Limits *struct {
					Primary, Secondary *struct {
						Used    float64 `json:"used_percent"`
						Minutes int     `json:"window_minutes"`
					}
				} `json:"rate_limits"`
			}
			if json.Unmarshal(l.Payload, &p, json.MatchCaseInsensitiveNames(true)) != nil {
				continue
			}
			switch {
			case l.Type == "session_meta":
				main = p.ThreadSource == "" || p.ThreadSource == "user"
				s.Version = cmp.Or(p.Version, s.Version)
			case l.Type == "turn_context":
				effort = p.Effort
			case l.Type == "compacted", p.Type == "context_compacted":
				s.Compactions++
			case l.Type == "token_usage_record" && p.Usage != nil:
				s.Requests = append(s.Requests, request{ID: p.Response, Model: p.Model, Effort: effort, Main: main, Usage: p.Usage.usage()})
			case p.Type == "token_count" && p.Limits != nil:
				if s.Limits == nil {
					s.Limits = map[string]float64{}
				}
				for _, w := range []*struct {
					Used    float64 `json:"used_percent"`
					Minutes int     `json:"window_minutes"`
				}{p.Limits.Primary, p.Limits.Secondary} {
					if w != nil {
						s.Limits[windowName(w.Minutes)] = w.Used
					}
				}
			case p.Type == "item_completed" && p.Item.Type == "CommandExecution" && len(p.Item.Command) > 0:
				// The shell command itself, which a script of the exec tool ran.
				command := p.Item.Command[len(p.Item.Command)-1]
				printed, _ := json.Marshal(p.Item.Printed)
				s.Tools = append(s.Tools, toolUse{
					ID: p.Item.ID, Name: "shell", Input: command, Commands: []string{command}, At: time.UnixMilli(p.Began),
					Result: string(printed), Failed: p.Item.Exit != 0, Seconds: p.Item.Duration.Secs + p.Item.Duration.Nanos/1e9,
				})
			case p.Type == "custom_tool_call" || p.Type == "function_call":
				input := p.Input + p.Arguments
				tools[p.Call] = len(s.Tools)
				s.Tools = append(s.Tools, toolUse{ID: p.Call, Name: p.Name, Input: input, At: l.Timestamp})
			case p.Type == "custom_tool_call_output" || p.Type == "function_call_output":
				if at, known := tools[p.Call]; known {
					s.Tools[at].Result = string(p.Output)
				}
			}
		}
	}
	return s, nil
}

func windowName(minutes int) string {
	switch minutes {
	case 7 * 24 * 60:
		return weekWindow
	case 5 * 60:
		return "five_hour"
	}
	return strconv.Itoa(minutes) + "_minutes"
}

// weekWindow is the plan's weekly window, as Nyte names it for both harnesses.
const weekWindow = "seven_day"

// A slow is a shell command that took half a minute or more, or that the
// harness cut off at its limit. Claude Code stops waiting for a command after
// 120 s, or up to 600 when the call asks for it. Codex ends none: it answers
// after at most 30 s that the command still runs, and the agent asks again.
type slow struct {
	Command string  `json:"command"`
	Seconds float64 `json:"seconds"`
	// Engine says it ran a command of the engine.
	Engine bool   `json:"engine,omitzero"`
	Cut    string `json:"cut,omitzero"`
}

const slowSeconds = 30

func slows(tools []toolUse) []slow {
	var found []slow
	for _, t := range tools {
		if t.Name != "Bash" && t.Name != "shell" || t.Seconds < slowSeconds && t.Cut == "" {
			continue
		}
		command := t.Input
		if len(t.Commands) > 0 {
			command = t.Commands[0]
		} else {
			var input struct {
				Command string `json:"command"`
			}
			if json.Unmarshal([]byte(t.Input), &input) == nil {
				command = input.Command
			}
		}
		engine := slices.ContainsFunc(engineWords, func(word string) bool { return strings.Contains(command, "nyte "+word) })
		found = append(found, slow{Command: strings.ToValidUTF8(command[:min(len(command), 400)], ""), Seconds: t.Seconds, Engine: engine, Cut: t.Cut})
	}
	return found
}

// load is the machine's load over the last minute.
func load(ctx context.Context) float64 {
	said, err := output(ctx, "/", "/usr/sbin/sysctl", "-n", "vm.loadavg")
	fields := strings.Fields(said)
	if err != nil || len(fields) < 2 {
		return 0
	}
	of, _ := strconv.ParseFloat(fields[1], 64)
	return of
}

// quiet waits until the machine's load is under the bench's limit.
func (b bench) quiet(ctx context.Context) error {
	for told := time.Now(); b.load > 0; {
		now := load(ctx)
		if now < b.load {
			return nil
		}
		if time.Since(told) > 5*time.Minute {
			told = time.Now()
			fmt.Printf("%s  waiting: the load is %.1f, and a trial starts under %.0f\n", told.Format(time.TimeOnly), now, b.load)
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(5 * time.Second):
		}
	}
	return nil
}

// loginShell is the command a harness wraps another in, as Codex's
// /bin/zsh -lc '...'.
var loginShell = regexp.MustCompile(`(?s)^\S*/?(?:zsh|bash|sh) -l?c (.*)$`)

// unwrapped is the command a login shell was given, as the agent wrote it.
func unwrapped(command string) string {
	inner := loginShell.FindStringSubmatch(command)
	if inner == nil {
		return command
	}
	text := inner[1]
	// One word of a shell can be put together of parts quoted each their own way.
	var word strings.Builder
	for i := 0; i < len(text); i++ {
		switch c := text[i]; c {
		case '\'':
			end := strings.IndexByte(text[i+1:], '\'')
			if end < 0 {
				return command
			}
			word.WriteString(text[i+1 : i+1+end])
			i += end + 1
		case '"':
			for i++; i < len(text) && text[i] != '"'; i++ {
				if text[i] == '\\' && i+1 < len(text) && strings.IndexByte("\"\\$`", text[i+1]) >= 0 {
					i++
				}
				word.WriteByte(text[i])
			}
		case '\\':
			if i++; i < len(text) {
				word.WriteByte(text[i])
			}
		case ' ', '\n', '\t', ';', '&', '|':
			// More than the one word: not a shell that only wraps.
			return command
		default:
			word.WriteByte(c)
		}
	}
	return word.String()
}

// A price is what a million tokens cost, by the published list.
type price struct {
	input, output, read, write, write1h float64
	// over is the input from which long applies to a whole request, and 0
	// when one price holds for every length.
	over int64
	long *price
}

// prices are the standard list prices of the pilot's models on 2026-12-24, from
// https://platform.claude.com/docs/en/about-claude/pricing and
// https://platform.openai.com/docs/pricing. OpenAI's write is its price for 30
// minutes and Claude's for five, with write1h for an hour.
var prices = map[string]price{
	"claude-opus-5-6":   {input: 4, output: 20, read: 0.20, write: 5, write1h: 8},
	"claude-opus-5-5":   {input: 4, output: 20, read: 0.20, write: 5, write1h: 8},
	"claude-sonnet-5-6": {input: 2, output: 10, read: 0.10, write: 2.50, write1h: 4},
	"claude-haiku-5-5": {
		input: 0.10, output: 0.50, read: 0.01, write: 0.125, write1h: 0.20,
		over: 100_000, long: &price{input: 0.50, output: 2.50, read: 0.05, write: 0.625, write1h: 1},
	},
	"gpt-6.3-astra": {
		input: 8, output: 40, read: 0.40, write: 10, write1h: 10,
		over: 272_000, long: &price{input: 16, output: 60, read: 0.80, write: 20, write1h: 20},
	},
	"gpt-6-luna": {
		input: 0.10, output: 0.50, read: 0.01, write: 0.125, write1h: 0.125,
		over: 272_000, long: &price{input: 0.20, output: 0.75, read: 0.02, write: 0.25, write1h: 0.25},
	},
}

// datedModel is what Claude Code writes after a model's name: a date, or the
// size of its context.
var datedModel = regexp.MustCompile(`-20\d{6}|\[\w+\]$`)

// computed is the list price of a session's requests, each priced on its own,
// and false when a model has no price here. Codex
// reports no cost and Claude Code its own, so this is the one number both have.
// It is never added to a reported one.
func (s session) computed() (dollars float64, ok bool) {
	for _, r := range s.Requests {
		p, known := prices[datedModel.ReplaceAllString(r.Model, "")]
		if !known {
			return 0, false
		}
		if p.over > 0 && r.context() > p.over {
			p = *p.long
		}
		u := r.Usage
		dollars += (float64(u.Input)*p.input + float64(u.Output)*p.output + float64(u.CacheRead)*p.read +
			float64(u.CacheWrite-u.CacheWrite1h)*p.write + float64(u.CacheWrite1h)*p.write1h) / 1e6
	}
	return dollars, len(s.Requests) > 0
}

//go:build codebench

package main

import (
	"cmp"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

// A session is what a harness's own files of a trial's chat say, which the
// server's API doesn't: each request with its model, its effort and its
// tokens, and when each tool was called. The files are the ones it
// writes for the copy's folder, the main chat's and its subagents'.
type session struct {
	Requests []request
	Tools    []toolUse
	// Compactions is how often the context was summed up to go on.
	Compactions int
	// Limits is the plan's windows in percent as the last response told them,
	// which only Codex's files have.
	Limits map[string]float64
	// Version is the harness's own.
	Version string
}

// A request is one response of the model.
type request struct {
	ID     string
	Model  string
	Effort string
	// Main says it is the chat's own and not a subagent's.
	Main  bool
	Usage usage
}

// context is how much the model read to answer.
func (r request) context() int64 { return r.Usage.Input + r.Usage.CacheRead + r.Usage.CacheWrite }

// A toolUse is a tool call whole, with what it answered.
type toolUse struct {
	ID    string
	Name  string
	Input string
	// Commands are the shell commands in the input, where the tool is given
	// a script that runs several.
	Commands []string
	// Seconds is how long the call took, and Cut what the harness said when it
	// ended the command, or its own wait for it, at a limit.
	Seconds float64
	Cut     string
	At      time.Time
	Result  string
	Failed  bool
}

type sessionLine struct {
	Type      string    `json:"type"`
	Timestamp time.Time `json:"timestamp"`
	Version   string    `json:"version"`
	Sidechain bool      `json:"isSidechain"`
	Effort    string    `json:"effort"`
	Summary   bool      `json:"isCompactSummary"`
	Message   struct {
		ID      string         `json:"id"`
		Model   string         `json:"model"`
		Content jsontext.Value `json:"content"`
		Usage   *struct {
			Input      int64 `json:"input_tokens"`
			Output     int64 `json:"output_tokens"`
			CacheRead  int64 `json:"cache_read_input_tokens"`
			CacheWrite int64 `json:"cache_creation_input_tokens"`
			Written    struct {
				Hour int64 `json:"ephemeral_1h_input_tokens"`
			} `json:"cache_creation"`
		} `json:"usage"`
	} `json:"message"`
}

// cutOff is what Claude Code answers when a command meets its limit, 120 s
// unless the call asks for up to 600: it goes on in the background, or is ended.
var cutOff = regexp.MustCompile(`Command did not complete within its [^.(]*|Command timed out after [^."\\]*`)

// readSession reads the files under the folders given. A line it can't read is
// passed over: the last one can be half written while the chat goes on.
func readSession(folders []string) (session, error) {
	var (
		s     session
		files []string
	)
	for _, folder := range folders {
		err := filepath.WalkDir(folder, func(path string, entry fs.DirEntry, err error) error {
			if err == nil && !entry.IsDir() && strings.HasSuffix(path, ".jsonl") {
				files = append(files, path)
			}
			return err
		})
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			return s, err
		}
	}
	requests, tools := map[string]int{}, map[string]int{}
	for _, file := range files {
		data, err := os.ReadFile(file) //nolint:gosec // The walk found it in the trial's own folder.
		if err != nil {
			return s, err
		}
		for line := range strings.Lines(string(data)) {
			var l sessionLine
			if json.Unmarshal([]byte(line), &l) != nil {
				continue
			}
			if l.Summary {
				s.Compactions++
			}
			if l.Type != "assistant" && l.Type != "user" {
				continue
			}
			s.Version = cmp.Or(l.Version, s.Version)
			// Claude Code signs what it says itself, as an error, <synthetic>.
			if l.Type == "assistant" && l.Message.Usage != nil && l.Message.Model != "<synthetic>" {
				at, known := requests[l.Message.ID]
				if !known {
					at = len(s.Requests)
					requests[l.Message.ID] = at
					s.Requests = append(s.Requests, request{ID: l.Message.ID, Model: l.Message.Model, Effort: l.Effort, Main: !l.Sidechain})
				}
				// A response is a line for each of its blocks, and the last
				// says how much it wrote in all.
				u := l.Message.Usage
				s.Requests[at].Usage = usage{Input: u.Input, Output: max(u.Output, s.Requests[at].Usage.Output), CacheRead: u.CacheRead, CacheWrite: u.CacheWrite, CacheWrite1h: u.Written.Hour}
			}
			var blocks []struct {
				Type   string         `json:"type"`
				ID     string         `json:"id"`
				Name   string         `json:"name"`
				Input  jsontext.Value `json:"input"`
				Of     string         `json:"tool_use_id"`
				Failed bool           `json:"is_error"`
				Said   jsontext.Value `json:"content"`
			}
			if json.Unmarshal(l.Message.Content, &blocks) != nil {
				continue
			}
			for _, block := range blocks {
				switch block.Type {
				case "tool_use":
					if _, known := tools[block.ID]; !known {
						tools[block.ID] = len(s.Tools)
						s.Tools = append(s.Tools, toolUse{ID: block.ID, Name: block.Name, Input: string(block.Input), At: l.Timestamp})
					}
				case "tool_result":
					if at, known := tools[block.Of]; known {
						t := &s.Tools[at]
						t.Result, t.Failed, t.Seconds = string(block.Said), block.Failed, l.Timestamp.Sub(t.At).Seconds()
						if t.Name == "Bash" {
							t.Cut = cutOff.FindString(t.Result)
						}
					}
				}
			}
		}
	}
	return s, nil
}

// keep copies the session's files where a reader finds them after the trial.
func keep(folders []string, to string) error {
	if err := os.RemoveAll(to); err != nil {
		return err
	}
	var failed error
	for _, folder := range folders {
		err := filepath.WalkDir(folder, func(path string, entry fs.DirEntry, err error) error {
			if err != nil || entry.IsDir() {
				return err
			}
			inside, _ := filepath.Rel(filepath.Dir(folder), path)
			target := filepath.Join(to, inside)
			if err := os.MkdirAll(filepath.Dir(target), 0o700); err != nil {
				return err
			}
			from, err := os.Open(path) //nolint:gosec // The walk found it.
			if err != nil {
				return err
			}
			defer from.Close()
			into, err := os.OpenFile(target, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600) //nolint:gosec // The bench names the folder.
			if err != nil {
				return err
			}
			_, err = io.Copy(into, from)
			return errors.Join(err, into.Close())
		})
		if !errors.Is(err, os.ErrNotExist) {
			failed = errors.Join(failed, err)
		}
	}
	return failed
}

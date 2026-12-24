//go:build codebench

package main

import (
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

// A call is one tool call of a trial, kept on its record so the trial's
// measures can be counted again from it.
type call struct {
	// Name is the tool as the server names it: shell, read, edit, search and
	// find_files for Claude Code's Bash, Read, Edit, Grep and Glob.
	Name string `json:"name"`
	// Command is the command line of a call that ran one.
	Command string `json:"command,omitzero"`
	Outcome string `json:"outcome,omitzero"`
	// Output is the end of what a command that ran nyte code printed, where
	// the answer's state is.
	Output string `json:"output,omitzero"`
}

// measures are counted from a trial's tool calls.
type measures struct {
	// Steps is every tool call.
	Steps int `json:"steps"`
	// Engine is the nyte code commands run, by subcommand.
	Engine      map[string]int `json:"engine,omitzero"`
	Unavailable int            `json:"unavailable,omitzero"`
	Partial     int            `json:"partial,omitzero"`
	// Searches is grep, rg, ag, ack, find, fd and git grep at the head of a
	// pipeline, and the agent's own search and file-finding tools.
	Searches int `json:"searches,omitzero"`
	// Reads is the agent's own read tool, and cat, head, tail, less, more, bat,
	// nl and sed -n at the head of a pipeline with a file to read.
	Reads int `json:"reads,omitzero"`
	Edits int `json:"edits,omitzero"`
}

func (m measures) engineCalls() int {
	total := 0
	for _, n := range m.Engine {
		total += n
	}
	return total
}

// heads splits a shell command line into the commands that start a pipeline,
// each as its words. A command after a pipe filters what the head produced,
// so it is neither a search nor a read of its own. Here-documents are skipped.
func heads(line string) [][]string {
	var (
		found [][]string
		words []string
		word  strings.Builder
		quote byte
		tail  bool
		docs  []string
	)
	endWord := func() {
		if word.Len() > 0 {
			words = append(words, word.String())
			word.Reset()
		}
	}
	endCommand := func(piped bool) {
		endWord()
		if len(words) > 0 && !tail {
			found = append(found, words)
		}
		words, tail = nil, piped
	}
	for i := 0; i < len(line); i++ {
		c := line[i]
		switch {
		case quote != 0:
			if c == quote {
				quote = 0
			} else {
				word.WriteByte(c)
			}
		case c == '\'' || c == '"':
			quote = c
		case c == '\\' && i+1 < len(line):
			i++
			if line[i] != '\n' {
				word.WriteByte(line[i])
			}
		case c == '<' && strings.HasPrefix(line[i:], "<<") && !strings.HasPrefix(line[i:], "<<<"):
			endWord()
			rest := strings.TrimLeft(line[i+2:], "-")
			rest = strings.TrimLeft(rest, " \t")
			end := strings.IndexAny(rest, " \t\n;|&)")
			if end < 0 {
				end = len(rest)
			}
			docs = append(docs, strings.Trim(rest[:end], `'"\`))
			i = len(line) - len(rest) + end - 1
		case c == '\n':
			endCommand(false)
			for _, doc := range docs {
				at := strings.Index("\n"+line[i+1:]+"\n", "\n"+doc+"\n")
				if at < 0 {
					return found
				}
				i += at + len(doc) + 1
			}
			docs = nil
		case c == ';' || c == '(' || c == ')' || c == '{' || c == '}':
			endCommand(false)
		case c == '&':
			if word.Len() > 0 && strings.HasSuffix(word.String(), ">") {
				word.WriteByte(c)
				continue
			}
			endCommand(false)
			if strings.HasPrefix(line[i:], "&&") {
				i++
			}
		case c == '|':
			piped := !strings.HasPrefix(line[i:], "||")
			endCommand(piped)
			if !piped {
				i++
			}
		case c == ' ' || c == '\t':
			endWord()
		default:
			word.WriteByte(c)
		}
	}
	endCommand(false)
	return found
}

var assignment = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*=`)

// bare drops what stands before the command that does the work: variables
// set for it, the commands that only run another, and vt.sh.
func bare(words []string) []string {
	for len(words) > 0 {
		switch first := filepath.Base(words[0]); {
		case assignment.MatchString(words[0]), slices.Contains([]string{"sudo", "time", "command", "exec", "nohup", "env", "then", "do", "else", "if", "while", "!"}, first):
			words = words[1:]
		case first == "timeout" && len(words) > 1:
			words = words[2:]
		case (first == "sh" || first == "bash") && len(words) > 1 && filepath.Base(words[1]) == "vt.sh":
			words = words[2:]
		default:
			return words
		}
	}
	return words
}

var (
	searchers = []string{"grep", "egrep", "fgrep", "rg", "ag", "ack", "find", "fd"}
	readers   = []string{"cat", "head", "tail", "less", "more", "bat", "nl"}
)

// reads says whether a command names a file to read, past its options and
// redirections.
func reads(args []string) bool {
	for i := 0; i < len(args); i++ {
		switch arg := args[i]; {
		case arg == ">" || arg == ">>" || arg == "<" || arg == "2>":
			i++
		case strings.HasPrefix(arg, "-") || strings.ContainsAny(arg[:1], "<>") || strings.Contains(arg, ">"):
		default:
			return true
		}
	}
	return false
}

// engineSubcommand is the subcommand of a nyte code command, or "" for any
// other command.
func engineSubcommand(words []string) string {
	if len(words) < 2 || filepath.Base(words[0]) != "nyte" {
		return ""
	}
	at := slices.Index(words, "code")
	if at < 0 || slices.ContainsFunc(words[1:at], func(word string) bool { return !strings.HasPrefix(word, "-") }) {
		return ""
	}
	for _, word := range words[at+1:] {
		if !strings.HasPrefix(word, "-") {
			return word
		}
	}
	return "help"
}

// TODO(code engine): the CLI's contract for an answer's state isn't settled.
// The server's code module answers with state complete, partial or
// unavailable, and says partial and unavailable are results, not errors, so
// the exit code can't tell them apart. This reads the state from --json
// output, or from a line that starts with the state's name or with "state:" or
// "answer:". Replace it with whatever nyte code prints once it exists.
var answered = regexp.MustCompile(`"state"\s*:\s*"(partial|unavailable)"|(?mi)^\W*(?:(?:state|answer)\W+)?(partial|unavailable)\b`)

// measure counts a trial's measures from its tool calls.
func measure(calls []call) measures {
	m := measures{Steps: len(calls)}
	for _, c := range calls {
		engine := 0
		for _, words := range heads(c.Command) {
			words = bare(words)
			if len(words) == 0 {
				continue
			}
			name := filepath.Base(words[0])
			sub := engineSubcommand(words)
			switch {
			case sub != "":
				if m.Engine == nil {
					m.Engine = map[string]int{}
				}
				m.Engine[sub]++
				engine++
			case slices.Contains(searchers, name), name == "git" && slices.Contains(words[1:min(len(words), 5)], "grep"):
				m.Searches++
			case slices.Contains(readers, name) && reads(words[1:]), name == "sed" && slices.Contains(words, "-n"):
				m.Reads++
			}
		}
		for _, state := range answered.FindAllStringSubmatch(c.Output, engine) {
			if state[1]+state[2] == "partial" {
				m.Partial++
			} else {
				m.Unavailable++
			}
		}
		if c.Command != "" {
			continue
		}
		switch strings.ToLower(c.Name) {
		case "search", "find_files", "grep", "glob":
			m.Searches++
		case "read":
			m.Reads++
		case "edit":
			m.Edits++
		}
	}
	return m
}

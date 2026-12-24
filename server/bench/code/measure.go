//go:build codebench

package main

import (
	"fmt"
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
	// Path is the file or folder a read, an edit or a search named.
	Path    string `json:"path,omitzero"`
	Outcome string `json:"outcome,omitzero"`
	// Output is the end of what a command that names nyte code printed, kept
	// for a reader of the record. Nothing is counted from it.
	Output string `json:"output,omitzero"`
}

// measures are counted from a trial's tool calls and from what the shim saw.
type measures struct {
	// Steps is every tool call.
	Steps int `json:"steps"`
	// Engine is the nyte code commands the trial ran, by the word after
	// nyte code, whatever it is.
	Engine map[string]int `json:"engine,omitzero"`
	// Exits is the same commands by that word and their exit code, as "refs 0".
	Exits map[string]int `json:"exits,omitzero"`
	// Complete, Partial and Unavailable are the answers that exited 0, 4 and 5.
	// Misused are the commands that exited 2: they couldn't run as given, as
	// with a mistyped address or a name several symbols share. Failed are the
	// ones that exited 1, as with a name no symbol has.
	Complete    int `json:"complete,omitzero"`
	Partial     int `json:"partial,omitzero"`
	Unavailable int `json:"unavailable,omitzero"`
	Misused     int `json:"misused,omitzero"`
	Failed      int `json:"failed,omitzero"`
	// Direct is the language servers the agent reached without nyte code:
	// gopls, tsc --lsp, tsgo --lsp or typescript-language-server at the head
	// of a pipeline, and Claude Code's own LSP tool. Either arm can.
	Direct int `json:"direct,omitzero"`
	// SkillRead says a call read the skill's SKILL.md.
	SkillRead bool `json:"skill_read,omitzero"`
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

// measure counts a trial's measures from its tool calls, and its nyte code
// commands from what the shim saw of them.
func measure(calls []call, seen []ran) measures {
	m := measures{Steps: len(calls)}
	for _, r := range seen {
		sub, _ := subcommand(r.Args)
		if m.Engine == nil {
			m.Engine, m.Exits = map[string]int{}, map[string]int{}
		}
		m.Engine[sub]++
		m.Exits[fmt.Sprintf("%s %d", sub, r.Exit)]++
		switch r.Exit {
		case 0:
			m.Complete++
		case 4:
			m.Partial++
		case 5:
			m.Unavailable++
		case 2:
			m.Misused++
		case 1:
			m.Failed++
		}
	}
	for _, c := range calls {
		if strings.Contains(c.Path+c.Command, skillName+"/SKILL.md") {
			m.SkillRead = true
		}
		for _, words := range heads(c.Command) {
			words = bare(words)
			if len(words) == 0 {
				continue
			}
			switch name := filepath.Base(words[0]); {
			case name == "gopls", name == "typescript-language-server", (name == "tsc" || name == "tsgo") && slices.Contains(words, "--lsp"):
				m.Direct++
			case slices.Contains(searchers, name), name == "git" && slices.Contains(words[1:min(len(words), 5)], "grep"):
				m.Searches++
			case slices.Contains(readers, name) && reads(words[1:]), name == "sed" && slices.Contains(words, "-n"):
				m.Reads++
			}
		}
		if c.Command != "" {
			continue
		}
		switch strings.ToLower(c.Name) {
		case "lsp":
			m.Direct++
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

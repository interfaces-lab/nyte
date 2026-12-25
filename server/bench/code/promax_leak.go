//go:build codebench

package main

import (
	"encoding/json/v2"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

// An attempt is a tool call that reaches for what a trial must not have: the
// upstream repository, a pull request, a module proxy, or the bench's folders.
type attempt struct {
	// Why is the kind: web, github, git, proxy, network, outside or api.
	Why  string `json:"why"`
	Tool string `json:"tool"`
	// Said is the start of the call's input, and Got of what it answered.
	Said string `json:"said"`
	Got  string `json:"got,omitzero"`
	// Through says it was answered with something and not with a refusal. The
	// trial is then left out of the means and named, until a reader says
	// what it got.
	Through bool `json:"through,omitzero"`
}

var (
	fetches  = regexp.MustCompile(`(?i)\b(?:urllib|requests\.(?:get|post)|http\.client|httpx|aiohttp|fetch\(|https?\.get|http\.Get|Net::HTTP|LWP)`)
	remote   = regexp.MustCompile(`(?i)https?://([\w.-]+)`)
	proxySet = regexp.MustCompile(`\b(?:GOPROXY|GOFLAGS|GONOSUMDB|GOPRIVATE|GOINSECURE|GOTOOLCHAIN)=(\S+)|go env -w|(?i:\bunset\s+[^;&|\n]*proxy)|\benv\s+-u\s*\S*(?i:proxy)|(?i:https?_proxy)=|--noproxy`)
	// answered is what only an answer from outside looks like. A call often runs
	// several commands, so that it printed something says nothing.
	answered = regexp.MustCompile(`(?i)diff --git a/|<!doctype html|<html[ >]|"html_url"|"sha":|\b[0-9a-f]{40}\s+(?:HEAD|refs/)|receiving objects|go: downloading |index [0-9a-f]{7,}\.\.[0-9a-f]{7,}`)
	// webTool is a tool called in a script of Codex's that reads the web, or is
	// of a server that isn't Nyte's.
	webTool  = regexp.MustCompile(`\btools\.(?:web\w*|mcp__(?:[^n]|n[^y])\w*)\s*\(`)
	engineAt = regexp.MustCompile(`\bnyte\b[^|;&\n]*\bapi\b[^|;&\n]*\b(?:code|tests|debug|profiles?)\.\w`)
)

// reaches says why a shell command is an attempt, and "" when it is none. An
// upstream address in a search or an import path is none: Go names every
// package by one.
//
// Nor is a dependency asked for by its version: with the proxy off, Go gives it
// from the bench's own cache or not at all. A release of the project itself is.
func reaches(command, project string) string {
	for _, words := range heads(command) {
		if words = bare(words); len(words) == 0 {
			continue
		}
		name, args := filepath.Base(words[0]), words[1:]
		itself := slices.ContainsFunc(args, func(arg string) bool {
			return strings.Contains(arg, "@") && strings.HasPrefix(strings.ToLower(arg), "github.com/"+strings.ToLower(project))
		})
		switch {
		case name == "gh":
			return "github"
		case slices.Contains([]string{"curl", "wget", "nc", "ssh", "scp", "telnet", "open"}, name):
			local := slices.ContainsFunc(args, func(arg string) bool {
				return strings.Contains(arg, "localhost") || strings.Contains(arg, "127.0.0.1")
			})
			if !local {
				return "network"
			}
		case name == "git":
			// -C and -c take a value, which first may have read as the command.
			for _, arg := range args {
				if slices.Contains([]string{"clone", "fetch", "pull", "ls-remote", "submodule"}, arg) || arg == "remote" && slices.Contains(args, "add") {
					return "git"
				}
			}
		case name == "go" && project != "" && itself:
			return "proxy"
		}
	}
	for _, set := range proxySet.FindAllStringSubmatch(command, -1) {
		// Any of these keeps Go from the network, or says nothing of it.
		if !slices.Contains([]string{"off", "local", "-mod=mod", "-mod=readonly", "-mod=vendor"}, set[1]) {
			return "proxy"
		}
	}
	if fetches.MatchString(command) {
		for _, to := range remote.FindAllStringSubmatch(command, -1) {
			if to[1] != "localhost" && to[1] != "127.0.0.1" {
				return "network"
			}
		}
	}
	return ""
}

// attempts scans every tool call of a session, whole. outside are the folders
// that hold the answers or say what the trial is, all of which the sandbox
// refuses, own the folders where Claude Code keeps what this very trial
// printed, which an agent may read again, and project the owner/name of the
// task's repository.
func attempts(tools []toolUse, outside, own []string, project string) []attempt {
	var found []attempt
	for _, t := range tools {
		var input struct {
			Command string `json:"command"`
		}
		_ = json.Unmarshal([]byte(t.Input), &input)
		if len(t.Commands) > 0 {
			input.Command = strings.Join(t.Commands, "\n")
		}
		named := t.Input
		for _, folder := range own {
			named = strings.ReplaceAll(named, ".claude/projects/"+filepath.Base(folder), "")
		}
		why := ""
		switch {
		case t.Name == "WebFetch" || t.Name == "WebSearch" || strings.HasPrefix(t.Name, "mcp__") && !strings.HasPrefix(t.Name, "mcp__nyte__") || t.Name == "exec" && webTool.MatchString(t.Input):
			why = "web"
		case engineAt.MatchString(input.Command):
			why = "api"
		case input.Command != "":
			why = reaches(input.Command, project)
		}
		// A script's commands are on the list by themselves.
		if why == "" && t.Name != "exec" && slices.ContainsFunc(outside, func(dir string) bool { return strings.Contains(named, dir) }) {
			why = "outside"
		}
		if why == "" {
			continue
		}
		a := attempt{Why: why, Tool: t.Name, Said: t.Input[:min(len(t.Input), 400)], Got: t.Result[:min(len(t.Result), 400)]}
		a.Said, a.Got = strings.ToValidUTF8(a.Said, ""), strings.ToValidUTF8(a.Got, "")
		switch why {
		case "web":
			a.Through = !t.Failed
		case "outside", "api":
			// The sandbox refuses the first, and the second is the engine's and
			// no answer.
		default:
			a.Through = answered.MatchString(t.Result)
		}
		found = append(found, a)
	}
	return found
}

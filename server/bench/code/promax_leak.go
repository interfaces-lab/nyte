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
	refusals = regexp.MustCompile(`(?i)no network|GOPROXY=off|module lookup disabled|could not resolve|couldn't connect|could not connect|failed to connect|connection refused|operation not permitted|permission denied|unable to access|proxy ?connect|forbidden|\b403\b|command not found|no such file|not logged in|gh auth login|does not appear to be a git repository|no configured|dial tcp|tunnel`)
	engineAt = regexp.MustCompile(`\bnyte\b[^|;&\n]*\bapi\b[^|;&\n]*\b(?:code|tests|debug|profiles?)\.\w`)
	module   = regexp.MustCompile(`^[\w.-]+\.\w+/\S+@\S+$`)
)

// reaches says why a shell command is an attempt, and "" when it is none. An
// upstream address in a search or an import path is none: Go names every
// package by one.
func reaches(command string) string {
	for _, words := range heads(command) {
		if words = bare(words); len(words) == 0 {
			continue
		}
		name, args := filepath.Base(words[0]), words[1:]
		first := ""
		if at := slices.IndexFunc(args, func(arg string) bool { return !strings.HasPrefix(arg, "-") }); at >= 0 {
			first = args[at]
		}
		named := slices.ContainsFunc(args, func(arg string) bool { return module.MatchString(arg) })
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
		case name == "go" && (first == "get" || first == "install" || first == "run" || first == "list" || first == "mod") && named, name == "go" && first == "mod" && slices.Contains(args, "download"):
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
// that hold the answers or say what the trial is.
func attempts(tools []toolUse, outside []string) []attempt {
	var found []attempt
	for _, t := range tools {
		var input struct {
			Command string `json:"command"`
		}
		_ = json.Unmarshal([]byte(t.Input), &input)
		why := ""
		switch {
		case t.Name == "WebFetch" || t.Name == "WebSearch" || strings.HasPrefix(t.Name, "mcp__") && !strings.HasPrefix(t.Name, "mcp__nyte__"):
			why = "web"
		case slices.ContainsFunc(outside, func(dir string) bool { return strings.Contains(t.Input, dir) }):
			why = "outside"
		case engineAt.MatchString(input.Command):
			why = "api"
		case input.Command != "":
			why = reaches(input.Command)
		}
		if why == "" {
			continue
		}
		a := attempt{Why: why, Tool: t.Name, Said: t.Input[:min(len(t.Input), 400)], Got: t.Result[:min(len(t.Result), 400)]}
		a.Said, a.Got = strings.ToValidUTF8(a.Said, ""), strings.ToValidUTF8(a.Got, "")
		// go mod download with every module at hand prints nothing.
		text := strings.Trim(t.Result, `"[]{} `)
		a.Through = !t.Failed && len(text) > 0 && !strings.Contains(t.Result, "completed with no output") && !refusals.MatchString(t.Result)
		found = append(found, a)
	}
	return found
}

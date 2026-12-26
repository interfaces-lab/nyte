package imports

import (
	"bufio"
	"bytes"
	"cmp"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/klauspost/compress/zstd"
)

// The harness providers, as models.watch names them.
const (
	claudeCode = "claude-code"
	codex      = "codex-cli"
)

const (
	headBytes  = 512 << 10
	headLines  = 400
	tailBytes  = 256 << 10
	titleRunes = 60
	readers    = 8
)

type key struct {
	provider string
	id       string
}

// session is a session file on disk and, once read, what it says of itself.
type session struct {
	key
	path    string
	updated time.Time
	folder  string
	title   string
	// left says why the session is no chat to bring in, such as a run of
	// claude -p; it is empty for one that is.
	left string
}

// files lists the session files of Claude Code and Codex in their homes, those
// wanted when wanted is set, and those that changed since since.
func files(claudeHome, codexHome string, since time.Time, wanted map[key]bool) []session {
	var all []session

	projects := filepath.Join(claudeHome, "projects")
	folders, _ := os.ReadDir(projects)
	for _, folder := range folders {
		if !folder.IsDir() {
			continue
		}
		dir := filepath.Join(projects, folder.Name())
		entries, _ := os.ReadDir(dir)
		for _, entry := range entries {
			id, ok := strings.CutSuffix(entry.Name(), ".jsonl")
			if !ok || entry.IsDir() || !uuidLike(id) {
				continue
			}
			k := key{claudeCode, id}
			if wanted != nil && !wanted[k] {
				continue
			}
			info, err := entry.Info()
			if err != nil || info.ModTime().Before(since) {
				continue
			}
			all = append(all, session{key: k, path: filepath.Join(dir, entry.Name()), updated: info.ModTime()})
		}
	}

	newest := map[string]int{}
	for _, root := range []string{filepath.Join(codexHome, "sessions"), filepath.Join(codexHome, "archived_sessions")} {
		_ = filepath.WalkDir(root, func(path string, entry fs.DirEntry, err error) error {
			if err != nil || entry.IsDir() {
				return nil
			}
			// A rollout is named rollout-2026-01-02T03-04-05-<id>.jsonl, and .jsonl.zst once cold.
			core, rollout := strings.CutPrefix(strings.TrimSuffix(entry.Name(), ".zst"), "rollout-")
			core, jsonl := strings.CutSuffix(core, ".jsonl")
			if !rollout || !jsonl || len(core) < 20 {
				return nil
			}
			id, _, _ := strings.Cut(core[20:], "_")
			k := key{codex, id}
			if !uuidLike(id) || wanted != nil && !wanted[k] {
				return nil
			}
			info, err := entry.Info()
			if err != nil || info.ModTime().Before(since) {
				return nil
			}
			if at, seen := newest[id]; seen {
				if all[at].updated.Before(info.ModTime()) {
					all[at] = session{key: k, path: path, updated: info.ModTime()}
				}
				return nil
			}
			newest[id] = len(all)
			all = append(all, session{key: k, path: path, updated: info.ModTime()})
			return nil
		})
	}
	return all
}

func uuidLike(id string) bool {
	return len(id) == 36 && strings.Count(id, "-") == 4
}

type claudeRecord struct {
	Type             string `json:"type"`
	CWD              string `json:"cwd"`
	IsSidechain      bool   `json:"isSidechain"`
	IsMeta           bool   `json:"isMeta"`
	IsCompactSummary bool   `json:"isCompactSummary"`
	Entrypoint       string `json:"entrypoint"`
	CustomTitle      string `json:"customTitle"`
	AITitle          string `json:"aiTitle"`
	Summary          string `json:"summary"`
	Message          struct {
		Content jsontext.Value `json:"content"`
	} `json:"message"`
}

// readClaude reads a Claude Code session from the head of its file, which says
// where it ran, how it was started and what was asked first, and from its tail,
// where Claude Code keeps the title it was given.
func readClaude(read *session) {
	f, err := os.Open(read.path)
	if err != nil {
		read.left = "its file can't be read"
		return
	}
	defer f.Close()

	var prompt, command string
	head := bufio.NewReaderSize(f, 64<<10)
	for lines, taken := 0, 0; lines < headLines && taken < headBytes && read.left == "" && (read.folder == "" || prompt == ""); lines++ {
		line, err := head.ReadBytes('\n')
		taken += len(line)
		var record claudeRecord
		if json.Unmarshal(line, &record) == nil {
			switch {
			case record.IsSidechain:
				read.left = "it is a subagent's session"
			case strings.HasPrefix(record.Entrypoint, "sdk-"):
				read.left = "it is a run of claude -p or the Agent SDK, not a chat"
			}
			if read.folder == "" {
				read.folder = record.CWD
			}
			if record.Type == "user" && !record.IsMeta && !record.IsCompactSummary {
				said, slash := claudePrompt(record.Message.Content)
				if slash && command == "" {
					command = said
				} else if !slash && prompt == "" {
					prompt = said
				}
			}
		}
		if err != nil {
			break
		}
	}

	var titles claudeRecord
	if info, err := f.Stat(); err == nil {
		start := max(0, info.Size()-tailBytes)
		tail := make([]byte, info.Size()-start)
		if n, _ := f.ReadAt(tail, start); n == len(tail) {
			if start > 0 {
				_, tail, _ = bytes.Cut(tail, []byte("\n"))
			}
			for line := range bytes.SplitSeq(tail, []byte("\n")) {
				if !bytes.Contains(line, []byte(`-title"`)) && !bytes.Contains(line, []byte(`"summary"`)) {
					continue
				}
				var record claudeRecord
				if json.Unmarshal(line, &record) != nil {
					continue
				}
				titles.CustomTitle = cmp.Or(record.CustomTitle, titles.CustomTitle)
				titles.AITitle = cmp.Or(record.AITitle, titles.AITitle)
				if record.Type == "summary" {
					titles.Summary = cmp.Or(record.Summary, titles.Summary)
				}
			}
		}
	}

	read.title = shortTitle(cmp.Or(titles.CustomTitle, titles.AITitle, titles.Summary, prompt, command))
	switch {
	case read.left != "":
	case read.folder == "":
		read.left = "its file doesn't say which folder it ran in"
	case prompt == "" && command == "":
		read.left = "nobody wrote in it"
	}
}

var (
	systemReminder = regexp.MustCompile(`(?s)<system-reminder>.*?</system-reminder>`)
	commandName    = regexp.MustCompile(`(?s)<command-name>(.*?)</command-name>`)
	commandArgs    = regexp.MustCompile(`(?s)<command-args>(.*?)</command-args>`)
	bashInput      = regexp.MustCompile(`(?s)^<bash-input>(.*?)</bash-input>`)
)

// claudePrompt reads what the owner wrote in a user record of Claude Code: the
// text, or a slash command as they typed it, which slash says. It is empty for
// a tool's result and for what Claude Code wrote there itself, such as a
// command's output or a note that the owner interrupted.
func claudePrompt(content jsontext.Value) (said string, slash bool) {
	var text string
	if json.Unmarshal(content, &text) != nil {
		var blocks []struct {
			Type string `json:"type"`
			Text string `json:"text"`
		}
		if json.Unmarshal(content, &blocks) != nil {
			return "", false
		}
		var texts []string
		for _, block := range blocks {
			switch block.Type {
			case "tool_result":
				return "", false
			case "text":
				texts = append(texts, block.Text)
			}
		}
		text = strings.Join(texts, "\n\n")
	}
	text = strings.TrimSpace(systemReminder.ReplaceAllString(text, ""))
	if name := commandName.FindStringSubmatch(text); name != nil {
		said = strings.TrimSpace(name[1])
		if args := commandArgs.FindStringSubmatch(text); len(args) > 1 && strings.TrimSpace(args[1]) != "" {
			said += " " + strings.TrimSpace(args[1])
		}
		return said, true
	}
	if input := bashInput.FindStringSubmatch(text); input != nil {
		return "!" + strings.TrimSpace(input[1]), false
	}
	for _, own := range []string{"<local-command-", "<bash-stdout", "<bash-stderr", "[Request interrupted", "<command-message>", "<task-notification>"} {
		if strings.HasPrefix(text, own) {
			return "", false
		}
	}
	return text, false
}

type codexLine struct {
	Type    string `json:"type"`
	Payload struct {
		Type       string         `json:"type"`
		ID         string         `json:"id"`
		CWD        string         `json:"cwd"`
		Originator string         `json:"originator"`
		Source     jsontext.Value `json:"source"`
		Message    string         `json:"message"`
		Item       struct {
			Type    string `json:"type"`
			Content []struct {
				Type string `json:"type"`
				Text string `json:"text"`
			} `json:"content"`
		} `json:"item"`
	} `json:"payload"`
}

// readCodex reads a Codex session from the head of its rollout: the session's
// meta, which says where it ran and what started it, and its first message, a
// UserMessage item Codex completed, or in an older rollout a user_message event.
func readCodex(read *session, names map[string]string) {
	f, err := os.Open(read.path)
	if err != nil {
		read.left = "its file can't be read"
		return
	}
	defer f.Close()
	var from io.Reader = f
	if strings.HasSuffix(read.path, ".zst") {
		decoder, err := zstd.NewReader(f)
		if err != nil {
			read.left = "its file can't be read"
			return
		}
		defer decoder.Close()
		from = decoder
	}

	var prompt string
	meta := false
	head := bufio.NewReaderSize(from, 64<<10)
	for lines, taken := 0, 0; lines < headLines && taken < headBytes && prompt == ""; lines++ {
		line, err := head.ReadBytes('\n')
		taken += len(line)
		if !meta || bytes.Contains(line, []byte(`"user_message"`)) || bytes.Contains(line, []byte(`"UserMessage"`)) {
			var record codexLine
			if json.Unmarshal(line, &record) == nil {
				switch {
				case record.Type == "session_meta" && !meta:
					meta = true
					read.folder = record.Payload.CWD
					var started string
					switch source := record.Payload.Source; {
					case record.Payload.Originator == "nyte":
						read.left = "Nyte's engine ran it"
					case json.Unmarshal(source, &started) != nil && len(source) > 0:
						read.left = "it is a subagent's thread"
					case started == "exec":
						read.left = "it is a run of codex exec, not a chat"
					case started == "mcp":
						read.left = "Codex ran it as an MCP server for another agent"
					}
				case record.Type == "event_msg" && record.Payload.Type == "user_message":
					prompt = strings.TrimSpace(record.Payload.Message)
				case record.Type == "event_msg" && record.Payload.Type == "item_completed" && record.Payload.Item.Type == "UserMessage":
					var texts []string
					for _, part := range record.Payload.Item.Content {
						texts = append(texts, part.Text)
					}
					prompt = strings.TrimSpace(strings.Join(texts, "\n"))
				}
			}
		}
		if err != nil {
			break
		}
	}

	read.title = shortTitle(cmp.Or(names[read.id], prompt))
	switch {
	case read.left != "":
	case !meta || read.folder == "":
		read.left = "its rollout doesn't say which folder it ran in"
	case prompt == "":
		read.left = "nobody wrote in it"
	}
}

func shortTitle(text string) string {
	line, _, _ := strings.Cut(strings.TrimSpace(text), "\n")
	line = strings.Join(strings.Fields(line), " ")
	if utf8.RuneCountInString(line) > titleRunes {
		return strings.TrimSpace(string([]rune(line)[:titleRunes])) + "…"
	}
	return line
}

// unfit says why Nyte can't go on in a session that ran in folder: the folder is
// gone, or it is temporary, as the system's temporary folder and Nyte's handoff
// folders in it are. It is empty for a folder Nyte can go on in.
func unfit(folder string) string {
	if info, err := os.Stat(folder); err != nil || !info.IsDir() {
		return "its folder is gone"
	}
	if slices.ContainsFunc(strings.Split(folder, string(filepath.Separator)), func(part string) bool { return strings.HasPrefix(part, "nyte-handoff-") }) {
		return "it ran in a folder Nyte made to hand a chat over"
	}
	roots := []string{os.TempDir()}
	if runtime.GOOS == "darwin" {
		roots = append(roots, "/tmp")
	}
	resolved, _ := filepath.EvalSymlinks(folder)
	for _, root := range roots {
		resolvedRoot, _ := filepath.EvalSymlinks(root)
		for _, root := range []string{root, resolvedRoot} {
			for _, path := range []string{folder, resolved} {
				if rel, err := filepath.Rel(root, path); root != "" && err == nil && rel != ".." && !strings.HasPrefix(rel, "../") {
					return "it ran in a temporary folder"
				}
			}
		}
	}
	return ""
}

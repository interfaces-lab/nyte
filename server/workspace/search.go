package workspace

import (
	"bufio"
	"bytes"
	"cmp"
	"context"
	bin "encoding/binary"
	"encoding/json/v2"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"unicode"
	"unicode/utf16"
	"unicode/utf8"

	"github.com/interfaces-lab/nyte/server/api"
)

const (
	searchDefault = 2000
	lineLimit     = 1000
)

var (
	searchReaders = sync.Pool{New: func() any { return bufio.NewReaderSize(nil, 64<<10) }}
	jsonEscapes   = [256]byte{'"': '"', '\\': '\\', '/': '/', 'b': '\b', 'f': '\f', 'n': '\n', 'r': '\r', 't': '\t'}
	rgLookup      struct {
		mu      sync.Mutex
		checked bool
		pathEnv string
		bin     string
	}
)

type searchParams struct {
	folderParams
	Query         string   `json:"query"`
	Regex         bool     `json:"regex,omitzero"`
	CaseSensitive bool     `json:"case_sensitive,omitzero"`
	WholeWord     bool     `json:"whole_word,omitzero"`
	Include       []string `json:"include,omitzero"`
	Exclude       []string `json:"exclude,omitzero"`
	Limit         uint     `json:"limit,omitzero"`
}

type Found struct {
	api.Object
	Path    string  `json:"path"`
	Matches []Match `json:"matches"`
}

type Match struct {
	Line   int    `json:"line"`
	Column int    `json:"column"`
	Length int    `json:"length"`
	Text   string `json:"text"`
}

type searched struct {
	api.Object
	Truncated bool `json:"truncated,omitzero"`
}

type searchLineParser func([]byte) (path []byte, match Match, text []byte, ok bool)

func lookRG() (string, bool) {
	env := os.Getenv("PATH")
	rgLookup.mu.Lock()
	defer rgLookup.mu.Unlock()
	if !rgLookup.checked || rgLookup.pathEnv != env {
		rgLookup.checked, rgLookup.pathEnv = true, env
		rgLookup.bin, _ = exec.LookPath("rg")
	}
	return rgLookup.bin, rgLookup.bin != ""
}

func (w *Workspace) search(ctx context.Context, _ api.Owner, p searchParams, emit func(Found) error) (searched, error) {
	root, err := rooted(p.Folder)
	if err != nil {
		return searched{}, err
	}
	_ = root.Close()
	if p.Query == "" {
		return searched{}, &api.Error{Code: api.CodeBadRequest, Message: "query is empty"}
	}
	var flags []string
	if !p.Regex {
		flags = append(flags, "--fixed-strings")
	}
	if !p.CaseSensitive {
		flags = append(flags, "--ignore-case")
	}
	if p.WholeWord {
		flags = append(flags, "--word-regexp")
	}
	var (
		tool  string
		args  []string
		parse searchLineParser
	)
	if bin, ok := lookRG(); ok {
		tool = bin
		args = append([]string{"--json", "--no-config", "--hidden", "--glob=!.git"}, flags...)
		if p.CaseSensitive {
			args = append(args, "--case-sensitive")
		}
		for _, glob := range p.Include {
			args = append(args, "--glob="+glob)
		}
		for _, glob := range p.Exclude {
			args = append(args, "--glob=!"+glob)
		}
		args = append(args, "--regexp="+p.Query, "./")
		parse = new(rgParser).parse
	} else {
		if tool, err = userGit(); err != nil {
			return searched{}, err
		}
		args = append([]string{"-c", "grep.fallbackToNoIndex=true", "grep", "--no-index", "--exclude-standard", "--no-color", "-I", "-z", "--line-number", "--column"}, flags...)
		if p.Regex {
			args = append(args, "--extended-regexp")
		}
		args = append(args, "-e", p.Query, "--")
		anywhere := func(glob string) string {
			if strings.Contains(glob, "/") {
				return glob
			}
			return "**/" + glob
		}
		for _, glob := range p.Include {
			args = append(args, ":(glob)"+anywhere(glob))
		}
		if len(p.Include) == 0 {
			args = append(args, ".")
		}
		for _, glob := range p.Exclude {
			args = append(args, ":(glob,exclude)"+anywhere(glob))
		}
		queryLen := 0
		if !p.Regex {
			queryLen = units(p.Query)
		}
		parse = func(line []byte) ([]byte, Match, []byte, bool) {
			path, rest, ok1 := bytes.Cut(line, []byte{0})
			numB, rest, ok2 := bytes.Cut(rest, []byte{0})
			colB, text, ok3 := bytes.Cut(rest, []byte{0})
			if !ok1 || !ok2 || !ok3 || !utf8.Valid(text) {
				return nil, Match{}, nil, false
			}
			n := (&lineScan{b: numB, ok: true}).num()
			col := (&lineScan{b: colB, ok: true}).num()
			return path, Match{Line: n, Column: 1 + unitsBytes(text[:min(max(col-1, 0), len(text))]), Length: queryLen}, shownBytes(text), true
		}
	}
	runCtx, stop := context.WithCancel(ctx)
	defer stop()
	cmd := exec.CommandContext(runCtx, tool, args...) //nolint:gosec // G204: the query goes in as one argument that can't be read as an option.
	cmd.Dir = filepath.Clean(p.Folder)
	var said bytes.Buffer
	cmd.Stderr = &said
	out, err := cmd.StdoutPipe()
	if err != nil {
		return searched{}, err
	}
	if startErr := cmd.Start(); startErr != nil {
		return searched{}, startErr
	}
	result, err := scanSearch(out, cmp.Or(p.Limit, searchDefault), parse, emit)
	stop()
	waited := cmd.Wait()
	if err != nil {
		return searched{}, err
	}
	if exit, ok := errors.AsType[*exec.ExitError](waited); ok && exit.ExitCode() > 1 && !result.Truncated && ctx.Err() == nil {
		return searched{}, &api.Error{Code: api.CodeBadRequest, Message: strings.TrimSpace(said.String())}
	}
	return result, nil
}

func scanSearch(out io.Reader, limit uint, parse searchLineParser, emit func(Found) error) (searched, error) {
	type textSpan struct{ start, end int }
	var (
		result     searched
		filePath   string
		matchesBuf []Match
		textBuf    []byte
		spans      []textSpan
		overflow   []byte
		count      uint
		err        error
	)
	flush := func() error {
		if len(matchesBuf) == 0 {
			return nil
		}
		all := string(textBuf)
		sent := make([]Match, len(matchesBuf))
		copy(sent, matchesBuf)
		for i, sp := range spans {
			sent[i].Text = all[sp.start:sp.end]
		}
		matchesBuf, textBuf, spans = matchesBuf[:0], textBuf[:0], spans[:0]
		return emit(Found{Path: filePath, Matches: sent})
	}
	lines, _ := searchReaders.Get().(*bufio.Reader)
	lines.Reset(out)
	defer func() {
		lines.Reset(nil)
		searchReaders.Put(lines)
	}()
	for err == nil && !result.Truncated {
		var line []byte
		line, err = lines.ReadSlice('\n')
		if errors.Is(err, bufio.ErrBufferFull) {
			overflow = append(overflow[:0], line...)
			for errors.Is(err, bufio.ErrBufferFull) {
				line, err = lines.ReadSlice('\n')
				overflow = append(overflow, line...)
			}
			line = overflow
		}
		if len(line) == 0 {
			continue
		}
		path, found, text, ok := parse(line)
		if !ok {
			continue
		}
		path = bytes.TrimPrefix(path, []byte("./"))
		if len(path) > 0 && string(path) != filePath {
			if err = flush(); err != nil {
				break
			}
			filePath = string(path)
		}
		if count++; count > limit {
			result.Truncated = true
			break
		}
		start := len(textBuf)
		textBuf = append(textBuf, text...)
		spans = append(spans, textSpan{start, len(textBuf)})
		matchesBuf = append(matchesBuf, found)
	}
	if err != nil && !errors.Is(err, io.EOF) {
		return searched{}, err
	}
	return result, flush()
}

type rgParser struct {
	pathBuf, textBuf []byte
}

type lineScan struct {
	b  []byte
	ok bool
}

func (s *lineScan) prefix(p string) {
	if s.ok {
		s.b, s.ok = bytes.CutPrefix(s.b, []byte(p))
	}
}

func (s *lineScan) str() []byte {
	if !s.ok {
		return nil
	}
	for off := 0; ; {
		q := bytes.IndexByte(s.b[off:], '"')
		if q < 0 {
			s.ok = false
			return nil
		}
		pos := off + q
		bs := 0
		for pos-1-bs >= 0 && s.b[pos-1-bs] == '\\' {
			bs++
		}
		if bs%2 == 0 {
			raw := s.b[:pos]
			s.b = s.b[pos+1:]
			return raw
		}
		off = pos + 1
	}
}

func (s *lineScan) num() int {
	if !s.ok {
		return 0
	}
	i, v := 0, 0
	for i < len(s.b) && s.b[i] >= '0' && s.b[i] <= '9' {
		v = v*10 + int(s.b[i]-'0')
		i++
	}
	s.b, s.ok = s.b[i:], i > 0
	return v
}

func (p *rgParser) parse(line []byte) ([]byte, Match, []byte, bool) {
	rest, ok := bytes.CutPrefix(line, []byte(`{"type":"match","data":{"path":{"text":"`))
	if !ok {
		if !bytes.Contains(line, []byte(`"type":"match"`)) {
			return nil, Match{}, nil, false
		}
		return p.parseFallback(line)
	}
	s := lineScan{b: rest, ok: true}
	rawPath := s.str()
	s.prefix(`},"lines":{"text":"`)
	rawLine := s.str()
	s.prefix(`},"line_number":`)
	lineNum := s.num()
	s.prefix(`,"absolute_offset":`)
	s.num()
	s.prefix(`,"submatches":[{"match":{"text":"`)
	s.str()
	s.prefix(`},"start":`)
	start := s.num()
	s.prefix(`,"end":`)
	end := s.num()
	if !s.ok || len(s.b) == 0 || s.b[0] != '}' {
		return p.parseFallback(line)
	}
	if len(rawLine) == 0 {
		return nil, Match{}, nil, false
	}
	path := rawPath
	if bytes.IndexByte(rawPath, '\\') >= 0 {
		if path, ok = unescapeJSON(rawPath, p.pathBuf[:0]); !ok {
			return p.parseFallback(line)
		}
		p.pathBuf = path
	}
	var full []byte
	switch slash := bytes.IndexByte(rawLine, '\\'); {
	case slash < 0:
		full = rawLine
	case slash == len(rawLine)-2 && rawLine[slash+1] == 'n' && end <= slash:
		full = rawLine[:slash]
	default:
		if full, ok = unescapeJSON(rawLine, p.textBuf[:0]); !ok {
			return p.parseFallback(line)
		}
		p.textBuf = full
	}
	if start < 0 || start > end || end > len(full) {
		return nil, Match{}, nil, false
	}
	return path, Match{Line: lineNum, Column: 1 + unitsBytes(full[:start]), Length: unitsBytes(full[start:end])}, shownBytes(full), true
}

func (p *rgParser) parseFallback(line []byte) ([]byte, Match, []byte, bool) {
	var m struct {
		Type string
		Data struct {
			Path, Lines struct{ Text string }
			LineNumber  int `json:"line_number"`
			Submatches  []struct{ Start, End int }
		}
	}
	if json.Unmarshal(line, &m, json.MatchCaseInsensitiveNames(true)) != nil || m.Type != "match" || len(m.Data.Submatches) == 0 || m.Data.Lines.Text == "" {
		return nil, Match{}, nil, false
	}
	text, first := m.Data.Lines.Text, m.Data.Submatches[0]
	if first.Start < 0 || first.Start > first.End || first.End > len(text) {
		return nil, Match{}, nil, false
	}
	p.pathBuf = append(p.pathBuf[:0], m.Data.Path.Text...)
	p.textBuf = append(p.textBuf[:0], text...)
	return p.pathBuf, Match{Line: m.Data.LineNumber, Column: 1 + units(text[:first.Start]), Length: units(text[first.Start:first.End])}, shownBytes(p.textBuf), true
}

func unescapeJSON(raw, dst []byte) ([]byte, bool) {
	for len(raw) > 0 {
		slash := bytes.IndexByte(raw, '\\')
		if slash < 0 {
			return append(dst, raw...), true
		}
		dst, raw = append(dst, raw[:slash]...), raw[slash+1:]
		if len(raw) == 0 {
			return nil, false
		}
		ch := raw[0]
		raw = raw[1:]
		if esc := jsonEscapes[ch]; esc != 0 {
			dst = append(dst, esc)
			continue
		}
		if ch != 'u' || len(raw) < 4 {
			return nil, false
		}
		v, err := strconv.ParseUint(string(raw[:4]), 16, 16)
		if err != nil {
			return nil, false
		}
		r := rune(v)
		raw = raw[4:]
		if utf16.IsSurrogate(r) && len(raw) >= 6 && raw[0] == '\\' && raw[1] == 'u' {
			if v2, err2 := strconv.ParseUint(string(raw[2:6]), 16, 16); err2 == nil {
				if combined := utf16.DecodeRune(r, rune(v2)); combined != unicode.ReplacementChar {
					r, raw = combined, raw[6:]
				}
			}
		}
		dst = utf8.AppendRune(dst, r)
	}
	return dst, true
}

func units(text string) int {
	for i := range len(text) {
		if text[i] >= utf8.RuneSelf {
			count := i
			for _, r := range text[i:] {
				count++
				if r > 0xFFFF {
					count++
				}
			}
			return count
		}
	}
	return len(text)
}

func unitsBytes(b []byte) int {
	i := 0
	for ; i+8 <= len(b); i += 8 {
		if bin.LittleEndian.Uint64(b[i:])&0x8080808080808080 != 0 {
			break
		}
	}
	for ; i < len(b); i++ {
		if b[i] >= utf8.RuneSelf {
			count := i
			for rest := b[i:]; len(rest) > 0; {
				r, size := utf8.DecodeRune(rest)
				count++
				if r > 0xFFFF {
					count++
				}
				rest = rest[size:]
			}
			return count
		}
	}
	return len(b)
}

func shownBytes(line []byte) []byte {
	line = bytes.TrimRight(line, "\r\n")
	if len(line) <= lineLimit {
		return line
	}
	cut := lineLimit
	for cut > 0 && !utf8.RuneStart(line[cut]) {
		cut--
	}
	return line[:cut]
}

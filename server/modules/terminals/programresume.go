package terminals

import (
	"bytes"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unicode"
	"unicode/utf8"

	"golang.org/x/sys/unix"

	"github.com/interfaces-lab/nyte/server/internal/procinfo"
	"github.com/interfaces-lab/nyte/server/store"
)

// The terminal side of the Program Resume Protocol, OSC 7577, revision 0.6:
// https://www.superlogical.com/rex/docs/build/program-resume. A program that
// knows the token the terminal gave it says how to start it again. After a
// crash the server runs that command in place of the guess it would have
// made from the program's arguments.

// TokenVariable is the environment variable that gives a terminal's first
// process the token its reports prove they know.
const TokenVariable = "OSC7577_TOKEN" //nolint:gosec // The variable's name, not a token.

// resumeWindow is how far a report's time may be from the server's.
const resumeWindow = 60 * time.Second

// resumePair matches one key=value pair of a report.
var resumePair = regexp.MustCompile(`^([a-z]+)=([A-Za-z0-9_.,+/=-]*)$`)

// resumeKeys are the keys this terminal implements, which need may name.
var resumeKeys = []string{"pid", "time", "mac", "argv", "cwd", "clear", "need"}

// resumeReport is a report whose mac and time held.
type resumeReport struct {
	pid  int
	time int64
	// rejected says why the report is refused. Its owner's record goes.
	rejected string
	clear    bool
	argv     []string
	cwd      string
}

// readResume checks the body of an OSC 7577 sequence after "7577;" against
// token, which is never empty, at now. A report whose mac or time doesn't
// hold is false: nobody knows who sent it, so it changes nothing.
func readResume(body []byte, token string, now time.Time) (resumeReport, bool) {
	pairs, mac, _ := bytes.CutLast(body, []byte(":mac="))
	signed := sha256.Sum256(slices.Concat(pairs, []byte(":"), []byte(token)))
	given, _ := hex.DecodeString(string(mac))

	if subtle.ConstantTimeCompare(signed[:], given) != 1 {
		return resumeReport{}, false
	}

	values := map[string]string{}
	malformed := ""

	for pair := range strings.SplitSeq(string(pairs), ":") {
		match := resumePair.FindStringSubmatch(pair)

		if match == nil {
			malformed = fmt.Sprintf("the pair %q is malformed", pair)

			continue
		}

		if _, seen := values[match[1]]; seen {
			malformed = fmt.Sprintf("the key %s repeats", match[1])
		}

		values[match[1]] = match[2]
	}

	at, err := strconv.ParseInt(values["time"], 10, 64)
	if err != nil || now.Sub(time.Unix(at, 0)).Abs() > resumeWindow {
		return resumeReport{}, false
	}

	// A pid that isn't a number is 0, which owns nothing.
	pid, _ := strconv.ParseUint(values["pid"], 10, 31)
	report := resumeReport{time: at, pid: int(pid)}

	report.rejected = malformed
	if report.rejected == "" {
		report.rejected = report.fill(values)
	}

	return report, true
}

// fill reads the command or clear of a report, and says why it is refused
// if it is.
func (r *resumeReport) fill(values map[string]string) string {
	if need, ok := values["need"]; ok {
		for key := range strings.SplitSeq(need, ",") {
			if !slices.Contains(resumeKeys, key) {
				return fmt.Sprintf("it needs the key %s, which this terminal doesn't implement", key)
			}
		}
	}

	argv, hasArgv := values["argv"]
	clearing, hasClear := values["clear"]

	switch {
	case hasArgv == hasClear:
		return "a report has exactly one of argv and clear"
	case hasClear:
		if clearing != "1" {
			return "clear is not 1"
		}

		r.clear = true

		return ""
	}

	for i, element := range strings.Split(argv, ",") {
		text, ok := decodeText(element)
		if !ok {
			return fmt.Sprintf("argument %d doesn't decode to one line of UTF-8", i+1)
		}

		r.argv = append(r.argv, text)
	}

	if program := r.argv[0]; !filepath.IsAbs(program) && (program == "" || strings.HasPrefix(program, "-") || strings.ContainsAny(program, `/\`)) {
		return fmt.Sprintf("the program %q is neither a bare command name nor an absolute path", program)
	}

	if encoded, ok := values["cwd"]; ok {
		cwd, ok := decodeText(encoded)
		if !ok || !filepath.IsAbs(cwd) {
			return "cwd is not an absolute path"
		}

		r.cwd = cwd
	}

	return ""
}

// decodeText decodes a base64 value, as both protocols send text: UTF-8
// with no control character, its padding right if it has any.
func decodeText(encoded string) (string, bool) {
	unpadded := strings.TrimRight(encoded, "=")

	raw, err := base64.RawStdEncoding.DecodeString(unpadded)
	if err != nil || unpadded != encoded && base64.StdEncoding.EncodedLen(len(raw)) != len(encoded) {
		return "", false
	}

	text := string(raw)

	return text, utf8.ValidString(text) && !strings.ContainsFunc(text, unicode.IsControl)
}

// resumeOwner is the resume command a process reported, while it runs in
// the terminal.
type resumeOwner struct {
	pid     int
	started time.Time
	argv    []string
	dir     string
	// time is the time of the last report taken for the process.
	time int64
}

// ResumeArg is the argument the server's executable takes, before the file
// that holds a resumed command, to run that command in a shell's
// environment.
const ResumeArg = "__nyte-resume"

// Resumed runs the command in the file a relaunched terminal names, when
// args are ResumeArg and the file: it reads the file, removes it, and becomes
// the command, which PATH as the shell's startup files left it finds. Each
// argument reaches the program as it was reported, never through a shell. It
// says whether args asked for it, and returns only when the command couldn't
// start.
func Resumed(args []string) (bool, error) {
	if len(args) != 2 || args[0] != ResumeArg {
		return false, nil
	}

	saved, err := os.ReadFile(args[1])
	if err != nil {
		return true, err
	}

	_ = os.Remove(args[1])

	argv := strings.Split(string(saved), "\x00")

	program, err := exec.LookPath(argv[0])
	if err != nil {
		return true, err
	}

	return true, syscall.Exec(program, argv, os.Environ()) //nolint:gosec // Running the command the owner's program reported is what resuming is.
}

// takeResumes checks the OSC 7577 reports term's program sent, and keeps
// the commands of those it accepts.
func (t *Terminals) takeResumes(term *terminal, bodies [][]byte) {
	changed := false

	for _, body := range bodies {
		report, ok := readResume(body, term.token, time.Now())
		if !ok {
			continue
		}

		t.mu.Lock()
		earlier := slices.IndexFunc(term.owners, func(o *resumeOwner) bool { return o.pid == report.pid })
		stale := earlier >= 0 && report.time < term.owners[earlier].time
		t.mu.Unlock()

		if stale || report.pid == 0 {
			continue
		}

		owner := &resumeOwner{pid: report.pid, argv: report.argv, dir: report.cwd, time: report.time}
		if report.rejected == "" {
			report.rejected = owner.find(term.PID)
		}

		if report.rejected != "" {
			t.log.Warn("refused how a terminal's program said to resume it", "terminal", term.ID, "pid", report.pid, "reason", report.rejected)
		}

		t.mu.Lock()
		term.owners = slices.DeleteFunc(term.owners, func(o *resumeOwner) bool { return o.pid == report.pid })
		if report.rejected == "" && !report.clear {
			term.owners = append(term.owners, owner)
		}
		t.mu.Unlock()

		changed = true
	}

	if changed {
		t.settle(term, nil, nil)
	}
}

// find checks that the owner runs in the session of the terminal whose
// process is leader, as the user the server runs as, and reads when it
// started and, without a cwd, its folder. It says what is wrong if anything
// is.
func (o *resumeOwner) find(leader int) string {
	if err := unix.Kill(o.pid, 0); err != nil {
		return fmt.Sprintf("process %d isn't running as this user: %v", o.pid, err)
	}

	if session, err := unix.Getsid(o.pid); err != nil || session != leader {
		return fmt.Sprintf("process %d doesn't run in this terminal", o.pid)
	}

	var err error

	o.started, err = procinfo.Started(o.pid)
	if err == nil && o.dir == "" {
		o.dir, err = procinfo.Dir(o.pid)
	}

	if err != nil {
		return fmt.Sprintf("couldn't read process %d: %v", o.pid, err)
	}

	return ""
}

// checkOwners drops the command of an owner that is gone, or whose pid
// another process took, while the terminal runs on: there is nothing left to
// resume.
func (t *Terminals) checkOwners(term *terminal) {
	t.mu.Lock()
	owners := slices.Clone(term.owners)
	t.mu.Unlock()

	gone := slices.DeleteFunc(owners, func(o *resumeOwner) bool {
		started, err := procinfo.Started(o.pid)

		return err == nil && started.Equal(o.started)
	})
	if len(gone) == 0 {
		return
	}

	t.mu.Lock()
	term.owners = slices.DeleteFunc(term.owners, func(o *resumeOwner) bool { return slices.Contains(gone, o) })
	t.mu.Unlock()

	t.settle(term, nil, nil)
}

// resume is the command that resumes term's program: of the processes that
// reported one, the first to start, an ancestor before what it started.
// Without one it is guess. Caller holds Terminals.mu.
func (term *terminal) resume() *store.Resume {
	if len(term.owners) == 0 {
		return term.guess
	}

	first := slices.MinFunc(term.owners, func(a, b *resumeOwner) int { return a.started.Compare(b.started) })

	return &store.Resume{Argv: first.argv, Dir: first.dir}
}

// typed says whether data written to a terminal is the owner typing, and
// not a client's emulator answering the program: a report of the cursor,
// device attributes, focus, a mode or the colours.
func typed(data string) bool {
	switch {
	case strings.HasPrefix(data, "\x1b]"), strings.HasPrefix(data, "\x1bP"), strings.HasPrefix(data, "\x1b_"):
		return false
	case !strings.HasPrefix(data, "\x1b["):
		return data != ""
	}

	final := strings.IndexFunc(data[2:], func(r rune) bool { return r >= 0x40 && r <= 0x7e })
	if final < 0 || 2+final+1 != len(data) {
		return true
	}

	return !strings.ContainsRune("cRnItOy", rune(data[2+final]))
}

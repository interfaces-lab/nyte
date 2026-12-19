package terminals

import (
	"bytes"
	"regexp"
	"strconv"
	"strings"

	"github.com/interfaces-lab/nyte/server/modules/activity"
)

// The terminal side of the Program Status Protocol, OSC 7501, revision 0.4:
// https://www.superlogical.com/rex/docs/build/program-status. A program
// reports what it is doing. Each record of a terminal becomes an activity
// record, so the owner sees a program that waits on them wherever they are.

const (
	// statusLimit is the longest report body the terminal reads.
	statusLimit = 4096
	// statusRecords is how many records a terminal keeps. A report past
	// that drops the least recent.
	statusRecords = 256
)

var (
	statusValue = regexp.MustCompile(`^[A-Za-z0-9_.,+/=-]*$`)
	statusID    = regexp.MustCompile(`^[A-Za-z0-9_.+-]{1,32}(/[A-Za-z0-9_.+-]{1,32}){0,7}$`)

	// invisible are the characters that change how the text around them
	// reads without showing: direction marks, overrides and isolates, and
	// zero-width spaces.
	invisible = regexp.MustCompile(`[\x{061C}\x{200B}\x{200E}\x{200F}\x{202A}-\x{202E}\x{2060}\x{2066}-\x{2069}\x{FEFF}]`)
)

// statusRecord is one record a program reported, as the terminal keeps it.
type statusRecord struct {
	id       string
	state    activity.State
	kind     activity.Kind
	progress *int
	app      string
	title    string
	msg      string
	// server is the Nyte server a Nyte client reports the state of, so this
	// server knows a record it already has.
	server string
	// group is the process group in the foreground when the record came:
	// the program's, or the shell's when the shell itself reported.
	group int
}

// statusReport is a report read from an OSC 7501 body: a record, or a clear.
type statusReport struct {
	record statusRecord
	clear  bool
}

// parseStatus reads the body of an OSC 7501 sequence after "7501;". A report
// past 4096 bytes, with text that doesn't decode or holds a control
// character, or that names no state this terminal knows, is false.
func parseStatus(body []byte) (statusReport, bool) {
	if len(body) > statusLimit {
		return statusReport{}, false
	}

	values := map[string]string{}

	for pair := range bytes.SplitSeq(body, []byte(":")) {
		key, value, ok := bytes.Cut(pair, []byte("="))
		if v := string(bytes.TrimSpace(value)); ok && statusValue.MatchString(v) {
			values[string(bytes.TrimSpace(key))] = v
		}
	}

	var r statusRecord

	for key, into := range map[string]*string{"msg": &r.msg, "title": &r.title} {
		if encoded, ok := values[key]; ok {
			decoded, ok := decodeText(encoded)
			if !ok {
				return statusReport{}, false
			}

			*into = invisible.ReplaceAllString(decoded, "")
		}
	}

	r.id = values["id"]
	if _, given := values["id"]; given && (len(r.id) > 128 || !statusID.MatchString(r.id)) {
		return statusReport{}, false
	}

	state := values["state"]
	if state == "clear" {
		return statusReport{record: r, clear: true}, true
	}

	switch activity.State(state) {
	case activity.StateIdle, activity.StateWorking, activity.StateDone, activity.StateBlocked, activity.StateError:
		r.state = activity.State(state)
	default:
		return statusReport{}, false
	}

	if r.state == activity.StateBlocked {
		switch kind := activity.Kind(values["kind"]); kind {
		case activity.KindPermission, activity.KindQuestion, activity.KindAuth:
			r.kind = kind
		}
	}

	if progress, err := strconv.ParseUint(values["progress"], 10, 8); err == nil && progress <= 100 &&
		(r.state == activity.StateWorking || r.state == activity.StateBlocked) {
		r.progress = new(int(progress))
	}

	r.app, r.server = values["app"], values["server"]

	return statusReport{record: r}, true
}

// statusSet is a terminal's Program Status records, least recently reported
// first. changed says they changed since the server last showed them.
type statusSet struct {
	records []statusRecord
	changed bool
}

// apply records report. A record takes the place of the one with its ID. A
// clear with an ID drops that record and those under it, and a clear
// without one drops every record.
func (s *statusSet) apply(report statusReport) {
	if report.clear {
		s.keep(func(r statusRecord) bool {
			return report.record.id != "" && r.id != report.record.id && !strings.HasPrefix(r.id, report.record.id+"/")
		})

		return
	}

	s.keep(func(r statusRecord) bool { return r.id != report.record.id })
	s.records = append(s.records, report.record)
	s.changed = true

	if len(s.records) > statusRecords {
		s.records = s.records[1:]
	}
}

// keep drops the records keep returns false for, and notes the change.
func (s *statusSet) keep(keep func(statusRecord) bool) {
	kept := s.records[:0]

	for _, r := range s.records {
		if keep(r) {
			kept = append(kept, r)
		}
	}

	if len(kept) != len(s.records) {
		clear(s.records[len(kept):])
		s.records = kept
		s.changed = true
	}
}

// ended drops what is true only while a program runs: a new prompt, the
// program leaving the foreground or the terminal's process exiting end
// working, blocked and idle records. Done and error records stay for the
// owner to see.
func (s *statusSet) ended() {
	s.keep(func(r statusRecord) bool { return r.state == activity.StateDone || r.state == activity.StateError })
}

// front drops what the programs no longer in the foreground reported, now
// that group has it, as ended does for all of them at a prompt. What the
// shell, leader, reported stays until the terminal's process exits.
func (s *statusSet) front(group, leader int) {
	s.keep(func(r statusRecord) bool {
		return r.state == activity.StateDone || r.state == activity.StateError || r.group == group || r.group == leader
	})
}

// seen drops the done and error records once the owner types into the
// terminal: they have been to look.
func (s *statusSet) seen() {
	s.keep(func(r statusRecord) bool { return r.state != activity.StateDone && r.state != activity.StateError })
}

// app returns the app of the record with id, or of its nearest ancestor
// that names one, or "".
func (s *statusSet) app(id string) string {
	for {
		for _, r := range s.records {
			if r.id == id && r.app != "" {
				return r.app
			}
		}

		if id == "" {
			return ""
		}

		cut := strings.LastIndexByte(id, '/')
		id = id[:max(cut, 0)]
	}
}

package terminals

import (
	"bytes"
	"regexp"
	"strconv"
	"strings"

	"github.com/interfaces-lab/nyte/server/modules/activity"
)

// The terminal side of the Program Status Protocol, OSC 7501, revision 0.4:
// https://www.superlogical.com/rex/docs/build/program-status.

const (
	statusLimit   = 4096
	statusRecords = 256
)

var (
	statusValue = regexp.MustCompile(`^[A-Za-z0-9_.,+/=-]*$`)
	statusID    = regexp.MustCompile(`^[A-Za-z0-9_.+-]{1,32}(/[A-Za-z0-9_.+-]{1,32}){0,7}$`)

	invisible = regexp.MustCompile(`[\x{061C}\x{200B}\x{200E}\x{200F}\x{202A}-\x{202E}\x{2060}\x{2066}-\x{2069}\x{FEFF}]`)
)

type statusRecord struct {
	id       string
	state    activity.State
	kind     activity.Kind
	progress *int
	app      string
	title    string
	msg      string
	server   string
	group    int
}

type statusReport struct {
	record statusRecord
	clear  bool
}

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

type statusSet struct {
	records []statusRecord
	changed bool
}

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

func (s *statusSet) ended() {
	s.keep(func(r statusRecord) bool { return r.state == activity.StateDone || r.state == activity.StateError })
}

func (s *statusSet) front(group, leader int) {
	s.keep(func(r statusRecord) bool {
		return r.state == activity.StateDone || r.state == activity.StateError || r.group == group || r.group == leader
	})
}

func (s *statusSet) seen() {
	s.keep(func(r statusRecord) bool { return r.state != activity.StateDone && r.state != activity.StateError })
}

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

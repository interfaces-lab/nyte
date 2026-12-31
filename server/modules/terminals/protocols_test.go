package terminals

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/interfaces-lab/nyte/server/modules/activity"
)

func TestTheScannerFindsSequencesHoweverTheOutputIsSplit(t *testing.T) {
	t.Parallel()

	output := "plain \x1b[1mbold\x1b[0m\x1b]0;title\x07" +
		"\x1b]7501;state=working:msg=U3luY2luZw==\x1b\\" +
		"\x1b]52;c;" + strings.Repeat("A", 3*oscLimit) + "\x07" +
		"\x1b]7501;state=done\x07" +
		"\x1b]7501;state=bro\x1bcken" +
		"\x1b]133;A\x1b\\" +
		"\x1b]7577;pid=1:mac=00\x07"
	want := []sequence{
		{kind: sequenceOSC, body: []byte("7501;state=working:msg=U3luY2luZw==")},
		{kind: sequenceOSC, body: []byte("7501;state=done")},
		{kind: sequenceReset},
		{kind: sequenceOSC, body: []byte("133;A")},
		{kind: sequenceOSC, body: []byte("7577;pid=1:mac=00")},
	}

	for _, size := range []int{1, 2, 3, 7, 64, len(output)} {
		var (
			s     oscScanner
			found []sequence
		)

		for chunk := range slices.Chunk([]byte(output), size) {
			found = s.scan(chunk, found)
		}

		if !slices.EqualFunc(found, want, func(a, b sequence) bool { return a.kind == b.kind && string(a.body) == string(b.body) }) {
			t.Errorf("read %d bytes at a time, the scanner found %q, want %q", size, found, want)
		}
	}
}

func encoded(text string) string { return base64.StdEncoding.EncodeToString([]byte(text)) }

func TestAStatusReportIsReadAsTheProtocolSays(t *testing.T) {
	t.Parallel()

	fifty := 50

	for _, c := range []struct {
		name string
		body string
		want *statusReport
	}{
		{
			"the spec's example", "state=blocked:kind=permission:app=terraform:msg=QXBwbHkgMyB0byBhZGQsIDEgdG8gY2hhbmdlLCAwIHRvIGRlc3Ryb3k/",
			&statusReport{record: statusRecord{state: activity.StateBlocked, kind: activity.KindPermission, app: "terraform", msg: "Apply 3 to add, 1 to change, 0 to destroy?"}},
		},
		{
			"a child with progress and no padding", " state = working : id=us-east:title=VVMgRWFzdA:progress=50",
			&statusReport{record: statusRecord{id: "us-east", state: activity.StateWorking, title: "US East", progress: &fifty}},
		},
		{"a clear of a subtree", "state=clear:id=build", &statusReport{record: statusRecord{id: "build"}, clear: true}},
		{
			"a kind outside blocked, bad progress and unknown keys", "state=done:kind=auth:progress=+5:future=yes:noequals:=x",
			&statusReport{record: statusRecord{state: activity.StateDone}},
		},
		{"progress past 100 on blocked", "state=blocked:kind=wish:progress=101", &statusReport{record: statusRecord{state: activity.StateBlocked}}},
		{"direction overrides taken out", "state=done:msg=" + encoded("ok\u202Egnp.exe"), &statusReport{record: statusRecord{state: activity.StateDone, msg: "okgnp.exe"}}},
		{"no state", "msg=aGk=", nil},
		{"a state from a later revision", "state=paused", nil},
		{"a newline in msg", "state=done:msg=" + encoded("one\ntwo"), nil},
		{"bad base64", "state=done:msg=a", nil},
		{"an id that breaks the grammar", "state=done:id=a//b", nil},
	} {
		got, ok := parseStatus([]byte(c.body))

		switch {
		case c.want == nil && ok:
			t.Errorf("%s: %q is read as %+v, want it discarded", c.name, c.body, got)
		case c.want != nil && !ok:
			t.Errorf("%s: %q is discarded, want %+v", c.name, c.body, *c.want)
		case c.want != nil && !reflect.DeepEqual(got, *c.want):
			t.Errorf("%s: %q is read as %+v, want %+v", c.name, c.body, got, *c.want)
		}
	}
}

func TestRecordsKeepTheirLifetimes(t *testing.T) {
	t.Parallel()

	var s statusSet

	report := func(body string) {
		r, ok := parseStatus([]byte(body))
		if !ok {
			t.Fatalf("%q doesn't parse", body)
		}
		s.apply(r)
	}
	ids := func() []string {
		var got []string
		for _, r := range s.records {
			got = append(got, r.id+":"+string(r.state))
		}
		return got
	}

	report("state=working:app=deploy")
	report("state=blocked:id=eu-west")
	report("state=done:id=us-east")
	report("state=working:id=us-east/push")

	if got := s.app("us-east/push"); got != "deploy" {
		t.Errorf("a child takes the app %q, want its root's deploy", got)
	}

	report("state=clear:id=us-east")
	if got := ids(); !slices.Equal(got, []string{":working", "eu-west:blocked"}) {
		t.Errorf("clearing us-east leaves %q, want it and what is beneath it gone", got)
	}

	report("state=error:id=job")
	s.ended()
	if got := ids(); !slices.Equal(got, []string{"job:error"}) {
		t.Errorf("a prompt leaves %q, want only the error", got)
	}

	s.seen()
	report("state=done")
	report("state=clear")
	if len(s.records) != 0 {
		t.Errorf("a clear with no id leaves %q", ids())
	}

	for i := range statusRecords + 1 {
		report(fmt.Sprintf("state=working:id=r%d", i))
	}
	if len(s.records) != statusRecords || s.records[0].id != "r1" {
		t.Errorf("past the cap the terminal keeps %d records starting at %s, want %d without the oldest", len(s.records), s.records[0].id, statusRecords)
	}
}

const token = "dummy-token-replace-me"

var at = time.Unix(1795543200, 0)

func signed(body string) string {
	mac := sha256.Sum256([]byte(body + ":" + token))

	return body + ":mac=" + hex.EncodeToString(mac[:])
}

func TestAResumeReportIsCheckedAsTheProtocolSays(t *testing.T) {
	t.Parallel()

	nvim := []string{"nvim", "-S", "/home/user/.local/state/nvim/sessions/8f2c1d.vim"}

	for _, c := range []struct {
		name     string
		body     string
		ignored  bool
		rejected bool
		argv     []string
		cwd      string
		clear    bool
	}{
		{name: "the spec's Neovim report", body: "pid=74877:time=1795543200:argv=bnZpbQ==,LVM=,L2hvbWUvdXNlci8ubG9jYWwvc3RhdGUvbnZpbS9zZXNzaW9ucy84ZjJjMWQudmlt:mac=9dbb99bfb856749a87563839d7ce9062818d78cf25909db93f309e0cd3b1909b", argv: nvim},
		{name: "the spec's clear", body: "pid=74877:time=1795543200:clear=1:mac=c30603369f98fef581a4098be889175b0c74f0641e49f8b25f4326cb38f97c93", clear: true},
		{name: "the spec's lazygit report", body: "pid=74877:time=1795543200:argv=bGF6eWdpdA==:cwd=L2hvbWUvdXNlci9zcmMvcHJvamVjdA==:mac=35cb909805c380336efd3689a125acc774a9dec8422a1d21492ebec06ca758e1", argv: []string{"lazygit"}, cwd: "/home/user/src/project"},
		{name: "an empty argument and an unknown key", body: signed("pid=74877:time=1795543200:argv=bnZpbQ==,:later=1"), argv: []string{"nvim", ""}},
		{name: "a mac that doesn't match", body: "pid=74877:time=1795543200:argv=bnZpbQ==:mac=" + strings.Repeat("0", 64), ignored: true},
		{name: "no mac", body: "pid=74877:time=1795543200:argv=bnZpbQ==", ignored: true},
		{name: "an old time", body: signed("pid=74877:time=1000000000:argv=bnZpbQ=="), ignored: true},
		{name: "a relative program", body: signed("pid=74877:time=1795543200:argv=Li9ydW4uc2g="), rejected: true},
		{name: "argv and clear", body: signed("pid=74877:time=1795543200:argv=bnZpbQ==:clear=1"), rejected: true},
		{name: "a relative cwd", body: signed("pid=74877:time=1795543200:argv=bnZpbQ==:cwd=cHJvamVjdA=="), rejected: true},
		{name: "a key it needs that isn't implemented", body: signed("pid=74877:time=1795543200:argv=bnZpbQ==:need=later"), rejected: true},
		{name: "a repeated key", body: signed("pid=74877:time=1795543200:argv=bnZpbQ==:argv=bnZpbQ=="), rejected: true},
		{name: "a malformed pair", body: signed("pid=74877:time=1795543200:argv=bnZpbQ==:cwd"), rejected: true},
		{name: "a newline in an argument", body: signed("pid=74877:time=1795543200:argv=" + encoded("a\nb")), rejected: true},
		{name: "wrong padding", body: signed("pid=74877:time=1795543200:argv=bnZpbQ="), rejected: true},
	} {
		got, ok := readResume([]byte(c.body), token, at)

		switch {
		case c.ignored:
			if ok {
				t.Errorf("%s: read as %+v, want it ignored", c.name, got)
			}
		case !ok:
			t.Errorf("%s: ignored, want it read", c.name)
		case c.rejected != (got.rejected != ""):
			t.Errorf("%s: rejected for %q, want rejected %v", c.name, got.rejected, c.rejected)
		case !c.rejected && (!slices.Equal(got.argv, c.argv) || got.cwd != c.cwd || got.clear != c.clear || got.pid != 74877):
			t.Errorf("%s: read as %+v, want argv %q, cwd %q and clear %v from 74877", c.name, got, c.argv, c.cwd, c.clear)
		}
	}

	if _, ok := readResume([]byte(signed("pid=1:time=1795543200:argv=bnZpbQ==")), "another-token-of-22-chars", at); ok {
		t.Error("a report signed with another token is read")
	}
}

func TestOnlyWhatTheOwnerTypesCountsAsTyping(t *testing.T) {
	t.Parallel()

	for data, want := range map[string]bool{
		"ls\r":                         true,
		"\x1b[A":                       true,
		"\x1b[?62;22c":                 false,
		"\x1b[12;40R":                  false,
		"\x1b[I":                       false,
		"\x1b]11;rgb:0/0/0\x1b\\":      false,
		"\x1b[I\x1b[O":                 false,
		"\x1b[?62;22c\x1b[12;40R":      false,
		"\x1b[?62;22c\x1b[A":           true,
		"\x1b]11;rgb:0/0/0\x1b\\hello": true,
		"\x1b]11;rgb:0/0/0\x07\x1b[A":  true,
		"\x1bP1+r123\x1b\\\x1b[O":      false,
		"\x1bP1+r123\x1b\\\r":          true,
		"\x1b_Gi=1;OK\x1b\\\x1b[I":     false,
	} {
		if got := typed(data); got != want {
			t.Errorf("typed(%q) is %v, want %v", data, got, want)
		}
	}
}

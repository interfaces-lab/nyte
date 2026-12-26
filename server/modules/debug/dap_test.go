package debug

import (
	"fmt"
	"strings"
	"testing"
)

func TestAMessageWithHalfASurrogatePairIsReadAndTheOnesAfterIt(t *testing.T) {
	t.Parallel()
	var sent strings.Builder
	for _, body := range []string{
		`{"seq":1,"type":"event","event":"output","body":{"output":"\ud83d"}}`,
		`{"seq":2,"type":"event","event":"stopped"}`,
	} {
		fmt.Fprintf(&sent, "Content-Length: %d\r\n\r\n%s", len(body), body)
	}
	c := connect("fake", nil)
	var got []string
	c.read(strings.NewReader(sent.String()), func(m message) { got = append(got, m.Event+" "+string(m.Body)) })
	<-c.done
	if want := "output {\"output\":\"\uFFFD\"}; stopped "; strings.Join(got, "; ") != want {
		t.Errorf("the adapter's messages are read as %q, want %q", got, want)
	}
}

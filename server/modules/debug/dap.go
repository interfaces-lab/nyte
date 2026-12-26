package debug

import (
	"bufio"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"regexp"
	"strconv"
	"strings"
	"sync"
)

// conn speaks the Debug Adapter Protocol to one adapter. A message is framed
// as a language server's is, with a Content-Length header, and is a request,
// a response or an event, numbered by seq.
type conn struct {
	adapter string
	to      io.WriteCloser
	writing sync.Mutex

	mu      sync.Mutex
	seq     int
	waiting map[int]chan message
	// done is closed when the adapter can't be read any more.
	done chan struct{}
}

type message struct {
	Seq        int            `json:"seq"`
	Type       string         `json:"type"`
	Command    string         `json:"command,omitzero"`
	Arguments  jsontext.Value `json:"arguments,omitzero"`
	RequestSeq int            `json:"request_seq,omitzero"`
	Success    bool           `json:"success,omitzero"`
	Message    string         `json:"message,omitzero"`
	Event      string         `json:"event,omitzero"`
	Body       jsontext.Value `json:"body,omitzero"`
}

// refusedError is a request the adapter answered with a failure, in its
// words.
type refusedError struct{ adapter, command, said string }

func (r *refusedError) Error() string { return r.adapter + " refused " + r.command + ": " + r.said }

var errGone = errors.New("the adapter is gone")

var variable = regexp.MustCompile(`\{(\w+)\}`)

func connect(adapter string, to io.WriteCloser) *conn {
	return &conn{adapter: adapter, to: to, waiting: map[int]chan message{}, done: make(chan struct{})}
}

// read reads the adapter's messages. A response goes to what asked, and an
// event or a request of the adapter's to receive, in the order they came.
func (c *conn) read(from io.Reader, receive func(message)) {
	go func() {
		defer close(c.done)
		r := bufio.NewReader(from)
		for {
			body, err := frame(r)
			if err != nil {
				return
			}
			var m message
			if json.Unmarshal(body, &m) != nil {
				// WARNING: JSON.stringify writes half of a surrogate pair as an escape that strict decoding refuses, and ending here would leave the program stopped with nothing told of it, so such a message is read with U+FFFD in its place.
				mended := jsontext.Value(body)
				if mended.Format(jsontext.AllowInvalidUTF8(true)) != nil || json.Unmarshal(mended, &m) != nil {
					return
				}
			}
			if m.Type != "response" {
				receive(m)
				continue
			}
			c.mu.Lock()
			waiting := c.waiting[m.RequestSeq]
			delete(c.waiting, m.RequestSeq)
			c.mu.Unlock()
			if waiting != nil {
				waiting <- m
			}
		}
	}()
}

func frame(r *bufio.Reader) ([]byte, error) {
	var length string
	for {
		line, err := r.ReadString('\n')
		if err != nil {
			return nil, err
		}
		line = strings.TrimRight(line, "\r\n")
		if line == "" {
			break
		}
		if name, value, ok := strings.Cut(line, ":"); ok && strings.EqualFold(name, "Content-Length") {
			length = strings.TrimSpace(value)
		}
	}
	size, err := strconv.ParseUint(length, 10, 31)
	if err != nil {
		return nil, fmt.Errorf("a message without a length: %w", err)
	}
	body := make([]byte, size)
	_, err = io.ReadFull(r, body)
	return body, err
}

// send writes a message, and has the response to it arrive on answer.
func (c *conn) send(m message, answer chan message) error {
	c.mu.Lock()
	c.seq++
	m.Seq = c.seq
	if answer != nil {
		c.waiting[m.Seq] = answer
	}
	c.mu.Unlock()
	body, err := json.Marshal(m)
	if err != nil {
		return err
	}
	c.writing.Lock()
	defer c.writing.Unlock()
	if _, err = fmt.Fprintf(c.to, "Content-Length: %d\r\n\r\n%s", len(body), body); err != nil {
		return errGone
	}
	return nil
}

// ask sends a request, and has the response to it arrive on answer.
func (c *conn) ask(command string, arguments any) (answer chan message, err error) {
	m := message{Type: "request", Command: command}
	if arguments != nil {
		if m.Arguments, err = json.Marshal(arguments); err != nil {
			return nil, err
		}
	}
	answer = make(chan message, 1)
	return answer, c.send(m, answer)
}

// request sends a request and reads the body of its response into result.
func (c *conn) request(ctx context.Context, command string, arguments, result any) error {
	answer, err := c.ask(command, arguments)
	if err != nil {
		return err
	}
	select {
	case m := <-answer:
		return c.answered(m, result)
	case <-c.done:
		return errGone
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (c *conn) answered(m message, result any) error {
	if !m.Success {
		return &refusedError{adapter: c.adapter, command: m.Command, said: refusal(m)}
	}
	if result == nil || len(m.Body) == 0 {
		return nil
	}
	if err := json.Unmarshal(m.Body, result); err != nil {
		return fmt.Errorf("%s answered %s with what can't be read: %w", c.adapter, m.Command, err)
	}
	return nil
}

// refusal is what a failed response says: its error's text, with the
// variables the adapter gave written in, or its short message.
func refusal(m message) string {
	var body struct {
		Error struct {
			Format    string            `json:"format"`
			Variables map[string]string `json:"variables"`
		} `json:"error"`
	}
	_ = json.Unmarshal(m.Body, &body)
	if body.Error.Format == "" {
		return m.Message
	}
	return variable.ReplaceAllStringFunc(body.Error.Format, func(name string) string {
		if value, ok := body.Error.Variables[name[1:len(name)-1]]; ok {
			return value
		}
		return name
	})
}

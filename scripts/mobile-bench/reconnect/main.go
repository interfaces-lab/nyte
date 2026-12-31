//go:build reconnect

// Command reconnect leaves the app's own Tailscale node frozen, as iOS leaves an app in the background, and
// measures how long it takes to reach the Mac again. reconnect.ts builds it with node.go of the version under test.
package main

import (
	"bufio"
	"context"
	"encoding/json/v2"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"

	"tailscale.com/envknob"
	"tailscale.com/ipn/store/mem"
	"tailscale.com/net/netns"
)

const (
	// iOS tells the app it is back this long after the app's threads run again.
	toldAfter = 100 * time.Millisecond
	// The proxy the app dials through gives up after this, and the app then tries again.
	dialWithin = 5 * time.Second
	redialIn   = 250 * time.Millisecond
	giveUpIn   = 30 * time.Second
	// Long enough for whatever the wake set off to hurt the new connection.
	watchedFor = 5 * time.Second
	settlesIn  = 4 * time.Second
)

type result struct {
	ConnectMs int64 `json:"connectMs"`
	Dials     int   `json:"dials"`
	// StallMs is the longest a message took to be echoed just after.
	StallMs int64 `json:"stallMs"`
}

type leaving struct {
	away  time.Duration
	cut   string
	shape shape
	logs  bool
}

func main() {
	var o leaving
	control := flag.String("phone", "", "run as the phone, on this coordination server")
	mac := flag.String("mac", "", "the address of the Mac")
	dir := flag.String("dir", "", "where the phone keeps its files")
	flag.DurationVar(&o.away, "away", 0, "how long the phone is frozen")
	flag.StringVar(&o.cut, "cut", "silent", "what happens to its connections meanwhile: silent, reset or none")
	flag.DurationVar(&o.shape.roundTrip, "round-trip", 0, "from the phone to the Mac and back")
	flag.IntVar(&o.shape.kbps, "kbps", 0, "how fast the link is, 0 for no limit")
	flag.BoolVar(&o.logs, "logs", false, "print what Tailscale does after the return")
	flag.Parse()

	envknob.SetNoLogsNoSupport()
	netns.SetEnabled(false)
	err := error(nil)
	if *control != "" {
		err = bePhone(*control, *mac, *dir, o)
	} else {
		err = leaveAndReturn(o)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func leaveAndReturn(o leaving) error {
	dir, err := os.MkdirTemp("", "nyte-reconnect-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	t, err := startTailnet(ctx, dir, o.shape)
	if err != nil {
		return err
	}
	defer t.close()
	go echo(t)

	// The Mac connects to the relay a little after it has joined, and only the phone's connections are cut.
	time.Sleep(settlesIn)
	macs := t.relay.count()

	self, err := os.Executable()
	if err != nil {
		return err
	}
	phone := exec.CommandContext(ctx, self,
		"-phone", t.control, "-mac", t.address+":80", "-dir", dir,
		"-away", o.away.String(), fmt.Sprintf("-logs=%v", o.logs))
	phone.Stderr = os.Stderr
	in, err := phone.StdinPipe()
	if err != nil {
		return err
	}
	out, err := phone.StdoutPipe()
	if err != nil {
		return err
	}
	if err := phone.Start(); err != nil {
		return err
	}
	said := bufio.NewReader(out)
	if line, err := said.ReadString('\n'); err != nil {
		return fmt.Errorf("the phone never got ready, only said %q", line)
	}

	time.Sleep(settlesIn)
	if err := phone.Process.Signal(syscall.SIGSTOP); err != nil {
		return err
	}
	if o.cut != "none" {
		t.relay.cut(macs, o.cut == "reset")
	}
	time.Sleep(o.away)
	if _, err := fmt.Fprintln(in, "back"); err != nil {
		return err
	}
	if err := phone.Process.Signal(syscall.SIGCONT); err != nil {
		return err
	}
	if _, err := io.Copy(os.Stdout, said); err != nil {
		return err
	}
	return phone.Wait()
}

func echo(t *tailnet) {
	for {
		conn, err := t.mac.Accept()
		if err != nil {
			return
		}
		go func() {
			_, _ = io.Copy(conn, conn)
			_ = conn.Close()
		}()
	}
}

type savedState struct{ mem.Store }

func bePhone(control, mac, dir string, o leaving) error {
	var back time.Time
	var printing sync.Mutex
	n := newNode()
	if err := n.start(options{
		Dir:        filepath.Join(dir, "phone"),
		State:      &savedState{},
		Hostname:   "bench-phone",
		ControlURL: control,
		Logf: func(format string, args ...any) {
			printing.Lock()
			defer printing.Unlock()
			if o.logs && !back.IsZero() {
				text := strings.TrimSpace(fmt.Sprintf(format, args...))
				fmt.Fprintf(os.Stderr, "%6d %s\n", time.Since(back).Milliseconds(), text)
			}
		},
	}); err != nil {
		return err
	}
	for n.ready() != nil {
		if _, status := n.watch(0, time.Second); status.State == stateError {
			return errors.New(status.Error)
		}
		time.Sleep(20 * time.Millisecond)
	}
	before, _, err := reach(n, mac)
	if err != nil {
		return err
	}
	fmt.Println("ready")
	if _, err := bufio.NewReader(os.Stdin).ReadString('\n'); err != nil {
		return err
	}

	printing.Lock()
	back = time.Now()
	printing.Unlock()
	// iOS has closed the app's side of its old connection.
	_ = before.Close()
	time.Sleep(toldAfter)
	told := time.Now()
	_ = n.wake(context.Background(), o.away)
	after, dials, err := reach(n, mac)
	if err != nil {
		return err
	}
	connected := time.Since(told)
	stall, err := longestEcho(after)
	if err != nil {
		return err
	}
	raw, err := json.Marshal(result{connected.Milliseconds(), dials, stall.Milliseconds()})
	if err != nil {
		return err
	}
	fmt.Println(string(raw))
	return nil
}

type connection struct {
	io.ReadWriteCloser
	lines *bufio.Reader
}

func (c *connection) echoed() error {
	if _, err := fmt.Fprintln(c, "hi"); err != nil {
		return err
	}
	_, err := c.lines.ReadString('\n')
	return err
}

func reach(n *node, mac string) (*connection, int, error) {
	began := time.Now()
	for dials := 1; ; dials++ {
		ctx, cancel := context.WithTimeout(context.Background(), dialWithin)
		conn, err := n.dial(ctx, "tcp", mac)
		cancel()
		if err == nil {
			c := &connection{conn, bufio.NewReader(conn)}
			if err = c.echoed(); err == nil {
				return c, dials, nil
			}
		}
		if time.Since(began) > giveUpIn {
			return nil, dials, fmt.Errorf("the Mac wasn't reached: %w", err)
		}
		time.Sleep(redialIn)
	}
}

func longestEcho(c *connection) (time.Duration, error) {
	var longest time.Duration
	for end := time.Now().Add(watchedFor); time.Now().Before(end); time.Sleep(50 * time.Millisecond) {
		sent := time.Now()
		if err := c.echoed(); err != nil {
			return 0, err
		}
		longest = max(longest, time.Since(sent))
	}
	return longest, nil
}

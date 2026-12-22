//go:build darwin

// Command run plays an agent's run against a bench/mobile server, as the worker
// plays one, and prints what each part of it cost the server.
//
//	sh scripts/vt.sh go build -tags ts_omit_peerapiserver -o /tmp/server ./bench/mobile
//	go run ./bench/run -server /tmp/server
package main

import (
	"bufio"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"flag"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/coder/websocket"
	"github.com/ebitengine/purego"

	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/internal/id"
)

var (
	server  = flag.String("server", "", "the bench/mobile binary to measure")
	profile = flag.String("cpuprofile", "", "write the server's CPU profile of the run here")
	turns   = flag.String("turns", "200", "the seeded chat to run in: 20, 200 or 2000 turns")
	steps   = flag.Int("steps", 40, "how many steps the run takes")
	watched = flag.Int("clients", 1, "how many clients watch the chat")
	only    = flag.String("only", "", "the parts to play, comma separated; every part when empty")
)

type stats struct {
	CPU      int64 `json:"cpuUs"`
	Children int64 `json:"childrenUs"`
	Alloc    int64 `json:"totalAlloc"`

	// Instructions hold still while the machine is busy, which CPU time doesn't.
	Instructions, Written int64
	// Events are what the server sent the clients that watch.
	Events int64
}

func (s *stats) add(before, after stats) {
	s.CPU += after.CPU - before.CPU
	s.Children += after.Children - before.Children
	s.Alloc += after.Alloc - before.Alloc
	s.Instructions += after.Instructions - before.Instructions
	s.Written += after.Written - before.Written
	s.Events += after.Events - before.Events
}

func (s stats) print(name string, p50, p95 time.Duration, n int64) {
	fmt.Printf("%-12s %9d %9d %9d %9d %9d %9.1f %9.1f %7.1f\n", name, p50.Microseconds(), p95.Microseconds(), s.CPU/n, s.Instructions/n/1000, s.Children/n, float64(s.Alloc)/float64(n)/1024, float64(s.Written)/float64(n)/1024, float64(s.Events)/float64(n))
}

var rusage = func() (get func(pid, flavor int32, info *[64]int64) int32) {
	system, err := purego.Dlopen("/usr/lib/libSystem.B.dylib", purego.RTLD_NOW)
	if err != nil {
		panic(err)
	}
	purego.RegisterLibFunc(&get, system, "proc_pid_rusage")
	return get
}()

type part struct {
	name  string
	calls int
	wall  []time.Duration
	cost  stats
}

func main() {
	flag.Parse()
	if err := run(context.Background()); err != nil {
		fmt.Fprintln(os.Stderr, "run:", err)
		os.Exit(1)
	}
}

func run(ctx context.Context) error {
	home, err := os.MkdirTemp("/tmp", "nyte-run-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(home)

	child := exec.CommandContext(ctx, *server, "--home", home, "--cpuprofile", *profile) //nolint:gosec // G204: whoever runs the benchmark names the server.
	child.Stderr = os.Stderr
	child.Cancel = func() error { return child.Process.Signal(syscall.SIGTERM) }
	out, err := child.StdoutPipe()
	if err != nil {
		return err
	}
	if err := child.Start(); err != nil {
		return err
	}
	defer func() { _ = child.Process.Signal(syscall.SIGTERM); _ = child.Wait() }()
	lines := bufio.NewReader(out)
	line := func(into any) error {
		raw, err := lines.ReadBytes('\n')
		if err != nil {
			return err
		}
		return json.Unmarshal(raw, into)
	}
	var events atomic.Int64
	sample := func() (now stats, err error) {
		if err := child.Process.Signal(syscall.SIGUSR1); err != nil {
			return now, err
		}
		err = line(&now)
		// rusage_info_v4 of <sys/resource.h>, whose first 16 bytes are a UUID.
		var info [64]int64
		rusage(int32(child.Process.Pid), 4, &info) //nolint:gosec // G115: a pid is 32 bits.
		now.Written, now.Instructions = info[2+27], info[2+29]
		now.Events = events.Load()
		return now, err
	}

	var seeded map[string]id.Chat
	if err := line(&seeded); err != nil {
		return err
	}
	chat := seeded[*turns]

	dial := func(socket string) (c *client.Client, err error) {
		for range 200 {
			if c, err = client.Dial(ctx, filepath.Join(home, "server", socket)); err == nil {
				return c, nil
			}
			time.Sleep(25 * time.Millisecond)
		}
		return nil, err
	}
	engine, err := dial("engine.sock")
	if err != nil {
		return err
	}
	owner, err := dial("nyte.sock")
	if err != nil {
		return err
	}

	claims := make(chan id.Run, 1)
	go func() {
		_ = engine.Stream(ctx, "runs.claim", map[string]any{"wait": true}, func(raw jsontext.Value) error {
			var claimed struct {
				Run struct {
					ID id.Run `json:"id"`
				} `json:"run"`
			}
			err := json.Unmarshal(raw, &claimed)
			claims <- claimed.Run.ID
			return err
		}, nil)
	}()
	turn := id.NewEntry()
	if err := owner.Call(ctx, "chats.send", map[string]any{"chat": chat, "id": turn, "text": "Do the work."}, nil); err != nil {
		return err
	}
	going := <-claims

	for range *watched {
		viewer, err := connections.Dial(ctx, filepath.Join(home, "server", "nyte.sock"))
		if err != nil {
			return err
		}
		for i, watch := range []struct {
			method string
			params string
		}{{"turns.watch", fmt.Sprintf(`{"chat":%q}`, chat)}, {"chats.watch", "{}"}, {"activity.watch", "{}"}} {
			if err := viewer.Write(ctx, websocket.MessageBinary, connections.EncodeBinaryRequest(uint64(i), watch.method, jsontext.Value(watch.params))); err != nil {
				return err
			}
		}
		// A client answers each event it has shown, as the SDK does.
		go func() {
			for {
				_, raw, err := viewer.Read(ctx)
				if err != nil {
					return
				}
				frame, err := connections.DecodeBinaryFrame(raw)
				if err != nil || frame.Error != nil {
					fmt.Fprintln(os.Stderr, "run: a watch ended:", err, frame.Error)
					return
				}
				events.Add(1)
				_ = viewer.Write(ctx, websocket.MessageBinary, connections.EncodeBinaryAck(frame.ID))
			}
		}()
	}
	quiet := func() {
		for was := int64(-1); was != events.Load(); {
			was = events.Load()
			time.Sleep(4 * time.Millisecond)
		}
	}
	time.Sleep(200 * time.Millisecond)

	file := filepath.Join(home, "read.txt")
	if err := os.WriteFile(file, []byte(strings.Repeat("a line of the file the model reads\n", 100)), 0o600); err != nil {
		return err
	}
	last := turn
	call := 0
	called := func(name string, input map[string]any) (string, error) {
		call++
		made := fmt.Sprintf("call_%d", call)
		last = id.NewEntry()
		return made, engine.Call(ctx, "runs.append", map[string]any{
			"run": going, "id": last,
			"parts": []map[string]any{
				{"type": "thinking", "text": "The next thing to look at is the file the owner named."},
				{"type": "text", "text": fmt.Sprintf("Step %d: checking the socket framing and the patches it carries.", call)},
				{"type": "tool_call", "id": made, "name": name, "input": input},
			},
			"usage": map[string]any{"input": 15000, "output": 85, "cache_read": 12000, "cost": 0.001},
		}, nil)
	}
	tool := func(made string) error {
		var answer struct {
			Entry struct {
				ID      id.Entry `json:"id"`
				Message struct {
					Outcome string `json:"outcome"`
				} `json:"message"`
			} `json:"entry"`
		}
		err := engine.Call(ctx, "tools.call", map[string]any{"run": going, "call": made}, &answer)
		if err == nil && answer.Entry.Message.Outcome != "ok" {
			err = fmt.Errorf("%s ended %q", made, answer.Entry.Message.Outcome)
		}
		last = answer.Entry.ID
		return err
	}

	var made string
	parts := []*part{{name: "progress", calls: 20}, {name: "append", calls: 1}, {name: "tool read", calls: 1}, {name: "take", calls: 1}, {name: "append2", calls: 1}, {name: "tool shell", calls: 1}, {name: "take2", calls: 1}, {name: "open", calls: 1}}
	play := map[string]func(int) error{
		"progress": func(i int) error {
			return engine.Call(ctx, "runs.progress", map[string]any{"run": going, "item": fmt.Sprintf("text%d", call), "kind": "text", "text": fmt.Sprintf("a few tokens of reply %d, ", i)}, nil)
		},
		"append":    func(int) (err error) { made, err = called("read", map[string]any{"path": file}); return err },
		"tool read": func(int) error { return tool(made) },
		"append2": func(int) (err error) {
			made, err = called("shell", map[string]any{"command": "true", "cwd": home})
			return err
		},
		"tool shell": func(int) error { return tool(made) },
	}
	take := func(int) error {
		return engine.Call(ctx, "runs.take", map[string]any{"run": going, "after": last}, nil)
	}
	play["take"], play["take2"] = take, take
	play["open"] = func(int) error {
		return owner.Call(ctx, "chats.read", map[string]any{"chat": chat, "brief": true}, nil)
	}
	if *only != "" {
		parts = slices.DeleteFunc(parts, func(p *part) bool { return !slices.Contains(strings.Split(*only, ","), p.name) })
	}

	for step := range *steps + 3 {
		for _, p := range parts {
			quiet()
			before, err := sample()
			if err != nil {
				return err
			}
			for i := range p.calls {
				began := time.Now()
				if err := play[p.name](i); err != nil {
					return fmt.Errorf("%s: %w", p.name, err)
				}
				if step >= 3 {
					p.wall = append(p.wall, time.Since(began))
				}
			}
			quiet()
			after, err := sample()
			if err != nil {
				return err
			}
			if step >= 3 {
				p.cost.add(before, after)
			}
		}
	}

	var sum stats
	var waited time.Duration
	fmt.Printf("%-12s %9s %9s %9s %9s %9s %9s %9s %7s\n", "per call", "p50 us", "p95 us", "cpu us", "k instr", "child us", "alloc KB", "write KB", "events")
	for _, p := range parts {
		for _, took := range p.wall {
			waited += took
		}
		slices.Sort(p.wall)
		n := len(p.wall)
		p.cost.print(p.name, p.wall[n/2], p.wall[n*95/100], int64(n))
		sum.add(stats{}, p.cost)
	}
	sum.print("a step", waited/time.Duration(*steps), 0, int64(*steps))
	return nil
}

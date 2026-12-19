//go:build memload

// Command memload drives a running Nyte server as a heavy owner does and
// prints what server.memory says it holds after: a desktop following the
// lists and browsing long chats, phones connecting and leaving, an engine
// writing runs into chats being watched, and terminals printing. Run it
// against a server of its own, as README.md shows.
package main

import (
	"bufio"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"flag"
	"fmt"
	"math/rand/v2"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"uuid"

	"github.com/interfaces-lab/nyte/server/client"
)

var (
	home     = flag.String("home", "", "the Nyte home of the server to drive, never ~/.nyte")
	chatList = flag.String("chats", "", "a file of chat IDs to browse, one a line, heaviest first")
	browse   = flag.Int("browse", 200, "chats to browse")
	tabs     = flag.Int("tabs", 8, "chats kept open at once")
	scroll   = flag.Int("scroll", 40, "pages scrolled back in each chat browsed")
	work     = flag.Bool("work", true, "read the work of every turn scrolled past")
	outline  = flag.Bool("outline", true, "read each browsed chat's outline")
	runs     = flag.Int("runs", 40, "runs the fake engine writes; 0 for none")
	steps    = flag.Int("steps", 60, "tool calls in each run")
	terms    = flag.Int("terminals", 10, "terminals started, each printing 40,000 lines")
	phones   = flag.Int("phones", 40, "phones that connect, follow for a second and leave")
	hold     = flag.Duration("hold", 0, "how long the desktop stays connected after the load")
)

var events atomic.Int64

func main() {
	flag.Parse()
	if err := run(context.Background()); err != nil {
		fmt.Fprintln(os.Stderr, "memload:", err)
		os.Exit(1)
	}
}

func run(ctx context.Context) error {
	if *home == "" {
		return errors.New("name the server's home with -home")
	}
	owner, engine := filepath.Join(*home, "server", "nyte.sock"), filepath.Join(*home, "server", "engine.sock")
	ids, err := readChats(*chatList)
	if err != nil {
		return err
	}

	desktop, err := client.Dial(ctx, owner)
	if err != nil {
		return err
	}
	defer desktop.Close()
	for method, params := range map[string]any{
		"server.watch": nil, "chats.watch": map[string]any{"limit": 200}, "activity.watch": nil,
		"terminals.watch": nil, "desks.watch": nil, "workspaces.watch": nil,
	} {
		follow(ctx, desktop, method, params)
	}

	start := time.Now()
	failed := make(chan error, 4)
	var wg sync.WaitGroup
	timed := func(name string, load func() error) {
		wg.Go(func() {
			began := time.Now()
			if err := load(); err != nil {
				failed <- fmt.Errorf("%s: %w", name, err)
			}
			fmt.Printf("%s took %s\n", name, time.Since(began).Round(time.Millisecond))
		})
	}
	timed("browsing", func() error { return browseChats(ctx, desktop, ids) })
	timed("phones", func() error { return connectPhones(ctx, owner, ids) })
	timed("terminals", func() error { return startTerminals(ctx, desktop) })
	timed("engine", func() error { return writeRuns(ctx, owner, engine) })
	wg.Wait()
	close(failed)
	for err := range failed {
		return err
	}
	fmt.Printf("load done in %s, %d events\n", time.Since(start).Round(time.Second), events.Load())
	if err := printMemory(ctx, desktop, "after the load"); err != nil {
		return err
	}
	if *hold > 0 {
		time.Sleep(*hold)
		return printMemory(ctx, desktop, fmt.Sprintf("%s after", *hold))
	}
	return nil
}

func readChats(path string) ([]string, error) {
	if path == "" {
		return nil, nil
	}
	file, err := os.Open(filepath.Clean(path))
	if err != nil {
		return nil, err
	}
	defer file.Close()
	var ids []string
	lines := bufio.NewScanner(file)
	for lines.Scan() {
		if line := strings.TrimSpace(lines.Text()); line != "" {
			ids = append(ids, line)
		}
	}
	return ids, lines.Err()
}

func printMemory(ctx context.Context, c *client.Client, when string) error {
	var m struct {
		Footprint   int64 `json:"footprint"`
		GoHeap      int64 `json:"go_heap"`
		GoHeld      int64 `json:"go_held"`
		SQLite      int64 `json:"sqlite"`
		SQLitePeak  int64 `json:"sqlite_peak"`
		SQLiteLimit int64 `json:"sqlite_limit"`
		Connections int   `json:"connections"`
	}
	if err := c.Call(ctx, "server.memory", nil, &m); err != nil {
		return err
	}
	fmt.Printf("%s: footprint %d MiB, Go heap %d MiB of %d MiB held, SQLite %d MiB (peak %d MiB, limit %d MiB), %d connections\n",
		when, m.Footprint>>20, m.GoHeap>>20, m.GoHeld>>20, m.SQLite>>20, m.SQLitePeak>>20, m.SQLiteLimit>>20, m.Connections)
	return nil
}

func newID(kind string) string { return kind + "_" + uuid.NewV7().String() }

func follow(ctx context.Context, c *client.Client, method string, params any) {
	go func() {
		_ = c.Stream(ctx, method, params, func(jsontext.Value) error { events.Add(1); return nil }, nil)
	}()
}

type page struct {
	Turns []struct {
		ID string `json:"id"`
	} `json:"turns"`
	Earlier *string `json:"earlier"`
}

// browseChats opens chats one after another as tabs, scrolling back through
// each and reading the work of each turn it passes.
func browseChats(ctx context.Context, c *client.Client, ids []string) error {
	var open []context.CancelFunc
	defer func() {
		for _, cancel := range open {
			cancel()
		}
	}()
	for _, chat := range ids[:min(len(ids), *browse)] {
		tab, cancel := context.WithCancel(ctx)
		first := make(chan page, 1)
		go func() {
			defer close(first)
			sent := false
			_ = c.Stream(tab, "turns.watch", map[string]any{"chat": chat}, func(v jsontext.Value) error {
				events.Add(1)
				if !sent {
					var p page
					_ = json.Unmarshal(v, &p)
					first <- p
					sent = true
				}
				return nil
			}, nil)
		}()
		p, ok := <-first
		if !ok {
			cancel()
			continue
		}
		open = append(open, cancel)
		if *outline {
			var tree jsontext.Value
			if err := c.Call(ctx, "entries.list", map[string]any{"chat": chat}, &tree); err != nil {
				return err
			}
		}
		for pages := 0; p.Earlier != nil && pages < *scroll; pages++ {
			for _, t := range p.Turns {
				if !*work {
					break
				}
				var w jsontext.Value
				if err := c.Call(ctx, "work.list", map[string]any{"chat": chat, "turn": t.ID}, &w); err != nil {
					return err
				}
			}
			before := *p.Earlier
			p = page{}
			if err := c.Call(ctx, "turns.list", map[string]any{"chat": chat, "before": before}, &p); err != nil {
				return err
			}
		}
		if len(open) > *tabs {
			open[0]()
			open = open[1:]
		}
	}
	return nil
}

// connectPhones connects a phone each second that follows the lists and a
// chat, then leaves.
func connectPhones(ctx context.Context, owner string, ids []string) error {
	for i := range *phones {
		phone, err := client.Dial(ctx, owner)
		if err != nil {
			return err
		}
		following, cancel := context.WithCancel(ctx)
		follow(following, phone, "chats.watch", map[string]any{"limit": 50})
		follow(following, phone, "activity.watch", nil)
		if len(ids) > 0 {
			follow(following, phone, "turns.watch", map[string]any{"chat": ids[i%min(len(ids), 20)]})
		}
		time.Sleep(time.Second)
		cancel()
		_ = phone.Close()
	}
	return nil
}

func startTerminals(ctx context.Context, c *client.Client) error {
	folder := filepath.Join(*home, "work")
	if err := os.MkdirAll(folder, 0o700); err != nil {
		return err
	}
	for i := range *terms {
		command := fmt.Sprintf("i=0; while [ $i -lt 40000 ]; do echo \"terminal %d line $i: lorem ipsum dolor sit amet consectetur adipiscing elit\"; i=$((i+1)); done", i)
		var started jsontext.Value
		if err := c.Call(ctx, "terminals.start", map[string]any{"id": newID("term"), "folder": folder, "command": command, "columns": 160, "rows": 50}, &started); err != nil {
			return err
		}
	}
	return nil
}

func filler(n int) string {
	const words = "the quick brown fox jumps over the lazy dog while the server keeps every entry of every chat "
	var b strings.Builder
	for b.Len() < n {
		b.WriteString(words[rand.IntN(40):]) //nolint:gosec // G404: filler text.
	}
	return b.String()[:n]
}

// writeRuns plays the engine: it writes runs of tool calls with results of
// 3 to 23 KB into six chats the owner watches, streaming each step first.
func writeRuns(ctx context.Context, owner, engine string) error {
	if *runs == 0 {
		return nil
	}
	own, err := client.Dial(ctx, owner)
	if err != nil {
		return err
	}
	defer own.Close()
	eng, err := client.Dial(ctx, engine)
	if err != nil {
		return err
	}
	defer eng.Close()

	folder := filepath.Join(*home, "work")
	if err := os.MkdirAll(folder, 0o700); err != nil {
		return err
	}
	var chats []string
	for range 6 {
		chat := newID("chat")
		var made jsontext.Value
		if err := own.Call(ctx, "chats.create", map[string]any{"id": chat, "folder": folder}, &made); err != nil {
			return err
		}
		chats = append(chats, chat)
		follow(ctx, own, "turns.watch", map[string]any{"chat": chat})
	}
	for r := range *runs {
		if err := writeRun(ctx, own, eng, chats[r%len(chats)]); err != nil {
			return err
		}
	}
	return nil
}

func writeRun(ctx context.Context, own, eng *client.Client, chat string) error {
	var out jsontext.Value
	if err := own.Call(ctx, "chats.send", map[string]any{"chat": chat, "id": newID("entry"), "text": "please do the thing " + filler(400)}, &out); err != nil {
		return err
	}
	claiming, cancel := context.WithCancel(ctx)
	defer cancel()
	claimed := make(chan string, 1)
	go func() {
		_ = eng.Stream(claiming, "runs.claim", map[string]any{"wait": true}, func(v jsontext.Value) error {
			var c struct {
				Run struct {
					ID string `json:"id"`
				} `json:"run"`
			}
			_ = json.Unmarshal(v, &c)
			claimed <- c.Run.ID
			return nil
		}, nil)
	}()
	run := <-claimed
	for s := range *steps {
		call := fmt.Sprintf("call%d", s)
		for k := range 5 {
			if err := eng.Call(ctx, "runs.progress", map[string]any{"run": run, "item": "i" + call, "kind": "text", "text": filler(200 * (k + 1))}, &out); err != nil {
				return err
			}
		}
		if err := eng.Call(ctx, "runs.append", map[string]any{"run": run, "id": newID("entry"), "parts": []any{
			map[string]any{"type": "text", "text": filler(600)},
			map[string]any{"type": "tool_call", "id": call, "name": "read", "input": map[string]any{"path": "a.txt"}},
		}}, &out); err != nil {
			return err
		}
		if err := eng.Call(ctx, "runs.result", map[string]any{"run": run, "call": call, "text": filler(3000 + rand.IntN(20000))}, &out); err != nil { //nolint:gosec // G404: filler sizes.
			return err
		}
	}
	if err := eng.Call(ctx, "runs.append", map[string]any{"run": run, "id": newID("entry"), "parts": []any{map[string]any{"type": "text", "text": filler(2000)}}}, &out); err != nil {
		return err
	}
	return eng.Call(ctx, "runs.finish", map[string]any{"run": run}, &out)
}

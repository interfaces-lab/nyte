package main

import (
	"context"
	"encoding/json/v2"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/app"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

type seededChat struct {
	ID       id.Chat  `json:"id"`
	LastTurn id.Entry `json:"lastTurn"`
	Turns    int      `json:"turns"`
}

type seedOutput struct {
	Chats map[string]seededChat `json:"chats"`
}

type serverStats struct {
	CPUUs      int64  `json:"cpuUs"`
	TotalAlloc uint64 `json:"totalAlloc"`
	Mallocs    uint64 `json:"mallocs"`
	HeapAlloc  uint64 `json:"heapAlloc"`
}

func main() {
	if len(os.Args) < 2 {
		fmt.Fprintln(os.Stderr, "usage: mobile <seed|serve> [flags]")
		os.Exit(2)
	}
	var err error
	switch os.Args[1] {
	case "seed":
		err = runSeed(os.Args[2:])
	case "serve":
		err = runServe(os.Args[2:])
	default:
		err = fmt.Errorf("unknown subcommand %q", os.Args[1])
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func prose(seed, size int) string {
	lines := []string{
		"Inspecting connection lifecycle and keepalive probe timers across tailnet hops.",
		"The SQLite reader pool executes recursive outline walks from chat head down to root.",
		"Deflate stream flushing under 128 bytes resets fast-level dictionary history in klauspost.",
		"Client patch application preserves unchanged turn references for structural sharing.",
		"Backpressure from a 10 Hz slow mobile reader fills kernel socket buffers without coalescing.",
		"```go\nfunc (s *session) writeEvent(id callID, ev jsontext.Value) error {\n\treturn s.writeBinary(ev)\n}\n```",
		"React Compiler memoizes pure view transforms only when upstream array identity stays stable.",
		"When iOS suspends the app for 15 seconds, the TCP socket goes silently half-open until probed.",
		"Each tool step records file edits, stdout clips, execution timestamps, and nested calls.",
		"Merging incremental entries after the last sequence avoids rescanning thousands of old rows.",
		"Markdown code fences and inline math blocks require incremental repair during token streaming.",
		"Unicode and emoji 🚀 survive UTF-16 offset slicing alongside \"escaped quotes\" and \\paths.",
		"Comparing JSON payloads via Object.entries allocates thousands of tuple arrays per snapshot.",
		"Batched RunTips and GetRuns queries replace twenty separate round trips inside one snapshot.",
		"FrameInflater uses Apple Compression raw DEFLATE decoding on a dedicated serial dispatch queue.",
		"Pipelining watch subscriptions onto the dialing socket saves a full round-trip on reconnect.",
	}
	var b strings.Builder
	b.Grow(size + 160)
	for i := 0; b.Len() < size; i++ {
		idx := (seed*7 + i*13 + (seed ^ i)) % len(lines)
		if idx < 0 {
			idx = -idx
		}
		fmt.Fprintf(&b, "[%d.%d] %s ", seed, i, lines[idx])
		if i%2 == 1 {
			b.WriteByte('\n')
		}
	}
	s := b.String()
	if len(s) > size {
		for size > 0 && (s[size]&0xc0) == 0x80 {
			size--
		}
		s = s[:size]
	}
	return s
}

func runSeed(args []string) error {
	fs := flag.NewFlagSet("seed", flag.ContinueOnError)
	home := fs.String("home", "", "isolated nyte home directory")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if *home == "" {
		return errors.New("seed requires --home")
	}
	serverDir := filepath.Join(*home, "server")
	if err := os.MkdirAll(serverDir, 0o700); err != nil {
		return err
	}

	ctx := context.Background()
	st, err := store.Open(ctx, filepath.Join(serverDir, "nyte.db"))
	if err != nil {
		return err
	}
	defer func() { _ = st.Close() }()

	// Seed 30 background chats so chats.watch has a realistic list.
	for i := range 30 {
		if _, err := seedChat(ctx, st, fmt.Sprintf("Background chat %d", i+1), 2, i*100); err != nil {
			return err
		}
	}

	out := seedOutput{Chats: map[string]seededChat{}}
	for _, turns := range []int{20, 200, 2000} {
		seeded, err := seedChat(ctx, st, fmt.Sprintf("Bench %d turns", turns), turns, turns*1000)
		if err != nil {
			return err
		}
		out.Chats[strconv.Itoa(turns)] = seeded
	}

	raw, err := json.Marshal(out)
	if err != nil {
		return err
	}
	_, err = fmt.Println(string(raw))
	return err
}

func seedChat(ctx context.Context, st *store.Store, title string, turns, seedBase int) (seededChat, error) {
	chatID := id.NewChat()
	now := time.Now().UTC()
	if err := st.Write(ctx, func(tx *store.Tx) error {
		return store.InsertChat(ctx, tx, store.Chat{
			ID:        chatID,
			Title:     title,
			Folder:    "/workspace/nyte",
			CreatedAt: now,
		})
	}); err != nil {
		return seededChat{}, err
	}

	var head *id.Entry
	var lastTurn id.Entry
	const turnsPerTx = 25

	for start := 0; start < turns; start += turnsPerTx {
		end := min(start+turnsPerTx, turns)
		if err := st.Write(ctx, func(tx *store.Tx) error {
			for t := start; t < end; t++ {
				userID := id.NewEntry()
				runID := id.NewRun()
				lastTurn = userID

				userMsg := chats.Message{
					Role:  chats.RoleUser,
					Parts: []chats.Part{{Type: chats.PartText, Text: prose(seedBase+t, 300)}},
				}
				if _, err := store.Append(ctx, tx, chatID, userID, head, runID, userMsg); err != nil {
					return err
				}
				if err := store.AdmitRun(ctx, tx, runID, chatID, userID); err != nil {
					return err
				}
				parent := userID

				for step := range 3 {
					idx := t*10 + step
					callID := fmt.Sprintf("call_%d_%d", t, step)
					var name string
					var input api.JSONObject
					switch step % 3 {
					case 0:
						name = "read"
						input = api.JSONObject(fmt.Sprintf(`{"path":"server/chats/file_%d.go","offset":1,"limit":120}`, idx))
					case 1:
						name = "bash"
						input = api.JSONObject(fmt.Sprintf(`{"command":"go test ./chats/... -run TestCase%d"}`, idx))
					default:
						name = "edit"
						input = api.JSONObject(fmt.Sprintf(`{"path":"server/chats/watch_%d.go"}`, idx))
					}

					asstID := id.NewEntry()
					asstMsg := chats.Message{
						Role: chats.RoleAssistant,
						Parts: []chats.Part{
							{Type: chats.PartThinking, Text: prose(seedBase+idx+1, 160)},
							{Type: chats.PartText, Text: prose(seedBase+idx, 200)},
							{Type: chats.PartToolCall, ID: callID, Name: name, Input: input},
						},
						Usage: &store.Usage{Input: 12000 + int64(t*20), Output: 180, CacheRead: 10000, Cost: 0.002},
					}
					if _, err := store.Append(ctx, tx, chatID, asstID, &parent, runID, asstMsg); err != nil {
						return err
					}
					parent = asstID

					toolID := id.NewEntry()
					toolMsg := chats.Message{
						Role:    chats.RoleTool,
						Call:    callID,
						Name:    name,
						Outcome: chats.OutcomeOK,
						Parts:   []chats.Part{{Type: chats.PartText, Text: prose(seedBase+idx+7, 4000)}},
					}
					if step%3 == 2 {
						toolMsg.Edits = []chats.Edit{{
							Path:    fmt.Sprintf("/workspace/nyte/server/chats/watch_%d.go", idx),
							Status:  chats.EditModified,
							Added:   14,
							Removed: 6,
						}}
					}
					if _, err := store.Append(ctx, tx, chatID, toolID, &parent, runID, toolMsg); err != nil {
						return err
					}
					parent = toolID
				}

				replyID := id.NewEntry()
				replyMsg := chats.Message{
					Role:  chats.RoleAssistant,
					Parts: []chats.Part{{Type: chats.PartText, Text: prose(seedBase+t+50, 1500)}},
					Usage: &store.Usage{Input: 14000 + int64(t*20), Output: 450, CacheRead: 11000, Cost: 0.005},
				}
				if _, err := store.Append(ctx, tx, chatID, replyID, &parent, runID, replyMsg); err != nil {
					return err
				}
				if err := store.MoveHead(ctx, tx, chatID, replyID); err != nil {
					return err
				}
				run := store.Run{ID: runID, Chat: chatID, Input: userID, Status: store.RunRunning}
				if _, err := store.AddRunUsage(ctx, tx, run, store.Usage{Input: 50000, Output: 990, CacheRead: 41000, Cost: 0.011}); err != nil {
					return err
				}
				if err := store.SetRunStatus(ctx, tx, run, store.RunCompleted, "", ""); err != nil {
					return err
				}
				tip := replyID
				head = &tip
			}
			return nil
		}); err != nil {
			return seededChat{}, err
		}
	}

	return seededChat{ID: chatID, LastTurn: lastTurn, Turns: turns}, nil
}

func runServe(args []string) error {
	fs := flag.NewFlagSet("serve", flag.ContinueOnError)
	home := fs.String("home", "", "isolated nyte home directory")
	statsSock := fs.String("stats-sock", "", "unix socket path for CPU and alloc stats")
	if err := fs.Parse(args); err != nil {
		return err
	}
	if *home == "" {
		return errors.New("serve requires --home")
	}
	serverDir := filepath.Join(*home, "server")
	if err := os.MkdirAll(serverDir, 0o700); err != nil {
		return err
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	log := slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: slog.LevelError}))
	srv, err := app.New(ctx, app.Options{
		Version:     "bench",
		Build:       "bench",
		Database:    filepath.Join(serverDir, "nyte.db"),
		Workspace:   filepath.Join(serverDir, "workspace"),
		Tailscale:   filepath.Join(serverDir, "tailscale"),
		Attachments: filepath.Join(serverDir, "attachments"),
		Secrets:     filepath.Join(serverDir, "secrets"),
		Trees:       filepath.Join(serverDir, "trees"),
		Home:        *home,
		Name:        "mobile-bench",
		Hostname:    "mobile-bench",
		Log:         log,
		Stop:        stop,
	})
	if err != nil {
		return err
	}
	defer func() { _ = srv.Close() }()

	if *statsSock != "" {
		_ = os.Remove(*statsSock)
		ln, err := new(net.ListenConfig).Listen(ctx, "unix", *statsSock)
		if err != nil {
			return err
		}
		defer func() {
			_ = ln.Close()
			_ = os.Remove(*statsSock)
		}()
		mux := http.NewServeMux()
		mux.HandleFunc("GET /stats", func(w http.ResponseWriter, r *http.Request) {
			var ru syscall.Rusage
			_ = syscall.Getrusage(syscall.RUSAGE_SELF, &ru)
			var ms runtime.MemStats
			runtime.ReadMemStats(&ms)
			out := serverStats{
				CPUUs:      ru.Utime.Sec*1_000_000 + int64(ru.Utime.Usec) + ru.Stime.Sec*1_000_000 + int64(ru.Stime.Usec),
				TotalAlloc: ms.TotalAlloc,
				Mallocs:    ms.Mallocs,
				HeapAlloc:  ms.HeapAlloc,
			}
			w.Header().Set("Content-Type", "application/json")
			_ = json.MarshalWrite(w, out)
		})
		statsSrv := &http.Server{Handler: mux, ReadHeaderTimeout: 10 * time.Second}
		go func() { _ = statsSrv.Serve(ln) }()
		defer func() { _ = statsSrv.Close() }()
	}

	return connections.Serve(ctx, srv.API, log,
		connections.Socket{Path: filepath.Join(serverDir, "nyte.sock"), Admit: connections.Owner, Routes: srv.Routes},
		connections.Socket{Path: filepath.Join(serverDir, "engine.sock"), Admit: connections.Engine},
	)
}

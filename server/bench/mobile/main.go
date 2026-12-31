package main

import (
	"context"
	"encoding/json/v2"
	"flag"
	"fmt"
	"log/slog"
	"os"
	"os/signal"
	"path/filepath"
	"runtime/metrics"
	"runtime/pprof"
	"strings"
	"syscall"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/app"
	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/store"
)

func main() {
	home := flag.String("home", "", "the server's home, made fresh")
	profile := flag.String("cpuprofile", "", "write a CPU profile of the serving here")
	flag.Parse()
	if err := run(*home, *profile); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run(home, profile string) error {
	dir := filepath.Join(home, "server")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	if err := seed(ctx, filepath.Join(dir, "nyte.db")); err != nil {
		return err
	}

	log := slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: slog.LevelError}))
	srv, err := app.New(ctx, app.Options{
		Version:     "bench",
		Build:       "bench",
		Database:    filepath.Join(dir, "nyte.db"),
		Workspace:   filepath.Join(dir, "workspace"),
		Tailscale:   filepath.Join(dir, "tailscale"),
		Attachments: filepath.Join(dir, "attachments"),
		Secrets:     filepath.Join(dir, "secrets"),
		Trees:       filepath.Join(dir, "trees"),
		Home:        home,
		Name:        "mobile-bench",
		Hostname:    "mobile-bench",
		Log:         log,
		Stop:        stop,
	})
	if err != nil {
		return err
	}
	defer func() { _ = srv.Close() }()

	usage := make(chan os.Signal, 1)
	signal.Notify(usage, syscall.SIGUSR1)
	go func() {
		for range usage {
			allocs := []metrics.Sample{{Name: "/gc/heap/allocs:bytes"}}
			metrics.Read(allocs)
			fmt.Printf(`{"cpuUs":%d,"childrenUs":%d,"totalAlloc":%d}`+"\n", cpuUs(syscall.RUSAGE_SELF), cpuUs(syscall.RUSAGE_CHILDREN), allocs[0].Value.Uint64())
		}
	}()

	if profile != "" {
		file, err := os.Create(filepath.Clean(profile))
		if err != nil {
			return err
		}
		defer file.Close()
		if err := pprof.StartCPUProfile(file); err != nil {
			return err
		}
		defer pprof.StopCPUProfile()
	}
	return connections.Serve(ctx, srv.API, log,
		connections.Socket{Path: filepath.Join(dir, "nyte.sock"), Admit: connections.Owner, Routes: srv.Routes},
		connections.Socket{Path: filepath.Join(dir, "engine.sock"), Admit: connections.Engine},
	)
}

func cpuUs(who int) int64 {
	var used syscall.Rusage
	_ = syscall.Getrusage(who, &used)
	return (used.Utime.Nano() + used.Stime.Nano()) / 1000
}

func seed(ctx context.Context, path string) error {
	st, err := store.Open(ctx, path)
	if err != nil {
		return err
	}
	defer func() { _ = st.Close() }()

	for i := range 30 {
		if _, err := seedChat(ctx, st, fmt.Sprintf("Background chat %d", i+1), 2, 3, i*100, prose); err != nil {
			return err
		}
	}
	seeded := map[int]id.Chat{}
	for _, turns := range []int{20, 200, 2000} {
		chat, err := seedChat(ctx, st, fmt.Sprintf("Bench %d turns", turns), turns, 3, turns*1000, prose)
		if err != nil {
			return err
		}
		seeded[turns] = chat
	}
	heavy, err := seedChat(ctx, st, "Bench 40 turns", 40, 60, 40_000, words)
	if err != nil {
		return err
	}
	seeded[40] = heavy
	raw, err := json.Marshal(seeded)
	if err != nil {
		return err
	}
	_, err = fmt.Printf("%s\n", raw)
	return err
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

// words is text that packs about as well as real writing does, where prose repeats its lines.
func words(seed, size int) string {
	from := strings.Fields(prose(0, 4000))
	at := seed
	var b strings.Builder
	for b.Len() < size {
		at = (at*1103515245 + 12345) & 0x7fffffff
		b.WriteString(from[(at>>16)%len(from)])
		b.WriteByte(' ')
	}
	return b.String()
}

func seedChat(ctx context.Context, st *store.Store, title string, turns, steps, seedBase int, text func(seed, size int) string) (id.Chat, error) {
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
		return id.Chat{}, err
	}

	var head *id.Entry
	const turnsPerTx = 25

	for start := 0; start < turns; start += turnsPerTx {
		end := min(start+turnsPerTx, turns)
		if err := st.Write(ctx, func(tx *store.Tx) error {
			for t := start; t < end; t++ {
				userID := id.NewEntry()
				runID := id.NewRun()

				userMsg := chats.Message{
					Role:  chats.RoleUser,
					Parts: []chats.Part{{Type: chats.PartText, Text: text(seedBase+t, 300)}},
				}
				if _, err := store.Append(ctx, tx, chatID, userID, head, runID, userMsg); err != nil {
					return err
				}
				if err := store.AdmitRun(ctx, tx, runID, chatID, userID); err != nil {
					return err
				}
				parent := userID

				for step := range steps {
					idx := t*max(10, steps) + step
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
							{Type: chats.PartThinking, Text: text(seedBase+idx+1, 160)},
							{Type: chats.PartText, Text: text(seedBase+idx, 200)},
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
						Parts:   []chats.Part{{Type: chats.PartText, Text: text(seedBase+idx+7, 4000)}},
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
					Parts: []chats.Part{{Type: chats.PartText, Text: text(seedBase+t+50, 1500)}},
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
			return id.Chat{}, err
		}
	}

	return chatID, nil
}

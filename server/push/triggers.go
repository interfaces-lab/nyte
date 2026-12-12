package push

import (
	"cmp"
	"context"
	"encoding/json/v2"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/interfaces-lab/nyte/server/activity"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/settings"
	"github.com/interfaces-lab/nyte/server/store"
)

const (
	// renewEvery sends a Live Activity that shows something again, so its
	// stale date keeps moving while the server is up.
	renewEvery = 10 * time.Minute
	staleAfter = 15 * time.Minute

	glanced     = 3
	glanceRows  = 50
	titleLimit  = 80
	reasonLimit = 120
)

// props is what a Live Activity shows: its content state's props.
type props struct {
	Server       string      `json:"server"`
	Waiting      []propsChat `json:"waiting"`
	Working      []propsChat `json:"working"`
	WaitingCount int         `json:"waiting_count"`
	WorkingCount int         `json:"working_count"`
}

type propsChat struct {
	Chat  id.Chat       `json:"chat"`
	Title string        `json:"title"`
	Kind  activity.Kind `json:"kind,omitzero"`
	Since int64         `json:"since,omitzero"`
}

func (g props) empty() bool { return g.WaitingCount+g.WorkingCount == 0 }

// switches are the notifications.* settings.
type switches struct {
	enabled, waiting, done, failed, subagents bool
}

type alert struct {
	category string
	title    string
	body     string
	chat     id.Chat
	extra    map[string]string
}

type endedRun struct {
	run store.Run
	on  switches
}

// shown is what a Live Activity token was last sent.
type shown struct {
	key     string
	waiting int
}

func (p *Push) run(ctx context.Context) {
	listed, forget := p.opts.Store.WatchList()
	defer forget()
	renew := time.NewTicker(renewEvery)
	defer renew.Stop()

	records, _ := p.opts.Activity.Records()
	asked := blockedIDs(records)
	sent := map[string]shown{}
	started := map[string]bool{}

	for {
		records, changed := p.opts.Activity.Records()
		_, set, _ := p.opts.Settings.Values(ctx, settings.Server) // step says why it couldn't read them
		asked = p.step(ctx, records, asked, sent, started)

		select {
		case <-ctx.Done():
			return
		case <-listed:
		case <-changed:
		case <-set:
		case <-p.woken:
		case <-renew.C:
			clear(sent)
		}
	}
}

// step sends the alerts for the runs that ended and the records that started
// waiting since the last step, then each Live Activity what it should show.
// It answers with the blocked records it has seen.
func (p *Push) step(ctx context.Context, records []activity.Record, asked map[string]bool, sent map[string]shown, started map[string]bool) map[string]bool {
	p.mu.Lock()
	ended := p.ended
	p.ended = nil
	p.mu.Unlock()

	signer, on, err := p.read(ctx)
	if err != nil {
		p.opts.Log.Warn("couldn't read the push settings", "error", err)
		return asked
	}
	now := blockedIDs(records)
	devices := p.registered()
	if !signer.complete() || len(devices) == 0 {
		return now
	}

	var alerts []alert
	for _, end := range ended {
		if a, ok := p.runAlert(ctx, end.on, end.run); ok {
			alerts = append(alerts, a)
		}
	}
	for _, record := range records {
		if !now[record.ID] || asked[record.ID] {
			continue
		}
		if a, ok := p.waitingAlert(ctx, on, record); ok {
			alerts = append(alerts, a)
		}
	}
	for _, a := range alerts {
		for _, d := range devices {
			if d.Token != "" && !p.inFront(d.Key) {
				p.tell(ctx, signer, d, a)
			}
		}
	}
	if !slices.ContainsFunc(devices, func(d registration) bool { return d.Activity != "" || d.Start != "" }) {
		return now
	}

	glance, err := p.glance(ctx, records)
	if err != nil {
		p.opts.Log.Warn("couldn't read what the Live Activity shows", "error", err)
		return now
	}
	if glance.empty() {
		clear(started)
	}
	p.show(ctx, signer, glance, sent, started)
	return now
}

func blockedIDs(records []activity.Record) map[string]bool {
	ids := map[string]bool{}
	for _, record := range records {
		if record.State == activity.StateBlocked && record.Chat != nil {
			ids[record.ID] = true
		}
	}
	return ids
}

func (p *Push) read(ctx context.Context) (credentials, switches, error) {
	values, _, err := p.opts.Settings.Values(ctx, settings.Server)
	if err != nil {
		return credentials{}, switches{}, err
	}
	text := func(id string) string {
		var s string
		_ = json.Unmarshal(values[id], &s)
		return strings.TrimSpace(s)
	}
	on := func(id string) bool { return string(values[id]) == "true" }
	return credentials{key: text(SettingKey), keyID: text(SettingKeyID), teamID: text(SettingTeamID)},
		switches{enabled: on("notifications.enabled"), waiting: on("notifications.waiting"), done: on("notifications.done"), failed: on("notifications.failed"), subagents: on("notifications.subagents")},
		nil
}

func (p *Push) chat(ctx context.Context, chat id.Chat) (store.Chat, bool) {
	var found store.Chat
	var ok bool
	err := p.opts.Store.Read(ctx, func(from *store.Snapshot) error {
		var err error
		found, ok, err = store.GetChat(ctx, from, chat)
		return err
	})
	return found, ok && err == nil
}

func (p *Push) runAlert(ctx context.Context, on switches, run store.Run) (alert, bool) {
	var body, category string
	switch {
	case !on.enabled || run.Compact != nil:
		return alert{}, false
	case run.Status == store.RunCompleted && on.done:
		category, body = "done", "Done"
	case run.Status == store.RunFailed && on.failed:
		category, body = "failed", "Failed: "+clip(strings.Join(strings.Fields(run.Error), " "), reasonLimit)
	default:
		return alert{}, false
	}
	chat, ok := p.chat(ctx, run.Chat)
	if !ok || chat.Archived || (chat.Parent != nil && !on.subagents) {
		return alert{}, false
	}
	return alert{category: category, title: titled(chat.Title), body: body, chat: chat.ID, extra: map[string]string{"run": run.ID.String()}}, true
}

func (p *Push) waitingAlert(ctx context.Context, on switches, record activity.Record) (alert, bool) {
	if !on.enabled || !on.waiting {
		return alert{}, false
	}
	chat, ok := p.chat(ctx, *record.Chat)
	if !ok || chat.Archived {
		return alert{}, false
	}
	body := map[activity.Kind]string{activity.KindPermission: "Needs your approval", activity.KindSecret: "Needs a secret", activity.KindAuth: "Needs you to sign in"}[record.Kind]
	return alert{category: "needs-you", title: titled(chat.Title), body: cmp.Or(body, "Needs your answer"), chat: chat.ID, extra: map[string]string{"record": record.ID, "kind": string(record.Kind)}}, true
}

// tell sends d an alert, and forgets d's device token when APNs says it no
// longer reaches the app.
func (p *Push) tell(ctx context.Context, signer credentials, d registration, a alert) {
	got, err := p.deliver(ctx, signer, d, a)
	p.answered(ctx, d, d.Token, got, err)
}

func (p *Push) deliver(ctx context.Context, signer credentials, d registration, a alert) (answer, error) {
	nyte := map[string]string{"server": p.opts.ServerID, "event": a.category}
	aps := map[string]any{"alert": map[string]string{"title": a.title, "body": a.body}, "sound": "default", "category": a.category}
	if a.chat != (id.Chat{}) {
		nyte["chat"] = a.chat.String()
		aps["thread-id"] = a.chat.String()
	}
	for k, v := range a.extra {
		if v != "" {
			nyte[k] = v
		}
	}
	return p.apple.send(ctx, signer, notification{
		token: d.Token, topic: d.Topic, environment: d.Environment,
		pushType: "alert", priority: 10,
		payload: map[string]any{"aps": aps, "nyte": nyte},
	})
}

// answered logs a push APNs didn't take, without its token, and forgets
// token when it no longer reaches the app.
func (p *Push) answered(ctx context.Context, d registration, token string, got answer, err error) {
	switch {
	case err != nil:
		p.opts.Log.Warn("couldn't reach APNs", "device", d.Name, "error", err)
		return
	case got.ok():
		return
	}
	p.opts.Log.Warn("APNs refused a push", "device", d.Name, "status", got.status, "reason", got.reason)
	if !got.gone() {
		return
	}
	err = p.change(ctx, func(devices map[string]registration) bool {
		kept, ok := devices[d.Key]
		if !ok {
			return false
		}
		switch token {
		case kept.Token:
			kept.Token = ""
		case kept.Activity:
			kept.Activity = ""
		case kept.Start:
			kept.Start, kept.AttributesType, kept.Attributes = "", "", nil
		default:
			return false
		}
		devices[d.Key] = kept
		if kept.Token == "" && kept.Activity == "" && kept.Start == "" {
			delete(devices, d.Key)
		}
		return true
	})
	if err != nil {
		p.opts.Log.Error("couldn't forget a push token APNs refused", "device", d.Name, "error", err)
	}
}

// glance reads what a Live Activity shows: the chats whose agents wait on the
// owner, then the chats no agent started whose runs are going.
func (p *Push) glance(ctx context.Context, records []activity.Record) (props, error) {
	g := props{Server: p.opts.ServerID, Waiting: []propsChat{}, Working: []propsChat{}}
	err := p.opts.Store.Read(ctx, func(from *store.Snapshot) error {
		waiting := map[id.Chat]bool{}
		for _, record := range records {
			if record.State != activity.StateBlocked || record.Chat == nil || record.Late || waiting[*record.Chat] {
				continue
			}
			chat, found, err := store.GetChat(ctx, from, *record.Chat)
			if err != nil {
				return err
			}
			if !found || chat.Archived {
				continue
			}
			waiting[chat.ID] = true
			if g.WaitingCount++; len(g.Waiting) < glanced {
				g.Waiting = append(g.Waiting, propsChat{Chat: chat.ID, Title: titled(chat.Title), Kind: record.Kind})
			}
		}

		rows, err := store.RootRows(ctx, from, store.Top, glanceRows)
		if err != nil {
			return err
		}
		for _, row := range rows {
			if !row.Status.Live() || waiting[row.ID] {
				continue
			}
			if g.WorkingCount++; len(g.Working) >= glanced {
				continue
			}
			working := propsChat{Chat: row.ID, Title: titled(row.Title)}
			if run, live, err := store.LiveRun(ctx, from, row.ID); err != nil {
				return err
			} else if live {
				working.Since = run.CreatedAt.Unix()
			}
			g.Working = append(g.Working, working)
		}
		return nil
	})
	return g, err
}

// show sends each device's Live Activity the glance it hasn't been sent:
// an update, an end once nothing works or waits, or a start when the device
// has only a push-to-start token.
func (p *Push) show(ctx context.Context, signer credentials, g props, sent map[string]shown, started map[string]bool) {
	encoded, err := json.Marshal(g)
	if err != nil {
		return
	}
	key := string(encoded)
	for _, d := range p.registered() {
		if p.inFront(d.Key) {
			continue
		}
		switch {
		case d.Activity != "":
			delete(started, d.Key)
			before, had := sent[d.Activity]
			if had && before.key == key {
				continue
			}
			event, priority := "update", 5
			if g.empty() {
				event, priority = "end", 10
			} else if g.WaitingCount > before.waiting {
				priority = 10
			}
			got, err := p.activity(ctx, signer, d, d.Activity, event, priority, g)
			if err == nil && got.ok() {
				sent[d.Activity] = shown{key: key, waiting: g.WaitingCount}
			}
			if event == "end" && err == nil && got.ok() {
				p.forgetActivity(ctx, d)
			}
			p.answered(ctx, d, d.Activity, got, err)
		case d.Start != "" && !g.empty() && !started[d.Key]:
			started[d.Key] = true
			got, err := p.activity(ctx, signer, d, d.Start, "start", 10, g)
			p.answered(ctx, d, d.Start, got, err)
		}
	}
}

// forgetActivity forgets the token of the Live Activity the server just ended.
func (p *Push) forgetActivity(ctx context.Context, d registration) {
	err := p.change(ctx, func(devices map[string]registration) bool {
		kept, ok := devices[d.Key]
		if !ok || kept.Activity != d.Activity {
			return false
		}
		kept.Activity = ""
		devices[d.Key] = kept
		if kept.Token == "" && kept.Start == "" {
			delete(devices, d.Key)
		}
		return true
	})
	if err != nil {
		p.opts.Log.Error("couldn't forget an ended Live Activity's token", "device", d.Name, "error", err)
	}
}

func (p *Push) activity(ctx context.Context, signer credentials, d registration, token, event string, priority int, g props) (answer, error) {
	now := time.Now()
	aps := map[string]any{"timestamp": now.Unix(), "event": event, "content-state": map[string]any{"props": g}}
	switch event {
	case "end":
		aps["dismissal-date"] = now.Unix()
	case "start":
		aps["attributes-type"] = d.AttributesType
		aps["attributes"] = d.Attributes
		lead, body := propsChat{}, "Working"
		if len(g.Waiting) > 0 {
			lead, body = g.Waiting[0], "Needs you"
		} else if len(g.Working) > 0 {
			lead = g.Working[0]
		}
		aps["alert"] = map[string]string{"title": lead.Title, "body": body}
		aps["stale-date"] = now.Add(staleAfter).Unix()
	default:
		aps["stale-date"] = now.Add(staleAfter).Unix()
	}
	return p.apple.send(ctx, signer, notification{
		token: token, topic: d.Topic + ".push-type.liveactivity", environment: d.Environment,
		pushType: "liveactivity", priority: priority,
		payload: map[string]any{"aps": aps},
	})
}

func titled(title string) string {
	return clip(cmp.Or(strings.TrimSpace(title), "New chat"), titleLimit)
}

func clip(s string, limit int) string {
	if utf8.RuneCountInString(s) <= limit {
		return s
	}
	runes := []rune(s)
	return string(runes[:limit-1]) + "…"
}

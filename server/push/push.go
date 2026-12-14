// Package push sends the owner's paired phones what the server would show
// them if they were looking: an alert when a chat needs them or a run ends,
// and their Live Activity's content, through Apple's push service with the
// owner's own APNs key.
package push

import (
	"cmp"
	"context"
	"fmt"
	"log/slog"
	"maps"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/google/jsonschema-go/jsonschema"

	"github.com/interfaces-lab/nyte/server/activity"
	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/settings"
	"github.com/interfaces-lab/nyte/server/store"
)

const (
	kept = "push_devices"

	// The settings that hold the owner's APNs key. The key is a secret
	// setting, so no client is ever sent it.
	SettingKey    = "push.apns_key"
	SettingKeyID  = "push.apns_key_id"
	SettingTeamID = "push.apns_team_id"
)

// Settings are the server settings push declares.
var Settings = []settings.Declaration{
	{ID: SettingKey, Title: "APNs key", Description: "The whole contents of the .p8 file of an Apple Push Notifications key from the Apple Developer account that signs the Nyte iPhone app, from -----BEGIN PRIVATE KEY----- to -----END PRIVATE KEY-----. With the key ID and team ID below, the server sends paired iPhones their alerts and Live Activity updates itself. It is kept here and never sent to a client.", Section: "Push", Type: settings.TypeSecret},
	{ID: SettingKeyID, Title: "APNs key ID", Description: "The 10-character Key ID Apple shows beside the key.", Section: "Push", Type: settings.TypeText},
	{ID: SettingTeamID, Title: "Apple team ID", Description: "The 10-character Team ID of the Apple Developer account the key and the app belong to.", Section: "Push", Type: settings.TypeText},
}

// Environment is the APNs environment a build of the app was signed for.
type Environment string

const (
	EnvironmentSandbox    Environment = "sandbox"
	EnvironmentProduction Environment = "production"
)

func (Environment) JSONSchema() *jsonschema.Schema {
	return &jsonschema.Schema{Type: "string", Enum: []any{EnvironmentSandbox, EnvironmentProduction}}
}

// registration is what a paired device registered, kept by its node key.
type registration struct {
	Key            string         `json:"key"`
	Name           string         `json:"name"`
	Topic          string         `json:"topic"`
	Environment    Environment    `json:"environment"`
	Token          string         `json:"token,omitzero"`
	Activity       string         `json:"activity,omitzero"`
	Start          string         `json:"start,omitzero"`
	AttributesType string         `json:"attributes_type,omitzero"`
	Attributes     api.JSONObject `json:"attributes,omitzero"`
	UpdatedAt      time.Time      `json:"updated_at"`
}

// Options are what a Push reads and where it sends.
type Options struct {
	Store    *store.Store
	Settings *settings.Settings
	Activity *activity.Activity
	ServerID string
	APNs     APNs
	Log      *slog.Logger

	// Name answers with what the owner calls the server now.
	Name func() string
}

// Push keeps the paired devices' push tokens and sends them pushes.
type Push struct {
	opts  Options
	apple *apns

	mu      sync.Mutex
	devices map[string]registration
	front   map[string]int
	ended   []endedRun
	woken   chan struct{}

	stop    context.CancelFunc
	stopped chan struct{}
}

func New(opts Options) *Push {
	if opts.Log == nil {
		opts.Log = slog.New(slog.DiscardHandler)
	}
	return &Push{
		opts:    opts,
		apple:   newAPNs(opts.APNs),
		devices: map[string]registration{},
		front:   map[string]int{},
		woken:   make(chan struct{}, 1),
	}
}

var (
	hexToken  = regexp.MustCompile(`^[0-9a-fA-F]{32,512}$`)
	bundleID  = regexp.MustCompile(`^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$`)
	swiftType = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_.]{0,127}$`)
)

const attributesLimit = 2 << 10

type registerParams struct {
	api.Object

	Topic          string         `json:"topic" jsonschema:"the app's bundle ID, such as dev.nyte.ios: the topic APNs delivers the device's pushes to"`
	Environment    Environment    `json:"environment" jsonschema:"the aps-environment the build was signed with: sandbox for a development build, production for TestFlight, preview and App Store builds. A token works only in its own environment."`
	Token          string         `json:"token,omitzero" jsonschema:"the device token iOS gave the app for remote notifications, in hex; without it the device gets no alerts"`
	ActivityToken  string         `json:"activity_token,omitzero" jsonschema:"the push token of the app's running Live Activity, in hex; without it the server updates no Live Activity on the device"`
	StartToken     string         `json:"start_token,omitzero" jsonschema:"the Live Activity push-to-start token, in hex (iOS 17.2 and later), so the server can start the activity while the app is in the background"`
	AttributesType string         `json:"attributes_type,omitzero" jsonschema:"with start_token, the name of the ActivityAttributes type the server starts"`
	Attributes     api.JSONObject `json:"attributes,omitzero" jsonschema:"with start_token, the activity's attributes as ActivityKit decodes them, up to 2 KB"`
}

// Registered is a device's registration as push.devices shows it: what it
// can be sent, never its tokens.
type Registered struct {
	Device      string      `json:"device" jsonschema:"the device's node key, as server.pairing.watch names it"`
	Name        string      `json:"name"`
	Topic       string      `json:"topic"`
	Environment Environment `json:"environment"`
	Alerts      bool        `json:"alerts,omitzero" jsonschema:"it registered a device token, so it gets alerts"`
	Activity    bool        `json:"activity,omitzero" jsonschema:"it registered a running Live Activity's push token"`
	Start       bool        `json:"start,omitzero" jsonschema:"it registered a push-to-start token"`
	Foreground  bool        `json:"foreground,omitzero" jsonschema:"it holds push.foreground now, so it is sent nothing"`
	UpdatedAt   time.Time   `json:"updated_at"`
}

type devicesResult struct {
	api.Object

	Devices []Registered `json:"devices"`
}

// Tried is how a test push went for one device.
type Tried struct {
	Device string `json:"device"`
	Name   string `json:"name"`
	Sent   bool   `json:"sent,omitzero"`
	Error  string `json:"error,omitzero" jsonschema:"why APNs didn't take it, such as BadDeviceToken or InvalidProviderToken"`
}

type testResult struct {
	api.Object

	Devices []Tried `json:"devices"`
}

func (p *Push) Methods() []api.Method {
	return []api.Method{
		api.Define("push.register", registerDescription, p.register, api.Repeatable),
		api.Define("push.unregister", "Remove this device's push registration: the server sends it no more alerts and updates no Live Activity on it. Only a device paired over the tailnet has one; unpairing a device removes its registration too. Removing one that isn't there changes nothing.", p.unregister, api.Repeatable),
		api.Define("push.devices", "Read the devices registered for pushes: each one's node key and name, the app and APNs environment it registered, which of its tokens the server holds, and whether it is in the foreground now. The tokens themselves are never sent.", p.list, api.Repeatable),
		api.Stream("push.foreground", "Hold this call while the app is in the foreground, and cancel it when the app goes to the background. The first event says the server has it. While it is held, the device is sent no alerts and no Live Activity updates, since its open connection already shows the same things; once it ends, the server sends the device's Live Activity what it missed. A connection that closes ends it too. Only a device paired over the tailnet holds one.", p.foreground, api.Repeatable),
		api.Define("push.test", "Send every device registered with a device token an alert that says pushes work, and answer with how each went: sent, or APNs's reason, such as BadDeviceToken for a token of the other environment or InvalidProviderToken for a wrong key ID or team ID. Fails with conflict until push.apns_key, push.apns_key_id and push.apns_team_id are set.", p.test),
	}
}

const registerDescription = `Register this device for pushes, replacing what it registered before. Only a device paired over the tailnet registers, and its registration goes when it is unpaired. Call it again whenever iOS gives the app a new token: on launch, when a Live Activity's push token changes, and when the activity ends (leave activity_token out then). The server sends pushes only once the owner has set push.apns_key, push.apns_key_id and push.apns_team_id.

Alerts go to token with apns-push-type alert. The payload is {"aps":{"alert":{"title","body"},"sound":"default","category","thread-id"},"nyte":{"server","chat","event",...}}: thread-id is the chat's ID, and nyte.server is the server's ID, as server.version reports it. category is one of:
- needs-you: an agent waits on the owner. nyte.record is the activity record's ID, to answer with activity.act, and nyte.kind its kind: question, permission, secret or auth. The body is "Needs your answer", "Needs your approval", "Needs a secret" or "Needs you to sign in".
- done: a run completed (notifications.done). nyte.run is the run's ID. The body is "Done".
- failed: a run failed (notifications.failed). nyte.run is the run's ID. The body is "Failed: " and the run's error on one line, cut to 120 characters.
- test: push.test.
The title is the chat's title, or "New chat". Alerts follow notifications.enabled, notifications.waiting, notifications.done and notifications.failed; a done or failed chat an agent started alerts only with notifications.subagents; an archived chat never alerts. A stopped run sends nothing.

Live Activity pushes go to activity_token, or to start_token to start one, with apns-push-type liveactivity and the topic followed by .push-type.liveactivity, whenever what the activity shows changes, and every 10 minutes while something is shown. Their aps is {"timestamp","event","content-state":{"props":{...}},"stale-date"}: the content state of a Voltra dynamic Live Activity. event is update; start, with attributes-type, attributes and an alert, when only start_token is registered; or end, with dismissal-date, once nothing works or waits, after which the server forgets activity_token. stale-date is 15 minutes on, so an activity whose server has gone dims. props is {"server","waiting":[{"chat","title","kind"}],"working":[{"chat","title","since"}],"waiting_count","working_count"}: the chats whose agents wait on the owner, then the chats no agent started whose runs are going, up to three of each with their counts, since being when the run was queued, in Unix seconds.`

func (p *Push) register(ctx context.Context, owner api.Owner, params registerParams) (api.None, error) {
	if owner.Device == nil {
		return api.None{}, notDevice("push.register")
	}
	for name, token := range map[string]string{"token": params.Token, "activity_token": params.ActivityToken, "start_token": params.StartToken} {
		if token != "" && !hexToken.MatchString(token) {
			return api.None{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("push.register: %s isn't a push token: give the bytes iOS gave the app in hex", name)}
		}
	}
	switch {
	case !bundleID.MatchString(params.Topic):
		return api.None{}, &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("push.register: topic is %q; give the app's bundle ID, such as dev.nyte.ios", params.Topic)}
	case params.Token == "" && params.ActivityToken == "" && params.StartToken == "":
		return api.None{}, &api.Error{Code: api.CodeBadRequest, Message: "push.register: give token, activity_token or start_token; push.unregister removes a registration"}
	case params.StartToken != "" && (!swiftType.MatchString(params.AttributesType) || params.Attributes == nil):
		return api.None{}, &api.Error{Code: api.CodeBadRequest, Message: "push.register: start_token needs attributes_type, the ActivityAttributes type's name, and attributes, the object the activity starts with"}
	case params.StartToken == "" && (params.AttributesType != "" || params.Attributes != nil):
		return api.None{}, &api.Error{Code: api.CodeBadRequest, Message: "push.register: attributes_type and attributes go with start_token"}
	case len(params.Attributes) > attributesLimit:
		return api.None{}, &api.Error{Code: api.CodeBadRequest, Message: "push.register: attributes are over 2 KB, more than a push carries"}
	}

	return api.None{}, p.change(ctx, func(devices map[string]registration) bool {
		devices[owner.Device.Key] = registration{
			Key:            owner.Device.Key,
			Name:           owner.Device.Name,
			Topic:          params.Topic,
			Environment:    params.Environment,
			Token:          strings.ToLower(params.Token),
			Activity:       strings.ToLower(params.ActivityToken),
			Start:          strings.ToLower(params.StartToken),
			AttributesType: params.AttributesType,
			Attributes:     params.Attributes,
			UpdatedAt:      time.Now().UTC(),
		}
		return true
	})
}

func (p *Push) unregister(ctx context.Context, owner api.Owner, _ api.None) (api.None, error) {
	if owner.Device == nil {
		return api.None{}, notDevice("push.unregister")
	}
	return api.None{}, p.change(ctx, func(devices map[string]registration) bool {
		_, had := devices[owner.Device.Key]
		delete(devices, owner.Device.Key)
		return had
	})
}

func (p *Push) list(context.Context, api.Owner, api.None) (devicesResult, error) {
	p.mu.Lock()
	defer p.mu.Unlock()

	listed := devicesResult{Devices: []Registered{}}
	for _, key := range slices.Sorted(maps.Keys(p.devices)) {
		d := p.devices[key]
		listed.Devices = append(listed.Devices, Registered{
			Device: d.Key, Name: d.Name, Topic: d.Topic, Environment: d.Environment,
			Alerts: d.Token != "", Activity: d.Activity != "", Start: d.Start != "",
			Foreground: p.front[d.Key] > 0, UpdatedAt: d.UpdatedAt,
		})
	}
	return listed, nil
}

func (p *Push) foreground(ctx context.Context, owner api.Owner, _ api.None, emit func(api.None) error) (api.None, error) {
	if owner.Device == nil {
		return api.None{}, notDevice("push.foreground")
	}
	key := owner.Device.Key

	p.mu.Lock()
	p.front[key]++
	p.mu.Unlock()
	defer func() {
		p.mu.Lock()
		if p.front[key]--; p.front[key] == 0 {
			delete(p.front, key)
		}
		p.mu.Unlock()
		p.wake()
	}()

	if err := emit(api.None{}); err != nil {
		return api.None{}, err
	}
	<-ctx.Done()
	return api.None{}, ctx.Err()
}

func (p *Push) test(ctx context.Context, _ api.Owner, _ api.None) (testResult, error) {
	signer, _, err := p.read(ctx)
	if err != nil {
		return testResult{}, err
	}
	if !signer.complete() {
		return testResult{}, &api.Error{Code: api.CodeConflict, Message: "push.test: set push.apns_key, push.apns_key_id and push.apns_team_id first"}
	}
	if _, err := parseKey(signer.key); err != nil {
		return testResult{}, &api.Error{Code: api.CodeConflict, Message: "push.test: " + err.Error()}
	}

	result := testResult{Devices: []Tried{}}
	for _, d := range p.registered() {
		if d.Token == "" {
			continue
		}
		tried := Tried{Device: d.Key, Name: d.Name}
		got, err := p.deliver(ctx, signer, d, alert{category: "test", title: "Nyte", body: "Pushes from " + p.opts.Name() + " reach this device."})
		switch {
		case err != nil:
			tried.Error = err.Error()
		case got.ok():
			tried.Sent = true
		default:
			tried.Error = cmp.Or(got.reason, got.String())
		}
		result.Devices = append(result.Devices, tried)
	}
	return result, nil
}

func notDevice(method string) error {
	return &api.Error{Code: api.CodeBadRequest, Message: method + ": only a device paired over the tailnet registers for pushes, and this connection isn't one"}
}

// Keep drops the registrations of the devices not in paired: the node keys
// of every device paired now.
func (p *Push) Keep(paired []string) {
	err := p.change(context.Background(), func(devices map[string]registration) bool {
		before := len(devices)
		maps.DeleteFunc(devices, func(key string, _ registration) bool { return !slices.Contains(paired, key) })
		return len(devices) != before
	})
	if err != nil {
		p.opts.Log.Error("couldn't forget the push registrations of unpaired devices", "error", err)
	}
}

// Ended takes a run that ended, as the store's Ended hook, with the
// notifications.* settings as they are when it ends.
func (p *Push) Ended(run store.Run) {
	_, on, err := p.read(context.Background())
	if err != nil {
		p.opts.Log.Warn("couldn't read the notification settings for a run that ended", "run", run.ID, "error", err)
		return
	}
	p.mu.Lock()
	p.ended = append(p.ended, endedRun{run: run, on: on})
	p.mu.Unlock()
	p.wake()
}

// change applies edit to a copy of the registrations and, when edit says it
// changed them, saves the copy and keeps it once it is saved.
func (p *Push) change(ctx context.Context, edit func(map[string]registration) bool) error {
	p.mu.Lock()
	defer p.mu.Unlock()

	devices := maps.Clone(p.devices)
	if !edit(devices) {
		return nil
	}
	if err := p.opts.Store.Write(ctx, func(tx *store.Tx) error { return store.PutSetting(ctx, tx, kept, devices) }); err != nil {
		return err
	}
	p.devices = devices
	p.wake()
	return nil
}

func (p *Push) registered() []registration {
	p.mu.Lock()
	defer p.mu.Unlock()
	return slices.SortedFunc(maps.Values(p.devices), func(a, b registration) int { return strings.Compare(a.Key, b.Key) })
}

func (p *Push) inFront(key string) bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.front[key] > 0
}

func (p *Push) wake() {
	select {
	case p.woken <- struct{}{}:
	default:
	}
}

// Start loads the registrations and sends pushes until Close.
func (p *Push) Start() error {
	ctx, stop := context.WithCancel(context.Background())
	var devices map[string]registration
	err := p.opts.Store.Read(ctx, func(from *store.Snapshot) error {
		var err error
		devices, err = store.Setting[map[string]registration](ctx, from, kept)
		return err
	})
	if err != nil {
		stop()
		return err
	}
	p.mu.Lock()
	if devices != nil {
		p.devices = devices
	}
	p.mu.Unlock()

	p.stop, p.stopped = stop, make(chan struct{})
	go func() {
		defer close(p.stopped)
		p.run(ctx)
	}()
	return nil
}

// Close stops sending and waits for a push in flight.
func (p *Push) Close() {
	if p.stop == nil {
		return
	}
	p.stop()
	<-p.stopped
}

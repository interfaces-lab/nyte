package connections_test

import (
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/client"
	"github.com/interfaces-lab/nyte/server/connections"
)

func echoService() (*api.Service, api.Callback[text, text, text]) {
	service := api.NewService[api.Owner]("echo", "Say things back.")
	return service, api.StreamCallback[text, text, text](service, "echo.say", "Send the text back as an event, then answer with it.")
}

func serving(t *testing.T, socket string, answer client.Answer, services ...string) *client.Client {
	t.Helper()
	c, err := client.DialServing(t.Context(), socket, answer, services...)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = c.Close() })
	return c
}

func saying(name string) client.Answer {
	return func(_ context.Context, _ string, params jsontext.Value, emit func(any) error) (any, error) {
		if err := emit(params); err != nil {
			return nil, err
		}
		var said text
		if err := json.Unmarshal(params, &said); err != nil {
			return nil, err
		}
		return text{Text: name + " " + said.Text}, nil
	}
}

func servedWithin(t *testing.T, service *api.Service, changed <-chan struct{}) <-chan struct{} {
	t.Helper()
	select {
	case <-changed:
	case <-t.Context().Done():
		t.Fatal("the connection never started or stopped serving")
	}
	_, next := service.Served()
	return next
}

func TestTheLatestConnectionServingAServiceAnswersItsCalls(t *testing.T) {
	t.Parallel()

	service, say := echoService()
	socket, _ := serve(t, service.Method())

	_, changed := service.Served()
	serving(t, socket, saying("first"), "echo")
	changed = servedWithin(t, service, changed)
	second := serving(t, socket, saying("second"), "echo")
	changed = servedWithin(t, service, changed)

	var events []string
	answer, err := say.Call(t.Context(), text{Text: "hi"}, func(event text) error {
		events = append(events, event.Text)
		return nil
	})
	if err != nil || answer.Text != "second hi" || len(events) != 1 || events[0] != "hi" {
		t.Fatalf("the call answered %q with the events %q and %v, want second hi after the event hi", answer.Text, events, err)
	}

	if err := second.Close(); err != nil {
		t.Fatal(err)
	}
	servedWithin(t, service, changed)

	if answer, err = say.Call(t.Context(), text{Text: "again"}, func(text) error { return nil }); err != nil || answer.Text != "first again" {
		t.Errorf("after the latest connection left, the call answered %q and %v, want the first connection's first again", answer.Text, err)
	}
}

func TestAConnectionServesMultipleServicesAndReconnects(t *testing.T) {
	t.Parallel()

	browser := api.NewService[api.Owner]("browser", "Drive browser pages.")
	act := api.DefineCallback[text, text](browser, "browser.act", "Do one browser action.")
	canvas := api.NewService[api.Owner]("canvas", "Render a canvas.")
	render := api.DefineCallback[text, text](canvas, "canvas.render", "Render one canvas.")

	socket, _ := serve(t, browser.Method(), canvas.Method())

	_, browserChanged := browser.Served()
	_, canvasChanged := canvas.Served()

	hold := make(chan struct{})
	var (
		browserBlocked = make(chan struct{})
		canvasBlocked  = make(chan struct{})
		blockNext      atomic.Bool
	)
	handler := func(tag string) client.Answer {
		return func(ctx context.Context, method string, params jsontext.Value, _ func(any) error) (any, error) {
			if blockNext.Load() {
				if method == "browser.act" {
					close(browserBlocked)
				} else {
					close(canvasBlocked)
				}
				select {
				case <-ctx.Done():
					return nil, ctx.Err()
				case <-hold:
				}
			}
			var p text
			if err := json.Unmarshal(params, &p); err != nil {
				return nil, err
			}
			return text{Text: tag + ":" + method + ":" + p.Text}, nil
		}
	}

	first := serving(t, socket, handler("first"), "browser", "canvas")
	browserChanged = servedWithin(t, browser, browserChanged)
	canvasChanged = servedWithin(t, canvas, canvasChanged)

	var (
		wg                    sync.WaitGroup
		browserRes, canvasRes text
		browserErr, canvasErr error
	)
	wg.Go(func() { browserRes, browserErr = act.Call(t.Context(), text{Text: "open"}, nil) })
	wg.Go(func() { canvasRes, canvasErr = render.Call(t.Context(), text{Text: "chart"}, nil) })
	wg.Wait()
	if browserErr != nil || browserRes.Text != "first:browser.act:open" {
		t.Fatalf("browser.act = %q, %v; want first:browser.act:open", browserRes.Text, browserErr)
	}
	if canvasErr != nil || canvasRes.Text != "first:canvas.render:chart" {
		t.Fatalf("canvas.render = %q, %v; want first:canvas.render:chart", canvasRes.Text, canvasErr)
	}

	blockNext.Store(true)
	browserDone, canvasDone := make(chan error, 1), make(chan error, 1)
	go func() { _, err := act.Call(t.Context(), text{Text: "drop"}, nil); browserDone <- err }()
	go func() { _, err := render.Call(t.Context(), text{Text: "drop"}, nil); canvasDone <- err }()
	<-browserBlocked
	<-canvasBlocked

	if err := first.Close(); err != nil {
		t.Fatal(err)
	}
	close(hold)

	if err := <-browserDone; !errors.Is(err, api.ErrAnswererGone) {
		t.Errorf("in-flight browser.act after disconnect = %v, want api.ErrAnswererGone", err)
	}
	if err := <-canvasDone; !errors.Is(err, api.ErrAnswererGone) {
		t.Errorf("in-flight canvas.render after disconnect = %v, want api.ErrAnswererGone", err)
	}

	browserChanged = servedWithin(t, browser, browserChanged)
	canvasChanged = servedWithin(t, canvas, canvasChanged)
	if served, _ := browser.Served(); served {
		t.Fatal("browser still reported served after disconnect")
	}
	if served, _ := canvas.Served(); served {
		t.Fatal("canvas still reported served after disconnect")
	}
	if _, err := act.Call(t.Context(), text{Text: "gone"}, nil); !errors.Is(err, api.ErrNotServed) {
		t.Errorf("browser.act while disconnected = %v, want api.ErrNotServed", err)
	}
	if _, err := render.Call(t.Context(), text{Text: "gone"}, nil); !errors.Is(err, api.ErrNotServed) {
		t.Errorf("canvas.render while disconnected = %v, want api.ErrNotServed", err)
	}

	blockNext.Store(false)
	serving(t, socket, handler("second"), "browser", "canvas")
	servedWithin(t, browser, browserChanged)
	servedWithin(t, canvas, canvasChanged)

	if got, err := act.Call(t.Context(), text{Text: "back"}, nil); err != nil || got.Text != "second:browser.act:back" {
		t.Errorf("after reconnect, browser.act = %q, %v; want second:browser.act:back", got.Text, err)
	}
	if got, err := render.Call(t.Context(), text{Text: "back"}, nil); err != nil || got.Text != "second:canvas.render:back" {
		t.Errorf("after reconnect, canvas.render = %q, %v; want second:canvas.render:back", got.Text, err)
	}
}

func TestAnAlreadyCanceledCallIsNotSentToTheServingConnection(t *testing.T) {
	t.Parallel()

	service, say := echoService()
	socket, _ := serve(t, service.Method())

	var calls atomic.Int32
	_, changed := service.Served()
	serving(t, socket, func(context.Context, string, jsontext.Value, func(any) error) (any, error) {
		calls.Add(1)
		return text{Text: "unexpected"}, nil
	}, "echo")
	servedWithin(t, service, changed)

	canceled, cancel := context.WithCancel(t.Context())
	cancel()

	if _, err := say.Call(canceled, text{Text: "skip"}, func(text) error { return nil }); !errors.Is(err, context.Canceled) {
		t.Errorf("canceled call returned %v, want context.Canceled", err)
	}
	if n := calls.Load(); n != 0 {
		t.Errorf("serving connection was invoked %d times for an already-canceled call, want 0", n)
	}
}

func TestACanceledCallAnswersOnlyOnceTheConnectionAnsweringItHas(t *testing.T) {
	t.Parallel()

	service, say := echoService()
	socket, _ := serve(t, service.Method())
	asked, stopping, release := make(chan struct{}), make(chan struct{}), make(chan struct{})
	var stopped atomic.Bool

	_, changed := service.Served()
	serving(t, socket, func(ctx context.Context, _ string, _ jsontext.Value, _ func(any) error) (any, error) {
		close(asked)
		<-ctx.Done()
		close(stopping)
		<-release
		stopped.Store(true)
		return nil, ctx.Err()
	}, "echo")
	servedWithin(t, service, changed)

	ctx, cancel := context.WithCancel(t.Context())
	called := make(chan error, 1)
	go func() {
		_, err := say.Call(ctx, text{Text: "wait"}, func(text) error { return nil })
		called <- err
	}()

	<-asked
	cancel()

	select {
	case err := <-called:
		t.Fatalf("the canceled call ended with %v before the connection answering it had stopped", err)
	case <-stopping:
	}

	close(release)

	if err := <-called; !errors.Is(err, context.Canceled) || !stopped.Load() {
		t.Errorf("the canceled call ended with %v, stopped %t; want context.Canceled once the answering connection stopped", err, stopped.Load())
	}
}

func TestCancelingACallSkipsBufferedEventsButKeepsTheFinalAnswer(t *testing.T) {
	t.Parallel()

	service, say := echoService()
	socket, _ := serve(t, service.Method(), api.Define("test.echo", "Say it back.", echo))
	_, changed := service.Served()
	sent := make(chan struct{})
	peer := serving(t, socket, func(ctx context.Context, _ string, _ jsontext.Value, emit func(any) error) (any, error) {
		for _, part := range []string{"first", "second"} {
			if err := emit(text{Text: part}); err != nil {
				return nil, err
			}
		}
		close(sent)
		<-ctx.Done()
		return text{Text: "stopped"}, nil
	}, "echo")
	servedWithin(t, service, changed)

	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	var seen []string
	result, err := say.Call(ctx, text{Text: "start"}, func(event text) error {
		seen = append(seen, event.Text)
		if len(seen) == 1 {
			<-sent
			// The echo uses the same connection, so the second event is already queued.
			if err := peer.Call(ctx, "test.echo", text{Text: "ready"}, nil); err != nil {
				t.Fatal(err)
			}
			cancel()
		}
		return nil
	})
	if err != nil || result.Text != "stopped" {
		t.Fatalf("answer %q with %v, want the final response after cancellation", result.Text, err)
	}
	if len(seen) != 1 || seen[0] != "first" {
		t.Errorf("received %q, want only the first event before cancellation", seen)
	}
}

func TestACanceledCallThatIsNeverAnsweredEndsUnanswered(t *testing.T) {
	t.Parallel()

	service, say := echoService()
	socket, _ := serve(t, service.Method())
	asked := make(chan struct{})

	_, changed := service.Served()
	serving(t, socket, func(ctx context.Context, _ string, _ jsontext.Value, _ func(any) error) (any, error) {
		close(asked)
		<-t.Context().Done()
		return nil, ctx.Err()
	}, "echo")
	servedWithin(t, service, changed)

	ctx, cancel := context.WithCancel(t.Context())
	called := make(chan error, 1)
	go func() {
		_, err := say.Call(ctx, text{Text: "wait"}, func(text) error { return nil })
		called <- err
	}()

	<-asked
	cancel()

	if err := <-called; !errors.Is(err, api.ErrUnanswered) {
		t.Errorf("a canceled call its connection never answered ended with %v, want api.ErrUnanswered", err)
	}
}

func TestAnAnswerThatDoesntFitTheCallbackIsRefused(t *testing.T) {
	t.Parallel()

	service, say := echoService()
	socket, _ := serve(t, service.Method())

	_, changed := service.Served()
	serving(t, socket, func(context.Context, string, jsontext.Value, func(any) error) (any, error) {
		return map[string]int{"text": 5}, nil
	}, "echo")
	servedWithin(t, service, changed)

	_, err := say.Call(t.Context(), text{Text: "count"}, func(text) error { return nil })
	if refused, ok := errors.AsType[*api.Error](err); !ok || refused.Code != api.CodeBadRequest {
		t.Errorf("an answer with a number for text ended the call with %v, want bad_request", err)
	}
}

func TestAnAnswerWithALoneSurrogateReachesItsCall(t *testing.T) {
	t.Parallel()

	service, say := echoService()
	socket, _ := serve(t, service.Method())

	_, changed := service.Served()
	conn, err := connections.Dial(t.Context(), socket, "echo")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.CloseNow() })
	servedWithin(t, service, changed)

	go func() {
		var asked struct {
			ID string `json:"id"`
		}
		if _, raw, err := conn.Read(t.Context()); err == nil && json.Unmarshal(raw, &asked) == nil {
			_ = conn.Write(t.Context(), websocket.MessageText, []byte(`{"id":"`+asked.ID+`","type":"response","result":{"text":"cut \ud83d"}}`))
		}
		for {
			if _, _, err := conn.Read(t.Context()); err != nil {
				return
			}
		}
	}()

	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	if answer, err := say.Call(ctx, text{Text: "cut"}, func(text) error { return nil }); err != nil || answer.Text != "cut \uFFFD" {
		t.Errorf("an answer cut inside a surrogate pair ended the call with %q and %v, want cut and U+FFFD", answer.Text, err)
	}
}

func TestOnlyTheCallerAServiceNamesMayServeIt(t *testing.T) {
	t.Parallel()

	echoSvc, _ := echoService()
	engineOnly := api.NewService[api.Engine]("engine_only", "Only the engine serves this.")
	api.DefineCallback[text, text](engineOnly, "engine_only.say", "Say it.")

	socket, _ := serve(t, echoSvc.Method(), engineOnly.Method(), api.Define("test.echo", "Say it back.", echo))

	for _, services := range [][]string{{"engine_only"}, {"nothing_here"}, {"echo", "engine_only"}, {"echo", "nothing_here"}} {
		if c, err := connections.Dial(t.Context(), socket, services...); err == nil {
			_ = c.CloseNow()
			t.Errorf("the owner's socket let a connection serve %q", services)
		}
	}

	if served, _ := engineOnly.Served(); served {
		t.Error("the engine's service is served after only the owner tried")
	}
	if served, _ := echoSvc.Served(); served {
		t.Error("echo is served after partial offers containing a refused service failed")
	}
}

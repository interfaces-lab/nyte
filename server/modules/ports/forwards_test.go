package ports_test

import (
	"io"
	"slices"
	"testing"

	"github.com/interfaces-lab/nyte/server/connections"
	"github.com/interfaces-lab/nyte/server/internal/data"
	"github.com/interfaces-lab/nyte/server/internal/nytetest"
	"github.com/interfaces-lab/nyte/server/modules/ports"
)

func listed(want ...ports.Forwarded) func(*nytetest.JSON) bool {
	return func(event *nytetest.JSON) bool {
		return slices.Equal(event.Decode[ports.Forwards]("").Forwards, want)
	}
}

func TestAForwardIsListedFromItsFirstTicketUntilItsConnectionCloses(t *testing.T) {
	t.Parallel()

	app := nytetest.New(t)
	target, port := listenTCP(t)
	go func() {
		for {
			conn, err := target.Accept()
			if err != nil {
				return
			}
			go func() {
				_, _ = io.Copy(io.Discard, conn)
				_ = conn.Close()
			}()
		}
	}()

	watch := app.Owner().Watch("ports.forwards", nil)
	if first := watch.Next(); !listed()(first) {
		t.Fatalf("first event = %s, want no forwards", first.Raw(""))
	}

	phone := app.Device("phone-key", "iPhone")
	ticket := phone.Call("ports.forward", params{"port": port, "host": "127.0.0.1"}).String("ticket")
	held := ports.Forwarded{Port: port, Host: "127.0.0.1", Device: "iPhone"}
	watch.Until(listed(held))

	stream, err := data.Dial(t.Context(), connections.Client(app.Owner().Socket()), "ws://nyte"+data.Path, ticket)
	if err != nil {
		t.Fatal(err)
	}
	carrying := held
	carrying.Connections = 1
	watch.Until(listed(carrying))

	if err := stream.CloseWrite(); err != nil {
		t.Fatal(err)
	}
	if _, err := io.ReadAll(stream); err != nil {
		t.Fatal(err)
	}
	if err := stream.Close(); err != nil {
		t.Fatal(err)
	}
	watch.Until(listed(held))

	phone.Call("ports.forward", params{"port": port, "host": "127.0.0.1"})
	app.Owner().Call("ports.forward", params{"port": port})
	watch.Until(listed(held, ports.Forwarded{Port: port, Host: "localhost"}))

	phone.Close()
	watch.Until(listed(ports.Forwarded{Port: port, Host: "localhost"}))
}

package cli

import (
	"bufio"
	"context"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/spf13/cobra"
)

// pairing is what server.pairing.watch says.
type pairing struct {
	Window *struct {
		Until    time.Time `json:"until"`
		Requests []struct {
			Device string `json:"device"`
			Name   string `json:"name"`
			Login  string `json:"login"`
			Code   string `json:"code"`
		} `json:"requests"`
	} `json:"window"`
	Devices []pairedDevice `json:"devices"`
}

type pairedDevice struct {
	Key       string    `json:"key"`
	Name      string    `json:"name"`
	Login     string    `json:"login,omitzero"`
	PairedAt  time.Time `json:"paired_at"`
	Connected int       `json:"connected"`
}

func pairCommand(e *env) *cobra.Command {
	var name string

	cmd := &cobra.Command{
		Use:   "pair",
		Short: "Show a QR code for another device to pair with, and confirm it",
		Long: "nyte server pair shows a QR code that Nyte on another device scans to ask to\n" +
			"pair, through the server's tailnet address. Once it asks, both show the same\n" +
			"code: compare them, then confirm. The code works for five minutes, for one\n" +
			"device, and Ctrl+C withdraws it.",
		Args:    noArgs,
		Example: "  Pair your phone:\n    nyte server pair\n\n  Name this server on the device:\n    nyte server pair --name Studio",
		RunE:    func(*cobra.Command, []string) error { return e.pair(name) },
	}

	cmd.Flags().StringVar(&name, "name", "", "what the device saves this server as (default this machine's name)")

	return cmd
}

func devicesCommand(e *env) *cobra.Command {
	cmd := &cobra.Command{
		Use:   "devices",
		Short: "List the devices paired with the server",
		Args:  noArgs,
		RunE:  func(*cobra.Command, []string) error { return e.devices() },
	}
	cmd.Flags().BoolVar(&e.json, "json", false, "print the devices as JSON")

	cmd.AddCommand(&cobra.Command{
		Use:   "remove <KEY>",
		Short: "Unpair a device, ending its connections",
		Args: func(cmd *cobra.Command, args []string) error {
			if len(args) == 1 && strings.HasPrefix(args[0], "nodekey:") {
				return nil
			}

			return usage(cmd.CommandPath()+" takes one device's key, nodekey: and 64 hex digits", "nyte", "server", "devices")
		},
		Example: "  Unpair a device, by the key nyte server devices shows:\n    nyte server devices remove nodekey:<HEX>",
		RunE:    func(_ *cobra.Command, args []string) error { return e.removeDevice(args[0]) },
	})

	return cmd
}

// interactive says whether a person is there to answer a question.
func (e *env) interactive() bool {
	in, ok := e.stdin.(*os.File)
	ci := os.Getenv("CI")

	return ok && isTerminal(in) && isTerminal(e.stderr) && !e.json && (ci == "" || ci == "0" || ci == "false")
}

func (e *env) pair(name string) error {
	if !e.interactive() {
		return &failure{
			reason:   "missing_input",
			exit:     exitUsage,
			headline: "Can't pair a device without a terminal to confirm it on",
			next:     []step{{label: "Make a pairing link yourself", argv: []string{"nyte", "api", "call", "server.pairing.open"}}},
		}
	}

	p, err := e.paths()
	if err != nil {
		return err
	}

	ctx, stop := stopOnSignal()
	defer stop()

	params, err := json.Marshal(map[string]string{"name": name})
	if err != nil {
		return err
	}

	answer, err := call(ctx, p, "server.pairing.open", params, answerWithin, nil)
	if refused, ok := errors.AsType[*api.Error](err); ok {
		failed := refusal("server.pairing.open", refused)
		if refused.Code == api.CodeConflict {
			failed.next = []step{{label: "Put the server on your tailnet", argv: []string{"nyte", "api", "call", "server.tailscale.enable"}}}
		}

		return failed
	}

	if err != nil {
		return err
	}

	var opened struct {
		Link  string    `json:"link"`
		QR    []string  `json:"qr"`
		Until time.Time `json:"until"`
	}

	if unreadable := json.Unmarshal(answer, &opened); unreadable != nil {
		return unreadable
	}

	_, _ = fmt.Fprint(e.stdout, drawQR(opened.QR, e.colored()))
	e.note("Scan it with Nyte on the device, then compare the codes. Ctrl+C withdraws it.")

	paired, err := e.confirmOne(ctx, p)

	// The link goes with this command, however it ends.
	_, _ = call(context.WithoutCancel(ctx), p, "server.pairing.close", nil, answerWithin, nil)

	if err != nil {
		return err
	}

	e.done("Paired "+printable(paired.Name), row{"Key", paired.Device})

	return nil
}

type confirmed struct {
	Device string
	Name   string
}

// confirmOne asks about each device that asks to pair until one is
// confirmed, the window closes, or ctx ends.
func (e *env) confirmOne(ctx context.Context, p paths) (confirmed, error) {
	events := make(chan pairing)
	watching, stopWatching := context.WithCancel(ctx)

	defer stopWatching()

	watched := make(chan error, 1)

	go func() {
		_, err := call(watching, p, "server.pairing.watch", nil, answerWithin, func(raw jsontext.Value) error {
			var seen pairing
			if err := json.Unmarshal(raw, &seen); err != nil {
				return err
			}

			select {
			case events <- seen:
				return nil
			case <-watching.Done():
				return watching.Err()
			}
		})
		watched <- err
	}()

	lines := make(chan string)

	go func() {
		read := bufio.NewScanner(e.stdin)
		for read.Scan() {
			lines <- read.Text()
		}

		close(lines)
	}()

	asked := map[string]bool{}
	opened := false

	for {
		var seen pairing

		select {
		case <-ctx.Done():
			return confirmed{}, &failure{reason: "canceled", exit: exitCanceled, headline: "Withdrew the pairing code"}
		case err := <-watched:
			return confirmed{}, err
		case seen = <-events:
		}

		if seen.Window == nil {
			if !opened {
				continue
			}

			return confirmed{}, &failure{reason: "conflict", exit: exitFailed, headline: "The pairing code expired before a device was confirmed", next: []step{{label: "Show a new one", argv: []string{"nyte", "server", "pair"}}}}
		}

		opened = true

		for _, request := range seen.Window.Requests {
			if asked[request.Device] {
				continue
			}

			asked[request.Device] = true

			who := printable(request.Name)
			if request.Login != "" {
				who += " (" + printable(request.Login) + ")"
			}

			_, _ = fmt.Fprintf(e.stderr, "%s%s asks to pair, showing %s %s. Pair it? [y/N] ", e.gutter("?", "", "36"), who, request.Code[:3], request.Code[3:])

			var line string

			select {
			case <-ctx.Done():
				_, _ = fmt.Fprintln(e.stderr)

				return confirmed{}, &failure{reason: "canceled", exit: exitCanceled, headline: "Withdrew the pairing code"}
			case read, ok := <-lines:
				if !ok {
					return confirmed{}, &failure{reason: "canceled", exit: exitCanceled, headline: "Withdrew the pairing code: there was no answer"}
				}

				line = read
			}

			method := "server.pairing.reject"
			if answer := strings.ToLower(strings.TrimSpace(line)); answer == "y" || answer == "yes" {
				method = "server.pairing.confirm"
			}

			params, err := json.Marshal(map[string]string{"device": request.Device})
			if err != nil {
				return confirmed{}, err
			}

			_, err = call(ctx, p, method, params, answerWithin, nil)
			if refused, ok := errors.AsType[*api.Error](err); ok {
				return confirmed{}, refusal(method, refused)
			}

			if err != nil {
				return confirmed{}, err
			}

			if method == "server.pairing.confirm" {
				return confirmed{Device: request.Device, Name: request.Name}, nil
			}

			e.note("Turned it away. The code still works for another device.")
		}
	}
}

func (e *env) devices() error {
	p, err := e.paths()
	if err != nil {
		return err
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	var seen pairing

	_, err = call(ctx, p, "server.pairing.watch", nil, answerWithin, func(raw jsontext.Value) error {
		cancel()

		return json.Unmarshal(raw, &seen)
	})
	if refused, ok := errors.AsType[*api.Error](err); ok {
		return refusal("server.pairing.watch", refused)
	}

	if err != nil && seen.Devices == nil {
		return err
	}

	if e.json {
		return e.printJSON(seen.Devices)
	}

	if len(seen.Devices) == 0 {
		e.note("No paired devices.")

		return nil
	}

	var out strings.Builder

	for i, device := range seen.Devices {
		if i > 0 {
			out.WriteString("\n")
		}

		out.WriteString(printable(device.Name) + "\n")
		out.WriteString(formatRow(row{"Key", device.Key}))

		if device.Login != "" {
			out.WriteString(formatRow(row{"Login", printable(device.Login)}))
		}

		out.WriteString(formatRow(row{"Paired", device.PairedAt.Local().Format("2006-01-02 15:04")}))
		out.WriteString(formatRow(row{"Connections", strconv.Itoa(device.Connected)}))
	}

	_, err = fmt.Fprint(e.stdout, out.String())

	return err
}

func (e *env) removeDevice(key string) error {
	p, err := e.paths()
	if err != nil {
		return err
	}

	params, err := json.Marshal(map[string]string{"device": key})
	if err != nil {
		return err
	}

	_, err = call(context.Background(), p, "server.pairing.remove", params, answerWithin, nil)
	if refused, ok := errors.AsType[*api.Error](err); ok {
		failed := refusal("server.pairing.remove", refused)
		if refused.Code == api.CodeNotFound {
			failed.next = []step{{label: "See the paired devices", argv: []string{"nyte", "server", "devices"}}}
		}

		return failed
	}

	if err != nil {
		return err
	}

	e.done("Unpaired the device", row{"Key", key})

	return nil
}

// drawQR draws a QR code's modules two rows to a line, with the margin of
// four light modules a scanner needs. Light modules are drawn as blocks, so
// on a dark terminal the code reads dark on light. With colour, the code is
// painted white on black so it reads on a light terminal too.
func drawQR(rows []string, colored bool) string {
	const margin = 4

	size := len(rows) + 2*margin
	light := func(x, y int) bool {
		x, y = x-margin, y-margin

		return y < 0 || y >= len(rows) || x < 0 || x >= len(rows[y]) || rows[y][x] == '0'
	}

	var out strings.Builder

	for y := 0; y < size; y += 2 {
		line := make([]rune, size)

		for x := range line {
			top, bottom := light(x, y), y+1 >= size || light(x, y+1)

			switch {
			case top && bottom:
				line[x] = '█'
			case top:
				line[x] = '▀'
			case bottom:
				line[x] = '▄'
			default:
				line[x] = ' '
			}
		}

		if colored {
			out.WriteString("\x1b[97;40m" + string(line) + "\x1b[0m\n")
		} else {
			out.WriteString(string(line) + "\n")
		}
	}

	return out.String()
}

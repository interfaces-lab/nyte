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

	"github.com/spf13/cobra"

	"github.com/interfaces-lab/nyte/server/api"
)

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

func (e *env) pair(name string) error {
	in, ok := e.stdin.(*os.File)
	ci := os.Getenv("CI")
	if !ok || !isTerminal(in) || !isTerminal(e.stderr) || e.json || (ci != "" && ci != "0" && ci != "false") {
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
	ctx, stop := stopOnSignal(stopSignals...)
	defer stop()

	answer, err := call(ctx, p, "server.pairing.open", map[string]string{"name": name}, answerWithin, nil)
	if err != nil {
		if failed, ok := errors.AsType[*failure](err); ok && failed.reason == string(api.CodeConflict) {
			failed.next = []step{{label: "Put the server on your tailnet", argv: []string{"nyte", "api", "call", "server.tailscale.enable"}}}
		}
		return err
	}

	var opened struct {
		Link  string    `json:"link"`
		QR    []string  `json:"qr"`
		Until time.Time `json:"until"`
	}
	if decodeErr := json.Unmarshal(answer, &opened); decodeErr != nil {
		return decodeErr
	}

	qr := drawQR(opened.QR)
	if e.colored() {
		var painted strings.Builder
		for line := range strings.Lines(qr) {
			painted.WriteString(e.paint(strings.TrimSuffix(line, "\n"), "97;40") + "\n")
		}
		qr = painted.String()
	}
	_, _ = fmt.Fprint(e.stdout, qr)
	e.note("Scan it with Nyte on the device, then compare the codes. Ctrl+C withdraws it.")

	device, deviceName, err := e.confirmOne(ctx, p)
	_, _ = call(context.WithoutCancel(ctx), p, "server.pairing.close", nil, answerWithin, nil)
	if err != nil {
		return err
	}
	e.done("Paired "+printable(deviceName), row{"Key", device})
	return nil
}

func (e *env) confirmOne(ctx context.Context, p paths) (device, name string, err error) {
	events := make(chan pairing)
	watching, stopWatching := context.WithCancel(ctx)
	defer stopWatching()

	watched := make(chan error, 1)
	go func() {
		_, watchErr := call(watching, p, "server.pairing.watch", nil, answerWithin, func(raw jsontext.Value) error {
			var seen pairing
			if decodeErr := json.Unmarshal(raw, &seen); decodeErr != nil {
				return decodeErr
			}
			select {
			case events <- seen:
				return nil
			case <-watching.Done():
				return watching.Err()
			}
		})
		watched <- watchErr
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
			return "", "", &failure{reason: "canceled", exit: exitCanceled, headline: "Withdrew the pairing code"}
		case watchErr := <-watched:
			return "", "", watchErr
		case seen = <-events:
		}

		if seen.Window == nil {
			if !opened {
				continue
			}
			return "", "", &failure{
				reason:   "conflict",
				exit:     exitFailed,
				headline: "The pairing code expired before a device was confirmed",
				next:     []step{{label: "Show a new one", argv: []string{"nyte", "server", "pair"}}},
			}
		}
		opened = true

		for _, req := range seen.Window.Requests {
			if asked[req.Device] {
				continue
			}
			asked[req.Device] = true

			who := printable(req.Name)
			if req.Login != "" {
				who += " (" + printable(req.Login) + ")"
			}
			code := printable(req.Code)
			if len(code) >= 3 {
				code = code[:3] + " " + code[3:]
			}
			_, _ = fmt.Fprintf(e.stderr, "%s%s asks to pair, showing %s. Pair it? [y/N] ", e.gutter("?", "", "36"), who, code)

			var line string
			select {
			case <-ctx.Done():
				_, _ = fmt.Fprintln(e.stderr)
				return "", "", &failure{reason: "canceled", exit: exitCanceled, headline: "Withdrew the pairing code"}
			case read, ok := <-lines:
				if !ok {
					return "", "", &failure{reason: "canceled", exit: exitCanceled, headline: "Withdrew the pairing code: there was no answer"}
				}
				line = read
			}

			method := "server.pairing.reject"
			if answer := strings.ToLower(strings.TrimSpace(line)); answer == "y" || answer == "yes" {
				method = "server.pairing.confirm"
			}
			if _, err = call(ctx, p, method, map[string]string{"device": req.Device}, answerWithin, nil); err != nil {
				return "", "", err
			}
			if method == "server.pairing.confirm" {
				return req.Device, req.Name, nil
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

	var (
		seen pairing
		got  bool
	)
	_, err = call(ctx, p, "server.pairing.watch", nil, answerWithin, func(raw jsontext.Value) error {
		if decodeErr := json.Unmarshal(raw, &seen); decodeErr != nil {
			return decodeErr
		}
		got = true
		cancel()
		return nil
	})
	if err != nil && !got {
		return err
	}
	if seen.Devices == nil {
		seen.Devices = []pairedDevice{}
	}
	if e.json {
		return e.printJSON(seen.Devices)
	}
	if len(seen.Devices) == 0 {
		e.note("No paired devices.")
		return nil
	}

	var out strings.Builder
	for i, d := range seen.Devices {
		if i > 0 {
			out.WriteString("\n")
		}
		out.WriteString(printable(d.Name) + "\n")
		out.WriteString(formatRow(row{"Key", d.Key}))
		if d.Login != "" {
			out.WriteString(formatRow(row{"Login", printable(d.Login)}))
		}
		out.WriteString(formatRow(row{"Paired", d.PairedAt.Local().Format("2006-01-02 15:04")}))
		out.WriteString(formatRow(row{"Connections", strconv.Itoa(d.Connected)}))
	}
	_, err = fmt.Fprint(e.stdout, out.String())
	return err
}

func (e *env) removeDevice(key string) error {
	p, err := e.paths()
	if err != nil {
		return err
	}
	if _, err := call(context.Background(), p, "server.pairing.remove", map[string]string{"device": key}, answerWithin, nil); err != nil {
		if failed, ok := errors.AsType[*failure](err); ok && failed.reason == string(api.CodeNotFound) {
			failed.next = []step{{label: "See the paired devices", argv: []string{"nyte", "server", "devices"}}}
		}
		return err
	}
	e.done("Unpaired the device", row{"Key", key})
	return nil
}

func drawQR(rows []string) string {
	const margin = 4
	size := len(rows) + 2*margin
	light := func(x, y int) bool {
		x, y = x-margin, y-margin
		return y < 0 || y >= len(rows) || x < 0 || x >= len(rows[y]) || rows[y][x] == '0'
	}

	var out strings.Builder
	out.Grow(((size + 1) / 2) * (size*3 + 1))
	for y := 0; y < size; y += 2 {
		for x := range size {
			top, bottom := light(x, y), y+1 >= size || light(x, y+1)
			switch {
			case top && bottom:
				out.WriteRune('█')
			case top:
				out.WriteRune('▀')
			case bottom:
				out.WriteRune('▄')
			default:
				out.WriteByte(' ')
			}
		}
		out.WriteByte('\n')
	}
	return out.String()
}

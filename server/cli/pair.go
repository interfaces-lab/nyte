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

type pairingRequest struct {
	Device string `json:"device"`
	Name   string `json:"name"`
	Login  string `json:"login"`
	Code   string `json:"code"`
}

type pairing struct {
	Window *struct {
		Until    time.Time        `json:"until"`
		Requests []pairingRequest `json:"requests"`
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
	return &cobra.Command{
		Use:   "pair",
		Short: "Show a QR code for another device to pair with, and confirm it",
		Long: "nyte server pair shows a QR code that Nyte on another device scans to ask to\n" +
			"pair, through the server's tailnet address. Once it asks, both show the same\n" +
			"code: compare them, then confirm. The code works for five minutes, for one\n" +
			"device, and Ctrl+C withdraws it. The device shows the server under its name,\n" +
			"which nyte server rename changes.",
		Args:    noArgs,
		Example: "  Pair your phone:\n    nyte server pair",
		RunE:    func(*cobra.Command, []string) error { return e.pair() },
	}
}

func renameCommand(e *env) *cobra.Command {
	return &cobra.Command{
		Use:   "rename <NAME>",
		Short: "Name the server, as every paired device shows it",
		Long: "The Nyte server starts with its machine's name, and with what tells it from\n" +
			"another server on the same machine. Paired devices show a new name at once.\n" +
			"An empty name puts back the one it started with.",
		Args: func(cmd *cobra.Command, args []string) error {
			if len(args) == 1 {
				return nil
			}
			return usageFor(cmd, cmd.CommandPath()+" takes one name; quote a name with spaces")
		},
		Example: "  Call this server Studio:\n    nyte server rename Studio\n\n  Put back the name it started with:\n    nyte server rename \"\"",
		RunE:    func(_ *cobra.Command, args []string) error { return e.rename(args[0]) },
	}
}

func (e *env) rename(name string) error {
	p, err := e.paths()
	if err != nil {
		return err
	}
	ctx, stop := stopOnSignal(stopSignals...)
	defer stop()

	answer, err := call(ctx, p, "server.rename", map[string]string{"name": name}, answerWithin, nil)
	if err != nil {
		return err
	}
	var renamed struct {
		Name string `json:"name"`
	}
	if decodeErr := json.Unmarshal(answer, &renamed); decodeErr != nil {
		return &failure{reason: "failed", exit: exitFailed, headline: "The Nyte server returned an unreadable name", rows: []row{{"Reason", decodeErr.Error()}}}
	}
	e.done("Renamed the Nyte server", row{"Name", printable(renamed.Name)})
	return nil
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
			return &failure{
				reason:   "usage",
				exit:     exitUsage,
				headline: cmd.CommandPath() + " takes one device's key, nodekey: and 64 hex digits",
				next:     []step{{label: "See the paired devices", argv: []string{"nyte", "server", "devices"}}},
			}
		},
		Example: "  Unpair a device, by the key nyte server devices shows:\n    nyte server devices remove nodekey:<HEX>",
		RunE:    func(_ *cobra.Command, args []string) error { return e.removeDevice(args[0]) },
	})
	return cmd
}

func (e *env) pair() error {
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

	answer, err := call(ctx, p, "server.pairing.open", nil, answerWithin, nil)
	if err != nil {
		if ctx.Err() != nil {
			return &failure{reason: "canceled", exit: exitCanceled, headline: "Withdrew the pairing code"}
		}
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
		return &failure{reason: "failed", exit: exitFailed, headline: "The Nyte server returned an unreadable pairing code", rows: []row{{"Reason", decodeErr.Error()}}}
	}

	qr := drawQR(opened.QR)
	if e.coloredOn(e.stdout) {
		var painted strings.Builder
		for line := range strings.Lines(qr) {
			painted.WriteString(e.paintOn(e.stdout, strings.TrimSuffix(line, "\n"), "97;40") + "\n")
		}
		qr = painted.String()
	}
	if _, writeErr := fmt.Fprint(e.stdout, qr); writeErr != nil {
		_, _ = call(context.WithoutCancel(ctx), p, "server.pairing.close", nil, probeWithin, nil)
		return writeErr
	}
	e.note("Scan it with Nyte on the device, then compare the codes. Ctrl+C withdraws it.")
	e.note("On a Mac, paste this link in Nyte instead: " + opened.Link)

	device, deviceName, shouldClose, err := e.confirmOne(ctx, p, opened.Until)
	if shouldClose {
		_, _ = call(context.WithoutCancel(ctx), p, "server.pairing.close", nil, probeWithin, nil)
	}
	if err != nil {
		return err
	}
	e.done("Paired "+printable(deviceName), row{"Key", device})
	return nil
}

func (e *env) confirmOne(ctx context.Context, p paths, until time.Time) (device, name string, shouldClose bool, err error) {
	events := make(chan pairing, 1)
	watching, stopWatching := context.WithCancel(ctx)
	defer stopWatching()

	watched := make(chan error, 1)
	go func() {
		_, watchErr := call(watching, p, "server.pairing.watch", nil, answerWithin, func(raw jsontext.Value) error {
			var seen pairing
			if decodeErr := json.Unmarshal(raw, &seen); decodeErr != nil {
				return decodeErr
			}
			// Coalesce snapshots so the watcher never blocks while waiting on stdin.
			select {
			case <-events:
			default:
			}
			events <- seen
			return nil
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
	var (
		latest   pairing
		prompted *pairingRequest
	)

	nextRequest := func(reqs []pairingRequest) *pairingRequest {
		for i := range reqs {
			req := reqs[i]
			if asked[req.Device+" "+req.Code] {
				continue
			}
			asked[req.Device+" "+req.Code] = true
			who := printable(req.Name)
			if req.Login != "" {
				who += " (" + printable(req.Login) + ")"
			}
			code := printable(req.Code)
			if len(code) >= 3 {
				code = code[:3] + " " + code[3:]
			}
			_, _ = fmt.Fprintf(e.stderr, "%s%s asks to pair, showing %s. Pair it? [y/N] ", e.gutter("?", "", "36"), who, code)
			return &req
		}
		return nil
	}

	windowClosed := func() error {
		return &failure{
			reason:   "conflict",
			exit:     exitFailed,
			headline: "The pairing code expired or was replaced before a device was confirmed",
			next:     []step{{label: "Show a new one", argv: []string{"nyte", "server", "pair"}}},
		}
	}

	for {
		select {
		case <-ctx.Done():
			if prompted != nil {
				_, _ = fmt.Fprintln(e.stderr)
			}
			return "", "", true, &failure{reason: "canceled", exit: exitCanceled, headline: "Withdrew the pairing code"}
		case watchErr := <-watched:
			if prompted != nil {
				_, _ = fmt.Fprintln(e.stderr)
			}
			if watchErr == nil {
				return "", "", true, &failure{reason: "unknown_outcome", exit: exitFailed, headline: "The Nyte server ended the pairing stream before a device was confirmed"}
			}
			return "", "", true, watchErr
		case seen := <-events:
			latest = seen
			if seen.Window == nil || !seen.Window.Until.Equal(until) {
				if prompted != nil {
					_, _ = fmt.Fprintln(e.stderr)
				}
				return "", "", false, windowClosed()
			}
			if prompted != nil {
				stillWaiting := false
				for _, req := range seen.Window.Requests {
					if req.Device == prompted.Device && req.Code == prompted.Code {
						stillWaiting = true
						break
					}
				}
				if !stillWaiting {
					_, _ = fmt.Fprintln(e.stderr)
					e.note("That request is no longer waiting.")
					prompted = nil
				}
			}
			if prompted == nil {
				prompted = nextRequest(seen.Window.Requests)
			}
		case line, ok := <-lines:
			if !ok {
				if prompted != nil {
					_, _ = fmt.Fprintln(e.stderr)
				}
				return "", "", true, &failure{reason: "canceled", exit: exitCanceled, headline: "Withdrew the pairing code: there was no answer"}
			}
			if prompted == nil {
				// Ignore stray Enter presses typed while no prompt is active.
				continue
			}

			req := *prompted
			prompted = nil
			method := "server.pairing.reject"
			if answer := strings.ToLower(strings.TrimSpace(line)); answer == "y" || answer == "yes" {
				method = "server.pairing.confirm"
			}
			if _, err = call(ctx, p, method, map[string]string{"device": req.Device}, answerWithin, nil); err != nil {
				if ctx.Err() != nil {
					return "", "", true, &failure{reason: "canceled", exit: exitCanceled, headline: "Withdrew the pairing code"}
				}
				if failed, ok := errors.AsType[*failure](err); ok && failed.reason == string(api.CodeNotFound) {
					e.note("That request is no longer waiting.")
					if latest.Window != nil && latest.Window.Until.Equal(until) {
						prompted = nextRequest(latest.Window.Requests)
					}
					continue
				}
				return "", "", true, err
			}
			if method == "server.pairing.confirm" {
				return req.Device, req.Name, false, nil
			}
			e.note("Turned it away. The code still works for another device.")
			if latest.Window != nil && latest.Window.Until.Equal(until) {
				prompted = nextRequest(latest.Window.Requests)
			}
		}
	}
}

func (e *env) devices() error {
	p, err := e.paths()
	if err != nil {
		return err
	}
	sigCtx, stop := stopOnSignal(stopSignals...)
	defer stop()
	ctx, cancel := context.WithCancel(sigCtx)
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
	ctx, stop := stopOnSignal(stopSignals...)
	defer stop()
	if _, err := call(ctx, p, "server.pairing.remove", map[string]string{"device": key}, answerWithin, nil); err != nil {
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

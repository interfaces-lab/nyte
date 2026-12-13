// Command nyte-tailscale is the tailnet node inside Nyte for iOS, built as a
// C archive. include/NyteTailscaleCore.h declares what it exports; the
// Swift module calls nothing else.
//
// Every string it returns is malloc'd, and the caller frees it.
package main

/*
#include <stdint.h>
#include <stdlib.h>
*/
import "C"

import (
	"context"
	"encoding/json"
	"log"
	"os"
	"time"

	"tailscale.com/envknob"
	"tailscale.com/types/logger"
)

// callWithin bounds a login or logout, which talk to the coordination
// server.
const callWithin = 30 * time.Second

var logf = chooseLog()

var phone = newNode()

var tunnel = &proxy{dial: phone.dial, ready: phone.ready, logf: logf}

func main() {}

func init() {
	// The node sends Tailscale no logs and no metrics about this phone.
	envknob.SetNoLogsNoSupport()
}

// chooseLog writes Tailscale's own logs to stderr when NYTE_TAILSCALE_LOG
// is set, as an Xcode scheme can, and drops them otherwise.
func chooseLog() logger.Logf {
	if os.Getenv("NYTE_TAILSCALE_LOG") == "" {
		return logger.Discard
	}

	return log.Printf
}

// NyteTailscaleStart starts the node. It returns NULL, or why it couldn't.
//
//export NyteTailscaleStart
func NyteTailscaleStart(dir, hostname, controlURL *C.char) *C.char {
	err := phone.start(options{
		Dir:        C.GoString(dir),
		Hostname:   C.GoString(hostname),
		ControlURL: C.GoString(controlURL),
		Logf:       logf,
	})

	return failure(err)
}

// NyteTailscaleStop takes the node off the tailnet and waits until it has
// left. Its identity stays.
//
//export NyteTailscaleStop
func NyteTailscaleStop() {
	phone.halt()
}

// NyteTailscaleLogin asks for a sign-in page. It returns NULL, or why it
// couldn't.
//
//export NyteTailscaleLogin
func NyteTailscaleLogin() *C.char {
	ctx, cancel := context.WithTimeout(context.Background(), callWithin)
	defer cancel()

	return failure(phone.login(ctx))
}

// NyteTailscaleLogout signs the node out. It returns NULL, or why it
// couldn't.
//
//export NyteTailscaleLogout
func NyteTailscaleLogout() *C.char {
	ctx, cancel := context.WithTimeout(context.Background(), callWithin)
	defer cancel()

	return failure(phone.logout(ctx))
}

// NyteTailscaleWake readies the node after the app was suspended. The proxy
// greets its listener and replaces it when iOS took it, and a running node
// opens its sockets again and looks for its peers. It returns once both are
// done: NULL, or why it couldn't.
//
//export NyteTailscaleWake
func NyteTailscaleWake() *C.char {
	tunnel.markSuspect()

	if err := tunnel.refresh(); err != nil {
		return failure(err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), callWithin)
	defer cancel()

	return failure(phone.wake(ctx))
}

// NyteTailscaleWatch waits up to timeoutMillis for a status newer than
// generation after, and returns the status then as JSON:
// {"generation": n, "status": {...}}.
//
//export NyteTailscaleWatch
func NyteTailscaleWatch(after C.uint64_t, timeoutMillis C.int32_t) *C.char {
	generation, status := phone.watch(uint64(after), time.Duration(timeoutMillis)*time.Millisecond)

	return encode(struct {
		Generation uint64 `json:"generation"`
		Status     Status `json:"status"`
	}{generation, status})
}

// NyteTailscaleProxy returns the loopback SOCKS5 proxy onto the tailnet as
// JSON, {"host", "port", "username", "password"}, or {"error"} while the
// node isn't running or when the proxy can't listen.
//
//export NyteTailscaleProxy
func NyteTailscaleProxy() *C.char {
	at, err := tunnel.endpoint()
	if err != nil {
		return encode(struct {
			Error string `json:"error"`
		}{err.Error()})
	}

	return encode(at)
}

func failure(err error) *C.char {
	if err == nil {
		return nil
	}

	return C.CString(err.Error())
}

func encode(value any) *C.char {
	text, err := json.Marshal(value)
	if err != nil {
		text = []byte(`{"error":"the tailnet node couldn't describe itself"}`)
	}

	return C.CString(string(text))
}

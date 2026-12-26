package main

/*
#include <stdint.h>
#include <stdlib.h>

typedef int (*nyte_save)(const char *state);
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

const callWithin = 30 * time.Second

var logf = chooseLog()

var phone = newNode()

var tunnel = &proxy{dial: phone.dial, ready: phone.ready, logf: logf}

func main() {}

func init() {
	envknob.SetNoLogsNoSupport()
}

func chooseLog() logger.Logf {
	if os.Getenv("NYTE_TAILSCALE_LOG") == "" {
		return logger.Discard
	}

	return log.Printf
}

//export NyteTailscaleStart
func NyteTailscaleStart(dir, state, hostname, controlURL *C.char, save C.nyte_save) *C.char {
	kept := &keptState{save: saveWith(save)}
	if err := kept.LoadFromJSON([]byte(C.GoString(state))); err != nil {
		return failure(err)
	}

	return failure(phone.start(options{
		Dir:        C.GoString(dir),
		State:      kept,
		Hostname:   C.GoString(hostname),
		ControlURL: C.GoString(controlURL),
		Logf:       logf,
	}))
}

//export NyteTailscaleStop
func NyteTailscaleStop() {
	phone.halt()
}

//export NyteTailscaleLogin
func NyteTailscaleLogin() *C.char {
	ctx, cancel := context.WithTimeout(context.Background(), callWithin)
	defer cancel()

	return failure(phone.login(ctx))
}

//export NyteTailscaleLogout
func NyteTailscaleLogout() *C.char {
	ctx, cancel := context.WithTimeout(context.Background(), callWithin)
	defer cancel()

	return failure(phone.logout(ctx))
}

//export NyteTailscaleWake
func NyteTailscaleWake(awayMillis C.int64_t) *C.char {
	tunnel.markSuspect()

	if err := tunnel.refresh(); err != nil {
		return failure(err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), callWithin)
	defer cancel()

	return failure(phone.wake(ctx, time.Duration(awayMillis)*time.Millisecond))
}

//export NyteTailscaleWatch
func NyteTailscaleWatch(after C.uint64_t, timeoutMillis C.int32_t) *C.char {
	generation, status := phone.watch(uint64(after), time.Duration(timeoutMillis)*time.Millisecond)

	return encode(struct {
		Generation uint64 `json:"generation"`
		Status     Status `json:"status"`
	}{generation, status})
}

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

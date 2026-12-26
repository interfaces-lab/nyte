// The tailnet node inside Nyte for iOS: Tailscale's tsnet, built from go/
// as a C archive by scripts/build-core.sh.
//
// One node per process. Every function is safe to call from any thread, and
// may block: call them off the main thread.
//
// Every string returned is malloc'd. The caller frees it with free().

#ifndef NYTE_TAILSCALE_CORE_H
#define NYTE_TAILSCALE_CORE_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

// Keeps the node's state, which holds its private keys, in place of the one
// kept before. It is called from any thread, and has kept the state when it
// returns 0.
typedef int (*NyteTailscaleSave)(const char *state);

// Starts the node with the identity in state, as save was last given it, or
// with an empty state, in which case it waits for a login. dir holds files
// the node can lose. hostname is the node's name on the tailnet.
// control_url is the coordination server, empty for Tailscale's own.
// Returns at once: follow NyteTailscaleWatch for the rest. A node that is
// already started stays as it is.
//
// Returns NULL, or why it couldn't start.
extern char *NyteTailscaleStart(const char *dir, const char *state, const char *hostname,
                                const char *control_url, NyteTailscaleSave save);

// Takes the node off the tailnet and waits until it has left. The state it
// saved stays good, so the next start needs no login.
extern void NyteTailscaleStop(void);

// Asks the coordination server for a sign-in page. The status then says
// needsLogin with an authURL, and running once the person has signed in.
//
// Returns NULL, or why it couldn't ask.
extern char *NyteTailscaleLogin(void);

// Signs the node out and forgets its identity. The node stays started.
//
// Returns NULL, or why it couldn't sign out.
extern char *NyteTailscaleLogout(void);

// Has a running node open its sockets again and find its peers again. iOS
// takes sockets away from a suspended app, so call it when the app returns
// to the foreground. It does nothing to a node that isn't running.
//
// Returns NULL, or why it couldn't.
extern char *NyteTailscaleWake(int64_t awayMillis);

// Waits up to timeout_millis for a status newer than generation `after`,
// then returns the current one as JSON:
//
//   {"generation": 3, "status": {"state": "running", "name": "...",
//    "tailnet": "...", "login": "..."}}
//
// state is stopped, starting, needsLogin, needsApproval, running or error.
// authURL is set once a node that needs a login has a sign-in page, and
// error says why a node stopped. Pass 0 for `after` to read the status now.
extern char *NyteTailscaleWatch(uint64_t after, int32_t timeout_millis);

// Returns the loopback SOCKS5 proxy onto the tailnet as JSON:
//
//   {"host": "127.0.0.1", "port": 50123, "username": "...", "password": "..."}
//
// or {"error": "..."} when it can't listen. The password stays the same for
// the life of the process. iOS takes a suspended app's listener away, so
// ask again before each connection: the answer has a new port when it did.
extern char *NyteTailscaleProxy(void);

#ifdef __cplusplus
}
#endif

#endif

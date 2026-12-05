# Third-party notices

The core in `go/` links these into the app. Their licenses must ship with it.

| Module | License |
| --- | --- |
| [tailscale.com](https://github.com/tailscale/tailscale) v1.106.4 | BSD-3-Clause |
| [gvisor.dev/gvisor](https://github.com/google/gvisor) (Tailscale's netstack) | Apache-2.0 |
| [github.com/tailscale/wireguard-go](https://github.com/tailscale/wireguard-go) | MIT |
| The Go standard library and `golang.org/x/*` | BSD-3-Clause |

The full list of Go modules and versions is `go/go.sum`; `GOWORK=off go list -m all` in
`go/` prints the modules the build uses.

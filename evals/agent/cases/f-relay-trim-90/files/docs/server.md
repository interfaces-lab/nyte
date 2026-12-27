# The new server

One socket. A method either answers once (`call`) or keeps its answer up to date (`watch`).

| Old host | New server |
| --- | --- |
| A journal per method, folded on the phone | `watch`, which sends whole rows |
| The relay socket | The shared client in `packages/client` |
| `hosts.list` | `computers.list` |
| `chats.read` | `chats.transcript` |
| All other methods | The same name |

The phone app still uses the old host. The desktop app is on the new server.

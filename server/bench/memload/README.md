# Memory load benchmark

Replays a heavy multi-client workload against a Nyte server and reports `server.memory` metrics. Guarded behind `-tags memload` (excluded from `go test`, `go vet`, and lint); run manually before and after server memory changes.

Run against an isolated server home (optionally seeded with a large copy of `nyte.db`) and serialize with `lockf`. Never target `~/.nyte`, and stop the server after the run:

```sh
cd server && sh scripts/build.sh -o ~/nyte-scratch/nyte && go build -tags memload -o ~/nyte-scratch/memload ./bench/memload
home=$(mktemp -d ~/nyte-scratch/home.XXXX) && mkdir -p $home/server
NYTE_PPROF=1 ~/nyte-scratch/nyte server run --home $home --engine=false &
lockf -k -t 120 ~/.nyte-heavy.lock ~/nyte-scratch/memload -home $home -chats chats.txt -hold 60s
```

`chats.txt` lists chat IDs to browse (one per line, largest first); if omitted, the workload generates runs, simulated mobile connections, and terminals only. With `NYTE_PPROF=1`, capture heap profiles via `curl --unix-socket $home/server/debug.sock -o heap.pprof http://nyte/debug/pprof/heap` and diff them with `go tool pprof -base`.

Reference baseline: on a 2.2 GB database with 404,000 entries, steady-state server memory was ~220 MB (including ~50 MB for SQLite).

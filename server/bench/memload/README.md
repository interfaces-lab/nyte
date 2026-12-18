# memload

Drives a Nyte server as a heavy owner does, then prints what `server.memory` says it holds. It builds only with `-tags memload`, so `go test`, `go vet` and the linter leave it out; run it by hand when a change could move the server's memory, before and after.

Give it a server of its own, in a home of its own, with a copy of a big database if you have one. Never point it at `~/.nyte`, run it under the shared lock so it doesn't overlap other heavy work, and stop the server when you're done:

```sh
cd server && sh scripts/build.sh -o ~/nyte-scratch/nyte && go build -tags memload -o ~/nyte-scratch/memload ./bench/memload
home=$(mktemp -d ~/nyte-scratch/home.XXXX) && mkdir -p $home/server
NYTE_PPROF=1 ~/nyte-scratch/nyte server run --home $home --engine=false &
lockf -k ~/.nyte-heavy.lock ~/nyte-scratch/memload -home $home -chats chats.txt -hold 60s
```

`chats.txt` names the chats to browse, one ID a line, heaviest first; without it the load only writes runs, connects phones and starts terminals. With `NYTE_PPROF=1`, take a heap profile before and after with `curl --unix-socket $home/server/debug.sock -o heap.pprof http://nyte/debug/pprof/heap` and compare them with `go tool pprof -base`.

On a copy of a 2.2 GB database with 404,000 entries, the server held about 220 MB after the load, 50 MB of it SQLite's.

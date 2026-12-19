# delegation

Measures what a model does before it hands work to another model: the tool calls it makes to find out what to name (lookups), the calls the server refuses, how long until an agent starts, and whether that agent runs on the model the owner asked for. It builds only with `-tags delegation` and drives real models, so it costs money and runs by hand.

Each case is a line the owner might type, such as "spin up neon 4 on antigravity…". A trial sends it to a new chat on one of `-agents`, waits until that chat's run starts an agent or ends, stops both, and records one JSON line. The verdict is:

- `exact` or `close`: an agent started on the model asked for, or on it without its mode or through another provider. Nyte starts it as a chat, or the agent starts its own, such as Claude Code's Task, which Nyte shows in the agent's chat.
- `wrong`: an agent started on another model.
- `cli`: it ran an agent's CLI from the shell, such as `agy -p`, outside Nyte.
- `gave-up`: the server refused the model it named, and it did the work itself.
- `none`: it started nothing.

Give it a server of its own, in a home of its own, signed in to the providers the cases name. Point `-folder` at a clone, never at a checkout others work in. Never use `~/.nyte`. A shell tool's processes end when its call returns, so start the server and the bench under launchd:

```sh
cd server && sh scripts/build.sh -o ~/nyte-scratch/deleg/bin/base/nyte && go build -tags delegation -o ~/nyte-scratch/deleg/bin/delegation ./bench/delegation
cp ../packages/agent/dist/* ~/nyte-scratch/deleg/bin/base/
cd ~/nyte-scratch/deleg && git clone --shared ~/Developer/nyte repo && mkdir -p home/server
launchctl submit -l ai.nyte.deleg-bench.server -o server.log -e server.log -- $PWD/bin/base/nyte server run --home $PWD/home
bin/delegation -home home -folder $PWD/repo -reps 2 -variant base -out base.jsonl
launchctl remove ai.nyte.deleg-bench.server
```

Build the server again with a change, run with another `-variant`, and compare the summaries. `-rescore base.jsonl` judges the recorded trials again from their chats, after a change to how they are judged.

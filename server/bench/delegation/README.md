# Delegation benchmark

Measures subagent delegation accuracy and latency against real model providers: model lookup tool calls, rejected server calls, time to start a delegated agent, and whether the spawned agent runs on the requested model. Guarded behind `-tags delegation` and run manually because it incurs API costs.

Each test case is a user prompt requesting delegation (for example, `"spin up neon 4 on antigravity…"`). A trial submits the prompt to a new chat for each agent in `-agents`, waits until a subagent starts or the run finishes, stops both, and appends a JSON result line:

- `exact` or `close`: started a subagent on the requested model (or matching model without mode / via alternate provider), either as a Nyte chat or an agent-native subagent (such as Claude Code's Task).
- `wrong`: started a subagent on a different model.
- `cli`: shelled out directly to an agent CLI (e.g. `agy -p`) instead of using Nyte delegation.
- `gave-up`: server rejected the requested model name and the parent performed the task itself.
- `none`: no subagent started.

Run against an isolated server and home directory signed in to the required providers, targeting a separate git clone (never `~/.nyte` or a shared working tree). Because subshell processes terminate when a tool call exits, launch the server via `launchctl`:

```sh
cd server && sh scripts/build.sh -o ~/nyte-scratch/deleg/bin/base/nyte && go build -tags delegation -o ~/nyte-scratch/deleg/bin/delegation ./bench/delegation
cp ../packages/agent/dist/* ~/nyte-scratch/deleg/bin/base/
cd ~/nyte-scratch/deleg && git clone --shared ~/Developer/nyte repo && mkdir -p home/server
launchctl submit -l ai.nyte.deleg-bench.server -o server.log -e server.log -- $PWD/bin/base/nyte server run --home $PWD/home
bin/delegation -home home -folder $PWD/repo -reps 2 -variant base -out base.jsonl
launchctl remove ai.nyte.deleg-bench.server
```

Rebuild with changes, run under a new `-variant` label, and compare summaries. Pass `-rescore base.jsonl` to re-evaluate recorded trials after scoring logic changes.

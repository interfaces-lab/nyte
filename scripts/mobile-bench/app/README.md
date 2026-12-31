# iPhone launch bench

Measures what someone waits for in the real app, in Release, in a simulator of its own ("Nyte Bench"):

| From | To |
| --- | --- |
| The process starts | JavaScript runs, first paint, saved inbox, Tailscale up, connected, inbox up to date |
| A chat is tapped | It is drawn, it is up to date |
| The Mac gets a word of a reply | The word is drawn |
| The app is opened again after its process was frozen in the background | A word it missed is drawn |

The phone runs its own Tailscale node on a tailnet that exists only on this Mac: a coordination server, a relay
and a node in front of a seeded server. It needs no account, key or provider. All traffic goes through the relay,
over a link shaped by `--link`.

```sh
sh scripts/mobile-bench/app/build.sh <checkout> /tmp/nyte-launch/a   # a copy, with the recorder in it
node scripts/mobile-bench/app/launch.ts run /tmp/nyte-launch/a/NytePreview.app
node scripts/mobile-bench/app/launch.ts ab /tmp/nyte-launch/a/NytePreview.app /tmp/nyte-launch/b/NytePreview.app
```

`ab` alternates the two apps in blocks, so a Mac that slows down slows both. A change counts only when its whole 95%
interval clears the floor: 5%, 8 ms, or what `noise` measured for one build against itself.

- A simulator has the Mac's CPU. Compare builds with it; don't quote its times as an iPhone's.
- Update checks are off in the bench build, so that no published update replaces the JavaScript under test.
- `run.ts` in the folder above measures the protocol alone, without the app.

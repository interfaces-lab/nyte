# iPhone reconnect bench

Measures how soon the app reaches the Mac again after iOS suspended it. The time runs from the moment the app is
told it is back to the first answer from the Mac.

**On this Mac**, with `node.go` of each version in a process of its own, on the private tailnet of
[the launch bench](../app/README.md). The process is frozen and its relay connections are cut, as iOS does it:

```sh
node scripts/mobile-bench/reconnect/reconnect.ts ab HEAD .              # two versions, about 7 minutes
node scripts/mobile-bench/reconnect/reconnect.ts run . --away 120 --limit 1500
```

A version is a commit or a folder with a checkout. The returns run next to each other, since nearly all of their
time goes by frozen. This covers the Tailscale node only, not JavaScript or iOS.

**On a real iPhone**, with the build that is on it, its own network and the user's Mac:

```sh
node scripts/mobile-bench/reconnect/phone.ts --device <name>            # about 25 minutes
```

It opens Settings, waits, opens Nyte again and copies the app's own recovery log. It ends with cold starts, which it
gets by ending the app. The iPhone has to stay unlocked, and nobody should use it meanwhile.

# Nyte for iPhone

- `pnpm test`: logic tests in Node.
- `pnpm test:device <file>`: the same screens on O2, the test phone. All checkouts on the network share that phone, so one run holds it at a time. A run queues for up to 60 seconds. When the wait runs out it names the holder: run the test again once the holder has ended, and if it doesn't end, say that the device test did not run.

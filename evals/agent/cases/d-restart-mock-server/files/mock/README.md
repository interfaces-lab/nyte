# Fake host

`node mock/server.mjs --listen 127.0.0.1:47429` answers the calls the phone app makes. `--slow` delays each answer by one second.

    curl -s 127.0.0.1:47429/api/server.version

It reads its answers at start, so restart it after a change.

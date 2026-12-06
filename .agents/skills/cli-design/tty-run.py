#!/usr/bin/env python3
"""Run a command with stdout and stderr on separate terminals, and print what each received.

An agent's Bash has no terminal, so a CLI only shows its plain output there. This gives the
command a terminal on both streams, so rich output, glyphs and colour appear. Escapes print as
`^[`. COLS sets the terminal width (default 80). stdin is /dev/null.

    COLS=40 python3 tty-run.py /tmp/nyte-check/nyte api list
"""

import fcntl
import os
import select
import struct
import subprocess
import sys
import termios

if len(sys.argv) < 2:
    sys.exit("usage: tty-run.py <COMMAND> [<ARG>...]")

width = int(os.environ.get("COLS", "80"))
out_master, out_slave = os.openpty()
err_master, err_slave = os.openpty()

for slave in (out_slave, err_slave):
    fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 24, width, 0, 0))

child = subprocess.Popen(sys.argv[1:], stdin=subprocess.DEVNULL, stdout=out_slave, stderr=err_slave)
os.close(out_slave)
os.close(err_slave)

received = {out_master: b"", err_master: b""}
open_fds = set(received)

# Read while the child runs: macOS drops a pty's buffered output once every slave is closed.
while open_fds:
    ready, _, _ = select.select(list(open_fds), [], [], 0.2)

    for fd in ready:
        try:
            data = os.read(fd, 65536)
        except OSError:
            data = b""

        if data:
            received[fd] += data
        else:
            open_fds.discard(fd)

    if not ready and child.poll() is not None:
        break

code = child.wait()


def show(data):
    return data.decode(errors="replace").replace("\r\n", "\n").replace("\x1b", "^[")


print("--- stdout")
print(show(received[out_master]), end="")
print("--- stderr")
print(show(received[err_master]), end="")
print("--- exit", 128 - code if code < 0 else code)

# nyte-server

The desktop app runs the `nyte-server` that is installed on the machine. The app and the server update separately, so either can be older.

| Command | Prints | Since |
| --- | --- | --- |
| `nyte-server stop` | nothing | 0.3.0 |
| `nyte-server stop --if-saved` | nothing. Leaves the server running and exits 3 when a document has unsaved text | 0.4.4 |
| `nyte-server documents --unsaved` | the paths of the documents with unsaved text, one a line | 0.3.0 |

Exit codes: 0 done, 1 failed, 2 unknown command or option, 3 kept running. Both `stop` and `documents` exit 0 when no server runs; `documents` then prints nothing.

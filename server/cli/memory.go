package cli

import (
	"fmt"
)

// serverMemory is what server.memory reports.
type serverMemory struct {
	Footprint   int64 `json:"footprint,omitzero"`
	Budget      int64 `json:"budget"`
	GoHeap      int64 `json:"go_heap"`
	GoHeld      int64 `json:"go_held"`
	SQLite      int64 `json:"sqlite"`
	SQLitePeak  int64 `json:"sqlite_peak"`
	SQLiteLimit int64 `json:"sqlite_limit"`
	Connections int   `json:"connections"`
}

// row is the Memory row of nyte server status: the footprint against its
// budget, or what Go and SQLite hold where the system can't say.
func (m *serverMemory) row() row {
	held := m.Footprint
	if held == 0 {
		held = m.GoHeld + m.SQLite
	}
	said := fmt.Sprintf("%s of a %s budget", megabytes(held), megabytes(m.Budget))
	if held > m.Budget {
		said = fmt.Sprintf("%s, over its %s budget", megabytes(held), megabytes(m.Budget))
	}
	return row{"Memory", said}
}

func megabytes(n int64) string {
	return fmt.Sprintf("%d MB", (n+500_000)/1_000_000)
}

package language

import (
	"sync"
	"time"
)

// textsKept is how many texts are known by their numbers.
const textsKept = 1 << 16

// texts gives each text a server is shown a number of its own, whichever file it
// is of and whichever server is shown it, and knows what had it. An edit that
// names a number fits the file only while it has that text.
type texts struct {
	mu   sync.Mutex
	last int
	of   map[int]text
}

type text struct {
	file string
	sum  uint64
}

func (t *texts) number(file string, sum uint64) int {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.last++
	t.of[t.last] = text{file, sum}
	delete(t.of, t.last-textsKept)
	return t.last
}

// had says whether the text under a number was this one of this file.
func (t *texts) had(file string, number int, sum uint64) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.of[number] == text{file, sum}
}

// A lineage is what the servers for one root know from one to the next, as one
// is started after another dies.
type lineage struct {
	texts *texts
	// alone is held while a question is asked again that a server died of.
	alone chan struct{}

	mu sync.Mutex
	// spared has the texts that servers died of, by path. They are not shown.
	spared map[string]uint64
	deaths []time.Time
}

func newLineage(numbered *texts) *lineage {
	return &lineage{texts: numbered, alone: make(chan struct{}, 1), spared: map[string]uint64{}}
}

func (l *lineage) spare(path string, sum uint64) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.spared[path] = sum
}

// spares says whether servers died of a text a file has. Once it has another,
// the one they died of is tried again.
func (l *lineage) spares(path string, sum uint64) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	was, spared := l.spared[path]
	if spared && was != sum {
		delete(l.spared, path)
	}
	return spared && was == sum
}

// died records a death.
func (l *lineage) died() {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.deaths = append(l.deaths, time.Now())
}

// troubled is how long servers have died so often lately that the next is shown
// no file but those it is asked about.
func (l *lineage) troubled() time.Duration {
	l.mu.Lock()
	defer l.mu.Unlock()
	if len(l.deaths) < mostDeaths {
		return 0
	}
	return time.Until(l.deaths[len(l.deaths)-mostDeaths].Add(troubledFor))
}

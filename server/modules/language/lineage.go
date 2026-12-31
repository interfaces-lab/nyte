package language

import (
	"sync"
	"time"
)

const textsKept = 1 << 16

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

func (t *texts) had(file string, number int, sum uint64) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.of[number] == text{file, sum}
}

type lineage struct {
	texts *texts
	alone chan struct{}

	mu     sync.Mutex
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

func (l *lineage) spares(path string, sum uint64) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	was, spared := l.spared[path]
	if spared && was != sum {
		delete(l.spared, path)
	}
	return spared && was == sum
}

func (l *lineage) died() {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.deaths = append(l.deaths, time.Now())
}

func (l *lineage) troubled() time.Duration {
	l.mu.Lock()
	defer l.mu.Unlock()
	if len(l.deaths) < mostDeaths {
		return 0
	}
	return time.Until(l.deaths[len(l.deaths)-mostDeaths].Add(troubledFor))
}

package tests

import (
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

// costs writes what a view of a profile adds up to, the largest first.
func costs(found map[named]*costed) []string {
	var rows []string
	for _, f := range found {
		rows = append(rows, fmt.Sprintf("%012d %s:%d %s flat %d cum %d inlined %v", f.cum, filepath.Base(f.file), f.start, f.function, f.flat, f.cum, f.inlined))
	}
	slices.Sort(rows)
	slices.Reverse(rows)
	for i, row := range rows {
		rows[i] = row[13:]
	}
	return rows
}

func profiled(t *testing.T, reader, file string) sampled {
	t.Helper()
	s, err := profilers[reader](captured(t, file))
	if err != nil {
		t.Fatal(err)
	}
	return s
}

// The numbers are those go tool pprof prints for the same file with -top,
// -peek and -list.
func TestAGoCPUProfileIsReadAsPprofReadsIt(t *testing.T) {
	t.Parallel()
	s := profiled(t, "pprof", "go-cpu.pprof")

	if got := fmt.Sprint(s.types, s.shown, s.samples, s.every, s.total(s.shown), time.Duration(s.duration).Round(10*time.Millisecond)); got != "[{samples count} {cpu nanoseconds}] 1 90 false 900000000 1.22s" {
		t.Errorf("the profile measures %s; want samples and cpu, cpu shown, 900ms in 90 samples over 1.22s", got)
	}
	all := costs(s.functions(s.shown))
	differ(t, "the functions most was measured under", all[:4], []string{
		"hot_test.go:14 example.com/hot.BenchmarkSum flat 0 cum 890000000 inlined false",
		"benchmark.go:238 testing.(*B).run1.func1 flat 0 cum 890000000 inlined false",
		"benchmark.go:197 testing.(*B).runN flat 0 cum 890000000 inlined false",
		"hot.go:10 example.com/hot.Sum flat 60000000 cum 480000000 inlined true",
	})
	if want := "hot.go:19 example.com/hot.square flat 400000000 cum 420000000 inlined false"; !slices.Contains(all, want) {
		t.Errorf("the functions are\n%s\nwant among them\n%s", strings.Join(all, "\n"), want)
	}

	sum := named{"example.com/hot.Sum", "/data/scratch000/nyte-scratch/t/hot/hot.go", 10}
	callers, callees := s.around(s.shown, sum)
	differ(t, "the callers of Sum", costs(callers), []string{"hot_test.go:14 example.com/hot.BenchmarkSum flat 0 cum 480000000 inlined false"})
	differ(t, "the callees of Sum", costs(callees), []string{"hot.go:19 example.com/hot.square flat 0 cum 420000000 inlined false"})

	var flat, cum int64
	lines := s.lines(s.shown, sum)
	for line, cost := range lines {
		if line < 12 || line > 13 {
			t.Errorf("line %d of Sum has %+v; its samples are on its loop, lines 12 and 13", line, cost)
		}
		flat, cum = flat+cost.flat, max(cum, cost.cum)
	}
	if flat != 60000000 || lines[13] == nil || lines[13].cum < 420000000 {
		t.Errorf("the lines of Sum have %d flat and %+v on the line that calls square; want the function's 60ms flat, and what square cost on line 13", flat, lines[13])
	}
}

func TestTheOtherKindsOfGoProfileAreReadWithTheMeasurePprofShows(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		file, shown, unit, top string
		every                  bool
		share                  float64
	}{
		// pprof: 1855.64MB flat, 82.93%, of alloc_space, which go test names as the default.
		{"go-heap.pprof", "alloc_space", "bytes", "internal/bytealg.MakeNoZero", false, 82.93},
		{"go-block.pprof", "delay", "nanoseconds", "runtime.chanrecv1", true, 100},
		{"go-mutex.pprof", "delay", "nanoseconds", "sync.(*Mutex).Unlock", true, 100},
	} {
		s := profiled(t, "pprof", tc.file)
		var top *costed
		for _, f := range s.functions(s.shown) {
			if top == nil || f.flat > top.flat {
				top = f
			}
		}
		share := float64(top.flat) * 100 / float64(s.total(s.shown))
		if s.types[s.shown] != (measure{tc.shown, tc.unit}) || s.every != tc.every || top.function != tc.top || share < tc.share-0.01 || share > tc.share+0.01 {
			t.Errorf("%s shows %v, every event %v, most flat in %s with %.2f%%; want %s in %s, %v, %s with %.2f%%", tc.file, s.types[s.shown], s.every, top.function, share, tc.shown, tc.unit, tc.every, tc.top, tc.share)
		}
		if !tc.every && s.samples < fewSamples {
			t.Errorf("%s counts %d samples; a sampled heap profile of 2 GiB has thousands", tc.file, s.samples)
		}
	}
}

func TestACPUProfileOfV8sFormatIsReadAsATreeOfCallsWithItsTimeOnTheLinesItTicked(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		file, lib string
		caller    named
	}{
		{"node.cpuprofile", "/scratch/nodts/scripts/lib.ts", named{"(anonymous)", "/scratch/nodts/scripts/spin.test.ts", 5}},
		{"bun.cpuprofile", "/scratch/bunprof/test/lib.ts", named{"(anonymous)", "/scratch/bunprof/test/spin.test.ts", 4}},
	} {
		s := profiled(t, "cpuprofile", tc.file)
		spin := named{"spin", tc.lib, 9}
		found := s.functions(0)
		if s.types[0] != (measure{"cpu", "nanoseconds"}) || s.every || s.samples < fewSamples || found[spin] == nil || found[spin].flat*2 < s.total(0) {
			t.Fatalf("%s measures %v from %d samples, with %+v in spin of %d; want cpu time, most of it flat in spin, which begins on line 9", tc.file, s.types, s.samples, found[spin], s.total(0))
		}
		// The loop's body is line 12, where nearly every tick is.
		lines := s.lines(0, spin)
		var flat int64
		for _, cost := range lines {
			flat += cost.flat
		}
		if flat != found[spin].flat || lines[12] == nil || lines[12].flat*10 < flat*9 {
			t.Errorf("%s has %d of spin's %d on its lines, and %+v on line 12; want all of it, nine tenths on the line of the loop's body", tc.file, flat, found[spin].flat, lines[12])
		}
		// V8 has spin under itself too, where it went on in code compiled
		// again: the profile's callers are left as they are.
		callers, _ := s.around(0, spin)
		if byTest := callers[tc.caller]; byTest == nil || byTest.cum*2 < found[spin].cum {
			t.Errorf("%s has spin called by %v, want most of it by the test, %v", tc.file, costs(callers), tc.caller)
		}
	}
}

func TestWhatIsNotAProfileIsRefusedByItsReader(t *testing.T) {
	t.Parallel()
	for text, reader := range map[string]string{
		"not a profile at all":          "pprof",
		`{"nodes": [], "samples": [1]}`: "cpuprofile",
		`{"nodes": [{"id": 1, "children": [1]}], "samples": [1], "timeDeltas": [1]}`: "cpuprofile",
	} {
		if _, err := profilers[reader](strings.NewReader(text)); err == nil {
			t.Errorf("the %s reader read %q as a profile", reader, text)
		}
	}
	cut, err := os.ReadFile("testdata/go-cpu.pprof")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := readPprof(strings.NewReader(string(cut[:len(cut)/2]))); err == nil {
		t.Error("half of a gzipped profile was read as one")
	}
}

func TestSavedProfilesAreEvictedOldestFirstPastTheCountTheBytesAndTheAgeAServerKeeps(t *testing.T) {
	t.Parallel()
	profile, err := filepath.Abs("testdata/go-cpu.pprof")
	if err != nil {
		t.Fatal(err)
	}
	size := func() int64 {
		info, err := os.Stat(profile)
		if err != nil {
			t.Fatal(err)
		}
		return info.Size()
	}()
	saved := func(tests *Tests, at time.Time) string {
		t.Helper()
		c := Capture{Kind: "cpu", Reader: "pprof", At: at}
		if _, err := tests.save(&c, []string{profile}); err != nil {
			t.Fatal(err)
		}
		return c.ID
	}
	ids := func(tests *Tests) []string {
		t.Helper()
		kept, err := tests.captures()
		if err != nil {
			t.Fatal(err)
		}
		var ids []string
		for _, c := range kept {
			ids = append(ids, c.ID)
		}
		return ids
	}
	now := time.Now()

	byCount := &Tests{profiles: t.TempDir(), kept: kept{count: 3, bytes: 1 << 30, age: time.Hour}}
	var made []string
	for i := range 5 {
		made = append(made, saved(byCount, now.Add(time.Duration(i-10)*time.Second)))
	}
	differ(t, "the profiles kept of five, with room for three", ids(byCount), made[2:])
	if _, _, err := byCount.load(made[0]); err == nil {
		t.Error("the first profile is still read after it was evicted")
	}
	if c, s, err := byCount.load(made[4]); err != nil || s.samples != 90 || c.File != filepath.Join(byCount.profiles, made[4], "go-cpu.pprof") || c.Bytes != size {
		t.Errorf("the last profile is read as %+v with %d samples (%v); want it whole, in its folder", c, s.samples, err)
	}

	// Two fit in the bytes, and a third puts the oldest out.
	byBytes := &Tests{profiles: t.TempDir(), kept: kept{count: 100, bytes: 2*size + 1, age: time.Hour}}
	made = []string{saved(byBytes, now.Add(-3*time.Second)), saved(byBytes, now.Add(-2*time.Second)), saved(byBytes, now.Add(-time.Second))}
	differ(t, "the profiles kept of three, with bytes for two", ids(byBytes), made[1:])

	// One older than the age goes when the next is saved, and what a save
	// that was cut off left goes with it.
	byAge := &Tests{profiles: t.TempDir(), kept: kept{count: 100, bytes: 1 << 30, age: time.Hour}}
	old := saved(byAge, now.Add(-2*time.Hour))
	if err := os.Mkdir(filepath.Join(byAge.profiles, "cut-off"), 0o700); err != nil {
		t.Fatal(err)
	}
	c := Capture{Kind: "cpu", Reader: "pprof", At: now}
	evicted, err := byAge.save(&c, []string{profile})
	if err != nil {
		t.Fatal(err)
	}
	differ(t, "the profiles the save evicted", evicted, []string{old})
	left, _ := os.ReadDir(byAge.profiles)
	if len(left) != 1 || left[0].Name() != c.ID {
		t.Errorf("the folder of profiles holds %v, want the new one alone", left)
	}
}

func TestASavedProfileWhoseFileIsGoneIsNotFound(t *testing.T) {
	t.Parallel()
	saves := &Tests{profiles: t.TempDir(), kept: kept{count: 3, bytes: 1 << 30, age: time.Hour}}
	c := Capture{Kind: "cpu", Reader: "pprof", At: time.Now()}
	if _, err := saves.save(&c, []string{"testdata/go-cpu.pprof"}); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(c.File); err != nil {
		t.Fatal(err)
	}
	if _, _, err := saves.load(c.ID); err == nil {
		t.Error("a profile without its file was read as one that measured nothing")
	}
}

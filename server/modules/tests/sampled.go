package tests

import (
	"bytes"
	"cmp"
	"compress/gzip"
	"encoding/binary"
	"encoding/json/v2"
	"errors"
	"io"
	"slices"
	"strings"
)

// A profile is read by the reader for its format, whatever runner wrote it,
// into stacks of calls. profilers are the formats a row's profile can name.
var profilers = map[string]func(io.Reader) (sampled, error){
	"pprof":      readPprof,
	"cpuprofile": readCPUProfile,
}

// sampled is a profile as its reader read it.
type sampled struct {
	// types says what each value of a stack measures, and shown which of
	// them an answer is of unless another is asked for.
	types []measure
	shown int
	// stacks has what was measured, each value where its stack ends. The
	// call tree is these, joined at the calls they share.
	stacks []stack
	// samples counts the samples the values were measured from. every says
	// there is no such count: the profile counts every event, as one of
	// blocking does.
	samples int64
	every   bool
	// duration is how long the profile was captured for, in nanoseconds, and
	// 0 when it does not say.
	duration int64
}

type measure struct{ name, unit string }

type stack struct {
	// calls has the innermost first.
	calls  []call
	values []int64
}

type call struct {
	function string
	// file is the function's, as the profile names it, line where this call
	// is, and start the line the function begins on, 0 when the profile has
	// none.
	file        string
	line, start int
	// inlined says the compiler put the function's code in its caller's.
	inlined bool
}

// named is what tells two functions apart.
type named struct {
	function, file string
	start          int
}

func (c call) named() named { return named{c.function, c.file, c.start} }

// costed is a function with what it cost: flat in its own code, cum with
// everything it called.
type costed struct {
	named
	flat, cum int64
	// line is the first line of it the profile names, for a profile that
	// does not say where a function begins.
	line    int
	inlined bool
}

// functions adds up a measure by function, as pprof's top does: a stack's
// value is flat for the function it ends in, and cum once for each function
// in it, however often the function calls itself.
func (s sampled) functions(of int) map[named]*costed {
	found := map[named]*costed{}
	for _, st := range s.stacks {
		value := st.values[of]
		if value == 0 {
			continue
		}
		in := map[named]bool{}
		for i, c := range st.calls {
			f := found[c.named()]
			if f == nil {
				f = &costed{named: c.named(), line: c.line, inlined: true}
				found[c.named()] = f
			}
			f.line, f.inlined = min(f.line, c.line), f.inlined && c.inlined
			if i == 0 {
				f.flat += value
			}
			if !in[c.named()] {
				in[c.named()], f.cum = true, f.cum+value
			}
		}
	}
	return found
}

// around adds up, for one function, what reached it through each caller and
// what it spent in each function it called, as pprof's peek does.
func (s sampled) around(of int, f named) (callers, callees map[named]*costed) {
	callers, callees = map[named]*costed{}, map[named]*costed{}
	for _, st := range s.stacks {
		value := st.values[of]
		if value == 0 {
			continue
		}
		counted := map[[2]named]bool{}
		add := func(to map[named]*costed, c call, side named) {
			if counted[[2]named{c.named(), side}] {
				return
			}
			counted[[2]named{c.named(), side}] = true
			if to[c.named()] == nil {
				to[c.named()] = &costed{named: c.named(), line: c.line}
			}
			to[c.named()].line, to[c.named()].cum = min(to[c.named()].line, c.line), to[c.named()].cum+value
		}
		for i, c := range st.calls {
			if c.named() != f {
				continue
			}
			if i+1 < len(st.calls) {
				add(callers, st.calls[i+1], named{function: "caller"})
			}
			if i > 0 {
				add(callees, st.calls[i-1], named{function: "callee"})
			}
		}
	}
	return callers, callees
}

// lines adds up a measure by the lines of one function, as pprof's list
// does: flat for the line a stack ends on, cum once for each line of the
// function in it.
func (s sampled) lines(of int, f named) map[int]*costed {
	found := map[int]*costed{}
	for _, st := range s.stacks {
		value := st.values[of]
		if value == 0 {
			continue
		}
		in := map[int]bool{}
		for i, c := range st.calls {
			if c.named() != f {
				continue
			}
			if found[c.line] == nil {
				found[c.line] = &costed{line: c.line}
			}
			if i == 0 {
				found[c.line].flat += value
			}
			if !in[c.line] {
				in[c.line], found[c.line].cum = true, found[c.line].cum+value
			}
		}
	}
	return found
}

func (s sampled) total(of int) int64 {
	var total int64
	for _, st := range s.stacks {
		total += st.values[of]
	}
	return total
}

// field is one field of a protocol buffers message: its number, and its
// value as a number or as bytes.
type field struct {
	number int
	value  uint64
	bytes  []byte
}

var errProto = errors.New("it is not a pprof profile: its protocol buffers message is cut or malformed")

// fields reads the fields of a message.
func fields(message []byte) ([]field, error) {
	var read []field
	for len(message) > 0 {
		key, n := binary.Uvarint(message)
		if n <= 0 {
			return nil, errProto
		}
		message = message[n:]
		f := field{number: int(key >> 3)}
		switch key & 7 {
		case 0:
			if f.value, n = binary.Uvarint(message); n <= 0 {
				return nil, errProto
			}
		case 1:
			n = 8
		case 5:
			n = 4
		case 2:
			size, used := binary.Uvarint(message)
			if used <= 0 || size > uint64(len(message)-used) { //nolint:gosec // G115: used is at most the length.
				return nil, errProto
			}
			n = used + int(size) //nolint:gosec // G115: size is at most the length of the message.
			f.bytes = message[used:n]
		default:
			return nil, errProto
		}
		if n > len(message) {
			return nil, errProto
		}
		message = message[n:]
		read = append(read, f)
	}
	return read, nil
}

// signed reads a number written as a protocol buffers int64: the uint64 of
// the same bits.
func signed(value uint64) int64 {
	return int64(value) //nolint:gosec // G115: the bits are an int64's.
}

// numbers reads a repeated number, which is written one to a field or all
// packed into one.
func (f field) numbers(to []uint64) []uint64 {
	if f.bytes == nil {
		return append(to, f.value)
	}
	for packed := f.bytes; len(packed) > 0; {
		value, n := binary.Uvarint(packed)
		if n <= 0 {
			break
		}
		to, packed = append(to, value), packed[n:]
	}
	return to
}

// readPprof reads a profile in pprof's format, profile.proto, gzipped or
// not, as go test writes one. Each line of a location is a call: those the
// compiler inlined come before the function they were inlined into. The
// measure shown is the one the profile names as its default, else its last,
// as pprof chooses. The samples are counted from a measure named samples,
// else from the measure shown and the period, for a profile whose period is
// in that measure's unit.
func readPprof(in io.Reader) (sampled, error) {
	raw, err := io.ReadAll(in)
	if err != nil {
		return sampled{}, err
	}
	if bytes.HasPrefix(raw, []byte{0x1f, 0x8b}) {
		unzipped, err := gzip.NewReader(bytes.NewReader(raw))
		if err != nil {
			return sampled{}, err
		}
		if raw, err = io.ReadAll(unzipped); err != nil {
			return sampled{}, err
		}
	}
	top, err := fields(raw)
	if err != nil {
		return sampled{}, err
	}

	type function struct {
		name, file uint64
		start      int
	}
	type line struct {
		function uint64
		line     int
	}
	var (
		texts     []string
		types     [][2]uint64
		period    [2]uint64
		every     uint64
		preferred uint64
		functions = map[uint64]function{}
		locations = map[uint64][]line{}
		samples   [][2][]uint64
		s         sampled
	)
	// pair reads a ValueType: the type and the unit, as places in the texts.
	pair := func(message []byte) (read [2]uint64, err error) {
		inner, err := fields(message)
		for _, f := range inner {
			if f.number == 1 || f.number == 2 {
				read[f.number-1] = f.value
			}
		}
		return read, err
	}
	for _, f := range top {
		var inner []field
		if f.number == 2 || f.number == 4 || f.number == 5 {
			if inner, err = fields(f.bytes); err != nil {
				return sampled{}, err
			}
		}
		switch f.number {
		case 1:
			read, err := pair(f.bytes)
			if err != nil {
				return sampled{}, err
			}
			types = append(types, read)
		case 2:
			var sample [2][]uint64
			for _, part := range inner {
				if part.number == 1 || part.number == 2 {
					sample[part.number-1] = part.numbers(sample[part.number-1])
				}
			}
			samples = append(samples, sample)
		case 4:
			var id uint64
			var calls []line
			for _, part := range inner {
				switch part.number {
				case 1:
					id = part.value
				case 4:
					var at line
					within, err := fields(part.bytes)
					if err != nil {
						return sampled{}, err
					}
					for _, p := range within {
						switch p.number {
						case 1:
							at.function = p.value
						case 2:
							at.line = int(signed(p.value))
						}
					}
					calls = append(calls, at)
				}
			}
			locations[id] = calls
		case 5:
			var id uint64
			var read function
			for _, part := range inner {
				switch part.number {
				case 1:
					id = part.value
				case 2:
					read.name = part.value
				case 4:
					read.file = part.value
				case 5:
					read.start = int(signed(part.value))
				}
			}
			functions[id] = read
		case 6:
			texts = append(texts, string(f.bytes))
		case 10:
			s.duration = signed(f.value)
		case 11:
			if period, err = pair(f.bytes); err != nil {
				return sampled{}, err
			}
		case 12:
			every = f.value
		case 14:
			preferred = f.value
		}
	}

	text := func(at uint64) string {
		if at >= uint64(len(texts)) {
			return ""
		}
		return texts[at]
	}
	if len(types) == 0 {
		return sampled{}, errors.New("it is not a pprof profile: it names nothing it measures")
	}
	s.shown = len(types) - 1
	counts := -1
	for i, t := range types {
		s.types = append(s.types, measure{text(t[0]), text(t[1])})
		if preferred != 0 && t[0] == preferred {
			s.shown = i
		}
		if text(t[0]) == "samples" {
			counts = i
		}
	}
	for _, sample := range samples {
		st := stack{values: make([]int64, len(types))}
		for i := range st.values {
			if i < len(sample[1]) {
				st.values[i] = signed(sample[1][i])
			}
		}
		for _, id := range sample[0] {
			for i, at := range locations[id] {
				f := functions[at.function]
				st.calls = append(st.calls, call{function: text(f.name), file: text(f.file), line: at.line, start: f.start, inlined: i < len(locations[id])-1})
			}
		}
		s.stacks = append(s.stacks, st)
	}
	switch {
	case counts >= 0:
		s.samples = s.total(counts)
	case every > 1 && text(period[1]) == s.types[s.shown].unit:
		s.samples = s.total(s.shown) / signed(every)
	default:
		s.every = true
	}
	return s, nil
}

// ticked is how many samples a .cpuprofile counts on one line of a function.
type ticked struct {
	Line  int   `json:"line"`
	Ticks int64 `json:"ticks"`
}

// readCPUProfile reads a CPU profile in the format of V8's inspector, a
// .cpuprofile, as node and bun write one: a tree of calls, the node each
// sample was taken in, and the microseconds between samples. A node's time
// is shared among its lines as its ticks are, where it counts them. A call's
// line is where its function begins, which is all the format says of a call
// that is not where a sample was taken. What V8 names in brackets, such as
// (idle) and (garbage collector), is kept as it is.
func readCPUProfile(in io.Reader) (sampled, error) {
	var profile struct {
		Nodes []struct {
			ID        int `json:"id"`
			CallFrame struct {
				FunctionName string `json:"functionName"`
				URL          string `json:"url"`
				LineNumber   int    `json:"lineNumber"`
			} `json:"callFrame"`
			Children      []int    `json:"children"`
			PositionTicks []ticked `json:"positionTicks"`
		} `json:"nodes"`
		// bun writes the times with fractions of a microsecond.
		StartTime  float64   `json:"startTime"`
		EndTime    float64   `json:"endTime"`
		Samples    []int     `json:"samples"`
		TimeDeltas []float64 `json:"timeDeltas"`
	}
	if err := json.UnmarshalRead(in, &profile); err != nil {
		return sampled{}, err
	}
	if len(profile.Nodes) == 0 || len(profile.Samples) != len(profile.TimeDeltas) {
		return sampled{}, errors.New("it is not a .cpuprofile: it has no tree of calls, or not a time for each sample")
	}

	parent, at, spent := map[int]int{}, map[int]int{}, map[int]int64{}
	for i, node := range profile.Nodes {
		at[node.ID] = i
		for _, child := range node.Children {
			parent[child] = node.ID
		}
	}
	for i, node := range profile.Samples {
		spent[node] += int64(max(profile.TimeDeltas[i], 0) * 1000)
	}
	s := sampled{
		types:    []measure{{"cpu", "nanoseconds"}},
		samples:  int64(len(profile.Samples)),
		duration: int64((profile.EndTime - profile.StartTime) * 1000),
	}
	for _, node := range profile.Nodes {
		if spent[node.ID] == 0 {
			continue
		}
		// The root of the tree is the profile, not a function.
		var calls []call
		for id, above := node.ID, 0; ; id = above {
			var called bool
			if above, called = parent[id]; !called {
				break
			}
			if len(calls) == len(profile.Nodes) {
				return sampled{}, errors.New("it is not a .cpuprofile: a function in its tree of calls is under itself")
			}
			frame := profile.Nodes[at[id]].CallFrame
			calls = append(calls, call{
				function: cmp.Or(frame.FunctionName, "(anonymous)"),
				file:     strings.TrimPrefix(frame.URL, "file://"),
				line:     frame.LineNumber + 1,
				start:    frame.LineNumber + 1,
			})
		}
		if len(calls) == 0 {
			continue
		}
		var ticks int64
		for _, line := range node.PositionTicks {
			ticks += line.Ticks
		}
		if ticks == 0 {
			s.stacks = append(s.stacks, stack{calls: calls, values: []int64{spent[node.ID]}})
			continue
		}
		// What the division leaves over goes to the line with the most ticks.
		lines := slices.Clone(node.PositionTicks)
		slices.SortStableFunc(lines, func(a, b ticked) int { return cmp.Compare(b.Ticks, a.Ticks) })
		left := spent[node.ID]
		for i, line := range slices.Backward(lines) {
			share := spent[node.ID] * line.Ticks / ticks
			if i == 0 {
				share = left
			}
			left -= share
			on := slices.Clone(calls)
			on[0].line = line.Line
			s.stacks = append(s.stacks, stack{calls: on, values: []int64{share}})
		}
	}
	return s, nil
}

// add joins another profile of the same run, as a runner that starts a
// process for each test file writes one for each.
func (s *sampled) add(other sampled) error {
	if s.types == nil {
		*s = other
		return nil
	}
	if !slices.Equal(s.types, other.types) {
		return errors.New("its profiles measure different things")
	}
	s.stacks = append(s.stacks, other.stacks...)
	s.samples, s.every, s.duration = s.samples+other.samples, s.every && other.every, max(s.duration, other.duration)
	return nil
}

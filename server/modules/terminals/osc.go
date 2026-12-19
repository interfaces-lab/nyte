package terminals

import "bytes"

// oscLimit is the longest sequence body the scanner keeps. A Program Status
// report is at most 4096 bytes, and the terminal takes Program Resume
// reports of up to this many.
const oscLimit = 8 << 10

const (
	esc = 0x1b
	bel = 0x07
	can = 0x18
	sub = 0x1a
)

// wantedOSC are the bodies the scanner keeps: Program Status (OSC 7501),
// Program Resume (OSC 7577) and the prompt mark of shell integration
// (OSC 133;A). Every other sequence passes by without being copied.
var wantedOSC = [][]byte{[]byte("7501;"), []byte("7577;"), []byte("133;A")}

type sequenceKind uint8

const (
	// sequenceOSC is an OSC sequence the scanner wants, with its body.
	sequenceOSC sequenceKind = iota
	// sequenceReset is RIS, ESC c, a full reset.
	sequenceReset
)

// sequence is a sequence the scanner found. body is an OSC sequence's text
// after ESC ], without its terminator.
type sequence struct {
	kind sequenceKind
	body []byte
}

type scanState uint8

const (
	scanText scanState = iota
	// scanEscape has just seen ESC.
	scanEscape
	// scanBody keeps an OSC body that may still be one of wantedOSC.
	scanBody
	// scanSkip passes over an OSC body nobody wants.
	scanSkip
	// scanBodyEscape and scanSkipEscape have seen ESC inside a body: ESC \
	// ends it, and any other ESC starts a new sequence.
	scanBodyEscape
	scanSkipEscape
)

// oscScanner pulls the sequences the terminal acts on out of a program's
// output, across reads that split them.
type oscScanner struct {
	state scanState
	body  []byte
}

// scan appends the sequences that end in output to found.
func (s *oscScanner) scan(output []byte, found []sequence) []sequence {
	for i := 0; i < len(output); i++ {
		c := output[i]

		switch s.state {
		case scanText:
			next := bytes.IndexByte(output[i:], esc)
			if next < 0 {
				return found
			}

			i += next
			s.state = scanEscape
		case scanEscape:
			switch c {
			case ']':
				s.state, s.body = scanBody, s.body[:0]
			case 'c':
				s.state = scanText
				found = append(found, sequence{kind: sequenceReset})
			case esc:
			default:
				s.state = scanText
			}
		case scanBody, scanSkip:
			switch c {
			case bel:
				found = s.end(found)
			case esc:
				if s.state == scanBody {
					s.state = scanBodyEscape
				} else {
					s.state = scanSkipEscape
				}
			case can, sub:
				s.state = scanText
			default:
				if s.state == scanBody {
					s.body = append(s.body, c)
					if !wanted(s.body) {
						s.state = scanSkip
					}
				}
			}
		case scanBodyEscape, scanSkipEscape:
			if c == '\\' {
				found = s.end(found)

				continue
			}

			// Any other escape abandons the body and starts a sequence.
			s.state = scanEscape
			i--
		}
	}

	return found
}

// end finishes the OSC body being scanned, and appends it to found when the
// scanner kept it.
func (s *oscScanner) end(found []sequence) []sequence {
	kept := s.state == scanBody || s.state == scanBodyEscape

	s.state = scanText
	if kept && len(s.body) >= len(wantedOSC[0]) {
		found = append(found, sequence{kind: sequenceOSC, body: bytes.Clone(s.body)})
	}

	return found
}

// wanted says whether body can still be, or already is, one the scanner
// keeps.
func wanted(body []byte) bool {
	if len(body) > oscLimit {
		return false
	}

	for _, prefix := range wantedOSC {
		n := min(len(body), len(prefix))
		if bytes.Equal(body[:n], prefix[:n]) {
			return true
		}
	}

	return false
}

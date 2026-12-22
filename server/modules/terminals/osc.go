package terminals

import "bytes"

const oscLimit = 8 << 10

const (
	esc = 0x1b
	bel = 0x07
	can = 0x18
	sub = 0x1a
)

var wantedOSC = [][]byte{[]byte("7501;"), []byte("7577;"), []byte("133;A")}

type sequenceKind uint8

const (
	sequenceOSC sequenceKind = iota
	sequenceReset
)

type sequence struct {
	kind sequenceKind
	body []byte
}

type scanState uint8

const (
	scanText scanState = iota
	scanEscape
	scanBody
	scanSkip
	scanBodyEscape
	scanSkipEscape
)

type oscScanner struct {
	state scanState
	body  []byte
}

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

			s.state = scanEscape
			i--
		}
	}

	return found
}

func (s *oscScanner) end(found []sequence) []sequence {
	kept := s.state == scanBody || s.state == scanBodyEscape

	s.state = scanText
	if kept && len(s.body) >= len(wantedOSC[0]) {
		found = append(found, sequence{kind: sequenceOSC, body: bytes.Clone(s.body)})
	}

	return found
}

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

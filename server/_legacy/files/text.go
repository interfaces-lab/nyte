package files

import (
	"cmp"
	"unicode/utf8"
)

func decodeUTF8(s string) string {
	if utf8.ValidString(s) {
		return s
	}

	out := make([]rune, 0, len(s))
	needed, seen := 0, 0
	var point rune
	lower, upper := byte(0x80), byte(0xBF)

	for i := 0; i < len(s); i++ {
		b := s[i]

		if needed == 0 {
			switch {
			case b <= 0x7F:
				out = append(out, rune(b))
			case b >= 0xC2 && b <= 0xDF:
				needed, point = 1, rune(b&0x1F)
			case b >= 0xE0 && b <= 0xEF:
				if b == 0xE0 {
					lower = 0xA0
				}

				if b == 0xED {
					upper = 0x9F
				}

				needed, point = 2, rune(b&0xF)
			case b >= 0xF0 && b <= 0xF4:
				if b == 0xF0 {
					lower = 0x90
				}

				if b == 0xF4 {
					upper = 0x8F
				}

				needed, point = 3, rune(b&0x7)
			default:
				out = append(out, utf8.RuneError)
			}

			continue
		}

		if b < lower || b > upper {
			needed, seen, point = 0, 0, 0
			lower, upper = 0x80, 0xBF
			out = append(out, utf8.RuneError)
			i--

			continue
		}

		lower, upper = 0x80, 0xBF
		point = point<<6 | rune(b&0x3F)
		seen++

		if seen == needed {
			out = append(out, point)
			needed, seen, point = 0, 0, 0
		}
	}

	if needed != 0 {
		out = append(out, utf8.RuneError)
	}

	return string(out)
}

func compareUTF16(a, b string) int {
	for a != "" && b != "" {
		if a[0] < utf8.RuneSelf && b[0] < utf8.RuneSelf {
			if a[0] != b[0] {
				return cmp.Compare(a[0], b[0])
			}

			a, b = a[1:], b[1:]

			continue
		}

		ra, na := utf8.DecodeRuneInString(a)
		rb, nb := utf8.DecodeRuneInString(b)
		if ra != rb {
			if c := cmp.Compare(firstUTF16Unit(ra), firstUTF16Unit(rb)); c != 0 {
				return c
			}

			return cmp.Compare(ra, rb)
		}

		a, b = a[na:], b[nb:]
	}

	return cmp.Compare(len(a), len(b))
}

func firstUTF16Unit(r rune) rune {
	if r < 0x10000 {
		return r
	}

	return 0xD800 + (r-0x10000)>>10
}

func appendJSONString(dst []byte, s string) []byte {
	dst = append(dst, '"')
	start := 0

	for i := range len(s) {
		c := s[i]
		if c >= 0x20 && c != '"' && c != '\\' {
			continue
		}

		dst = append(dst, s[start:i]...)

		switch c {
		case '"':
			dst = append(dst, `\"`...)
		case '\\':
			dst = append(dst, `\\`...)
		case '\b':
			dst = append(dst, `\b`...)
		case '\f':
			dst = append(dst, `\f`...)
		case '\n':
			dst = append(dst, `\n`...)
		case '\r':
			dst = append(dst, `\r`...)
		case '\t':
			dst = append(dst, `\t`...)
		default:
			dst = append(dst, `\u00`...)
			dst = append(dst, "0123456789abcdef"[c>>4], "0123456789abcdef"[c&0xF])
		}

		start = i + 1
	}

	dst = append(dst, s[start:]...)

	return append(dst, '"')
}

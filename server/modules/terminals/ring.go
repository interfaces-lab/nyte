package terminals

const (
	ringInitialCap = 4 << 10
)

type ringBuf struct {
	buf   []byte
	start int
	size  int
	limit int
}

func newRingBuf(limit int) ringBuf {
	return ringBuf{limit: limit}
}

func (r *ringBuf) len() int {
	return r.size
}

func (r *ringBuf) write(p []byte) {
	if len(p) == 0 || r.limit <= 0 {
		return
	}
	if len(p) >= r.limit {
		p = p[len(p)-r.limit:]
		if len(r.buf) < r.limit {
			r.buf = make([]byte, r.limit)
		}
		copy(r.buf, p)
		r.start = 0
		r.size = r.limit
		return
	}

	needed := min(r.size+len(p), r.limit)
	if needed > len(r.buf) {
		r.grow(needed)
	}

	capacity := len(r.buf)
	writePos := (r.start + r.size) % capacity
	first := min(len(p), capacity-writePos)
	copy(r.buf[writePos:], p[:first])
	if first < len(p) {
		copy(r.buf, p[first:])
	}

	if r.size+len(p) > capacity {
		overflow := r.size + len(p) - capacity
		r.start = (r.start + overflow) % capacity
		r.size = capacity
	} else {
		r.size += len(p)
	}
}

func (r *ringBuf) grow(needed int) {
	nextCap := max(len(r.buf), ringInitialCap)
	for nextCap < needed {
		nextCap *= 2
	}
	if nextCap > r.limit {
		nextCap = r.limit
	}

	next := make([]byte, nextCap)
	if r.size > 0 {
		first := min(r.size, len(r.buf)-r.start)
		copy(next, r.buf[r.start:r.start+first])
		if first < r.size {
			copy(next[first:], r.buf[:r.size-first])
		}
	}
	r.buf = next
	r.start = 0
}

func (r *ringBuf) appendRange(dst []byte, from, to int) []byte {
	if from >= to || from < 0 || to > r.size {
		return dst
	}
	capacity := len(r.buf)
	pos := (r.start + from) % capacity
	count := to - from
	first := min(count, capacity-pos)
	dst = append(dst, r.buf[pos:pos+first]...)
	if first < count {
		dst = append(dst, r.buf[:count-first]...)
	}
	return dst
}

package terminals

const packedBlock = eventLimit

type finishedLog struct {
	blocks [][]byte
	size   int
}

func packLog(r *ringBuf) (*finishedLog, error) {
	finished := &finishedLog{size: r.len()}
	raw := make([]byte, 0, min(r.len(), packedBlock))

	for from := 0; from < r.len(); from += packedBlock {
		raw = r.appendRange(raw[:0], from, min(from+packedBlock, r.len()))

		block, err := pack(raw)
		if err != nil {
			return nil, err
		}

		finished.blocks = append(finished.blocks, block)
	}

	return finished, nil
}

func (f *finishedLog) appendRange(dst []byte, from, to int) ([]byte, error) {
	if from >= to || from < 0 || to > f.size {
		return dst, nil
	}

	var raw []byte

	for from < to {
		block := from / packedBlock
		first := block * packedBlock

		var err error

		raw, err = appendUnpacked(raw[:0], f.blocks[block], min(packedBlock, f.size-first))
		if err != nil {
			return dst, err
		}

		upTo := min(to-first, len(raw))
		dst = append(dst, raw[from-first:upTo]...)
		from = first + upTo
	}

	return dst, nil
}

func (f *finishedLog) bytes() int {
	held := 0
	for _, block := range f.blocks {
		held += len(block)
	}

	return held
}

func (term *terminal) logLen() int {
	if term.finishedLog != nil {
		return term.finishedLog.size
	}

	return term.ring.len()
}

func (term *terminal) logBytes() int {
	if term.finishedLog != nil {
		return term.finishedLog.bytes()
	}

	return len(term.ring.buf)
}

func (term *terminal) appendLog(dst []byte, from, to int) ([]byte, error) {
	if term.finishedLog != nil {
		return term.finishedLog.appendRange(dst, from, to)
	}

	return term.ring.appendRange(dst, from, to), nil
}

func (term *terminal) finishLog() {
	finished, err := packLog(&term.ring)
	if err != nil {
		return
	}

	term.finishedLog, term.ring = finished, ringBuf{}
}

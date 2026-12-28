package terminals

import (
	"encoding/binary"
)

const (
	snapshotEnvelope = 10
	recordHeader     = 10
	historyChunk     = 64 << 10

	recordPage       uint16 = 3
	recordHistory    uint16 = 4
	recordReady      uint16 = 5
	recordFinish     uint16 = 6
	recordPlacements uint16 = 10
)

func (term *terminal) appendScreen(frame []byte, l *lane, at int64) ([]byte, error) {
	snapshot, err := term.appendSnapshot(nil)
	if err != nil {
		return frame, err
	}

	ready := readyEnd(snapshot)

	frame = append(frame, frameScreen)
	frame = binary.LittleEndian.AppendUint64(frame, uint64(term.Epoch)) //nolint:gosec // Epochs are positive.
	frame = binary.LittleEndian.AppendUint64(frame, uint64(at))         //nolint:gosec // Offsets are positive.
	frame = binary.LittleEndian.AppendUint64(frame, uint64(len(snapshot)))
	frame = append(frame, snapshot[:ready]...)

	l.history, l.historyColumns = snapshot[ready:], term.Columns
	if len(l.history) == 0 {
		l.history = nil
	}

	return frame, nil
}

func readyEnd(snapshot []byte) int {
	for at := snapshotEnvelope; at+recordHeader <= len(snapshot); {
		tag, end := record(snapshot, at)
		if tag == recordReady {
			return min(end, len(snapshot))
		}

		at = end
	}

	return len(snapshot)
}

func (l *lane) appendHistory(frame []byte) []byte {
	cut := historyCut(l.history)
	frame = append(append(frame, frameHistory), l.history[:cut]...)

	l.history = l.history[cut:]
	if len(l.history) == 0 {
		l.history = nil
	}

	return frame
}

func historyCut(history []byte) int {
	var previous uint16

	for at := 0; at+recordHeader <= len(history); {
		tag, end := record(history, at)
		if at >= historyChunk && (previous == recordPage || previous == recordPlacements) && (tag == recordPage || tag == recordHistory || tag == recordFinish) {
			return at
		}

		previous, at = tag, end
	}

	return len(history)
}

func record(snapshot []byte, at int) (tag uint16, end int) {
	return binary.LittleEndian.Uint16(snapshot[at:]), at + recordHeader + int(binary.LittleEndian.Uint32(snapshot[at+2:]))
}

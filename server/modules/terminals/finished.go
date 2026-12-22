package terminals

import "go.mitchellh.com/libghostty"

type finishedScreen struct {
	packed []byte
	size   int
}

func packScreen(screen *libghostty.Terminal) (*finishedScreen, error) {
	snapshot, err := screen.Snapshot()
	if err != nil {
		return nil, err
	}

	packed, err := pack(snapshot)
	if err != nil {
		return nil, err
	}

	return &finishedScreen{packed: packed, size: len(snapshot)}, nil
}

func (f *finishedScreen) appendSnapshot(dst []byte) ([]byte, error) {
	return appendUnpacked(dst, f.packed, f.size)
}

func (f *finishedScreen) restore() (*libghostty.Terminal, error) {
	snapshot, err := f.appendSnapshot(nil)
	if err != nil {
		return nil, err
	}

	decoder, err := libghostty.NewSnapshotDecoderBytes(snapshot)
	if err != nil {
		return nil, err
	}
	defer decoder.Close()

	return decoder.Decode()
}

func (term *terminal) finishScreen() {
	if term.screen == nil {
		return
	}

	finished, err := packScreen(term.screen)
	if err != nil {
		_, _ = term.screen.Compress(libghostty.TerminalCompressionFull)

		return
	}

	term.closeResources()
	term.finished = finished
}

func (term *terminal) text() (string, error) {
	screen := term.screen

	if term.finished != nil {
		restored, err := term.finished.restore()
		if err != nil {
			return "", err
		}
		defer restored.Close()

		screen = restored
	}

	if screen == nil {
		return "", nil
	}

	plain, err := libghostty.NewFormatter(screen, libghostty.WithFormatterFormat(libghostty.FormatterFormatPlain), libghostty.WithFormatterUnwrap(true), libghostty.WithFormatterTrim(true))
	if err != nil {
		return "", err
	}
	defer plain.Close()

	return plain.FormatString()
}

func (term *terminal) screenBytes() int64 {
	if term.finished != nil {
		return int64(len(term.finished.packed))
	}

	if term.screen == nil {
		return 0
	}

	usage, err := term.screen.MemoryUsage()
	if err != nil {
		return 0
	}

	total := usage.Total()

	return int64(total.ResidentBytes + total.CompressedBytes + total.ImageBytes) //nolint:gosec // G115: no screen holds 8 EiB.
}

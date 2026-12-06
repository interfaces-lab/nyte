package ports

import (
	"errors"
	"io"
	"net"
	"sync"

	"github.com/interfaces-lab/nyte/server/data"
)

// Relay copies bytes both ways between a TCP connection and a stream until
// both directions have ended, and closes both. The end of one direction is
// passed on as a half-close. A failure either way resets both: the stream
// with the reason, and the connection with a TCP reset. It returns the
// failure, or nil when both directions ended cleanly.
func Relay(conn *net.TCPConn, stream *data.Stream) error {
	var (
		once   sync.Once
		failed error
	)

	fail := func(err error) {
		once.Do(func() {
			failed = err

			_ = conn.SetLinger(0)
			_ = conn.Close()

			stream.Reset(err.Error())
		})
	}

	var directions sync.WaitGroup

	directions.Go(func() {
		_, err := io.Copy(stream, conn)
		if err == nil {
			err = stream.CloseWrite()
		}

		if err != nil {
			fail(err)
		}
	})

	directions.Go(func() {
		_, err := io.Copy(conn, stream)
		if err == nil {
			err = conn.CloseWrite()
		}

		if err != nil {
			fail(err)
		}
	})

	directions.Wait()

	if failed != nil {
		return failed
	}

	return errors.Join(stream.Close(), conn.Close())
}

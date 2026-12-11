package broker

import (
	"testing"
	"testing/synctest"
)

func TestStreamedStopWaitsForInFlightFlush(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		inShow := make(chan struct{})
		releaseShow := make(chan struct{})

		s := &streamed{
			show: func(string) {
				close(inShow)
				<-releaseShow
			},
			pending: []byte("partial\n"),
		}

		flushed := make(chan struct{})
		go func() {
			s.flush()
			close(flushed)
		}()

		<-inShow

		stopped := make(chan struct{})
		go func() {
			s.stop()
			close(stopped)
		}()

		synctest.Wait()

		select {
		case <-stopped:
			close(releaseShow)
			<-flushed
			t.Fatal("stop returned while flush was still running show")
		default:
		}

		close(releaseShow)
		<-stopped
		<-flushed
	})
}

func TestStreamedStopDoesNotWaitOnABlockedShowOnceTheCallIsCanceled(t *testing.T) {
	t.Parallel()

	synctest.Test(t, func(t *testing.T) {
		inShow := make(chan struct{})
		releaseShow := make(chan struct{})
		canceled := make(chan struct{})

		s := &streamed{
			show: func(string) {
				close(inShow)
				<-releaseShow
			},
			canceled: canceled,
			pending:  []byte("partial\n"),
		}
		go s.flush()
		<-inShow

		stopped := make(chan struct{})
		go func() {
			s.stop()
			close(stopped)
		}()
		synctest.Wait()
		select {
		case <-stopped:
			t.Fatal("stop returned before the call was canceled while show was running")
		default:
		}

		close(canceled)
		<-stopped
		close(releaseShow)
	})
}

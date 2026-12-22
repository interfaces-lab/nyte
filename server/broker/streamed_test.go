package broker

import (
	"testing"
	"testing/synctest"
)

func TestStoppingWaitsForAShowInFlightUnlessTheCallIsCanceled(t *testing.T) {
	t.Parallel()

	for _, canceling := range []bool{false, true} {
		synctest.Test(t, func(t *testing.T) {
			inShow, letGo, canceled := make(chan struct{}), make(chan struct{}), make(chan struct{})
			s := &streamed{
				show: func(string) {
					close(inShow)
					<-letGo
				},
				canceled: canceled,
				showing:  make(chan struct{}, 1),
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
				t.Fatal("stop returned while show was running and the call went on")
			default:
			}

			if canceling {
				close(canceled)
				<-stopped
				close(letGo)
				return
			}
			close(letGo)
			<-stopped
		})
	}
}

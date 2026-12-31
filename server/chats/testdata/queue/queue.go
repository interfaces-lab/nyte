// Package queue models one waiting message across a quota failure and retries.
package queue

// Kind distinguishes the owner's two delivery choices from a background report.
type Kind string

const (
	Queue  Kind = "queue"
	Steer  Kind = "steer"
	Report Kind = "report"
)

// Event is an operation on a run with both a steer and a queued message waiting.
type Event string

const (
	Quota   Event = "quota"
	Retry   Event = "retry"
	Arrive  Event = "report"
	Claim   Event = "claim"
	Take    Event = "take"
	Stop    Event = "stop"
	Finish  Event = "finish"
	Commit  Event = "commit"
	Deliver Event = "deliver"
)

// Place records where a message went when it first left the inbox.
type Place string

const (
	Waiting   Place = "waiting"
	Held      Place = "held"
	Joined    Place = "joined"
	Withdrawn Place = "withdrawn"
	Next      Place = "next"
)

// Step follows one item through a retry, up to the owner's first delivery after the run ends.
//
//golean:verify holds : ∀ (kind : Kind) (events : List Event), (kind = Queue ∨ kind = Steer) →
//golean:verify+ Deliver ∉ events → events.foldl (Step kind) (Step kind Waiting Quota) = Held
//golean:verify reportJoins : ∀ event : Event, (event = Claim ∨ event = Take) → Step Report Waiting event = Joined
//golean:verify delivery : Step Steer Held Deliver = Next ∧ Step Queue Held Deliver = Waiting ∧ Step Report Waiting Deliver = Next
//golean:verify once : ∀ (kind : Kind) (place : Place) (events : List Event), (place = Joined ∨ place = Withdrawn ∨ place = Next) →
//golean:verify+ events.foldl (Step kind) place = place
//golean:verify reportPath : ∀ events : List Event, Deliver ∉ events →
//golean:verify+ events.foldl (Step Report) Waiting = (if Claim ∈ events ∨ Take ∈ events then Joined else Waiting)
func Step(kind Kind, place Place, event Event) Place {
	if place != Waiting && place != Held {
		return place
	}
	if event == Deliver {
		if kind == Queue {
			return Waiting
		}
		return Next
	}
	if place == Held {
		return Held
	}
	if event == Stop && kind == Steer {
		return Withdrawn
	}
	if (event == Quota || event == Stop) && kind != Report {
		return Held
	}
	if (event == Claim || event == Take) && kind != Queue {
		return Joined
	}
	return Waiting
}

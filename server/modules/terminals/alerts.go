package terminals

import (
	"context"
	"fmt"
	"reflect"
	"strings"
	"sync"
	"time"

	"golang.org/x/sys/unix"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/modules/activity"
)

// alertEvery is how often a terminal's records reach activity.watch at
// most, so a program that reports its progress in a loop doesn't send every
// watcher the list each time.
const alertEvery = 250 * time.Millisecond

// Alert has the records programs report with OSC 7501 reach the owner
// through records, as activity records with the app terminal, tied to the
// terminal's chat. server is the ID of this server. A record a Nyte client
// reports about it is left out, because the server already has it. Call
// Alert before Recover.
func (t *Terminals) Alert(records *activity.Activity, server string) {
	t.activity, t.server = records, server
}

// alerts is what a terminal shows of its records in activity.watch, by
// record ID. last is when it was last brought up to date, and due is the
// timer set to do it again.
type alerts struct {
	mu    sync.Mutex
	shown map[string]*alertShown
	last  time.Time
	due   *time.Timer
}

func newAlerts() *alerts {
	return &alerts{shown: map[string]*alertShown{}}
}

// alertShown is an activity record a terminal reports. holder is nil once a
// blocked record has taken the owner's answer: it stays out of the list
// until the program reports something else.
type alertShown struct {
	holder *activity.Holder
	record activity.Record
}

// alert brings what activity.watch shows of term up to date, now or, when
// it did so less than alertEvery ago, once that has passed.
func (t *Terminals) alert(term *terminal) {
	if t.activity == nil {
		return
	}

	a := term.alerts

	a.mu.Lock()
	defer a.mu.Unlock()

	if a.due != nil {
		return
	}

	if wait := alertEvery - time.Since(a.last); wait > 0 {
		a.due = time.AfterFunc(wait, func() {
			a.mu.Lock()
			a.due = nil
			a.mu.Unlock()
			t.alert(term)
		})

		return
	}

	a.last = time.Now()
	wanted := t.alertRecords(term)

	for key, s := range a.shown {
		if _, kept := wanted[key]; !kept {
			if s.holder != nil {
				s.holder.Drop()
			}

			delete(a.shown, key)
		}
	}

	for key, record := range wanted {
		s := a.shown[key]

		switch {
		case s != nil && reflect.DeepEqual(s.record, record):
			continue
		case s != nil && s.holder != nil && s.holder.Update(record):
			s.record = record

			continue
		}

		holder, err := t.activity.Hold(record)
		if err != nil {
			t.log.Warn("couldn't show what a terminal's program reported", "terminal", term.ID, "record", key, "error", err)

			continue
		}

		a.shown[key] = &alertShown{holder: holder, record: record}

		go t.answer(term, holder, key)
	}
}

// alertRecords returns the activity records term's status records show as,
// by record ID. Idle records and those about this server are left out.
func (t *Terminals) alertRecords(term *terminal) map[string]activity.Record {
	t.mu.Lock()
	chat, named := term.Chat, term.Title
	t.mu.Unlock()

	term.mu.Lock()
	defer term.mu.Unlock()

	wanted := map[string]activity.Record{}

	for _, r := range term.status.records {
		if r.state == activity.StateIdle || r.server == t.server {
			continue
		}

		id := "terminal/" + term.ID.String()
		if r.id != "" {
			id += "/" + r.id
		}

		title := r.title
		if title == "" && r.id == "" {
			title = named
		}

		if title == "" {
			title = term.status.app(r.id)
		}

		if title == "" {
			title = "Terminal"
		}

		record := activity.Record{ID: id, App: "terminal", State: r.state, Kind: r.kind, Title: title, Msg: r.msg, Progress: r.progress, Chat: chat}
		wanted[record.ID] = record
	}

	return wanted
}

// answer takes the owner's acts on a record term shows until it lets go of
// it. A blocked record takes one: text, typed into the terminal with Enter
// after it while a program has the foreground, or a dismissal. It then stays
// out of the list until the program reports something else, or comes back
// when the text couldn't reach the program.
func (t *Terminals) answer(term *terminal, holder *activity.Holder, key string) {
	for {
		act, taken, err := holder.Next(context.Background())
		if err != nil {
			return
		}

		term.alerts.mu.Lock()
		s := term.alerts.shown[key]
		blocked := s != nil && s.holder == holder && s.record.State == activity.StateBlocked
		if blocked {
			s.holder = nil
		}
		term.alerts.mu.Unlock()

		if !blocked {
			taken(&api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("record %q is waiting on nothing; go to its terminal", key)})

			continue
		}

		holder.Release()

		if act.Dismiss {
			taken(nil)

			return
		}

		err = t.typeAnswer(term, act.Text)
		taken(err)

		if err != nil {
			term.alerts.mu.Lock()
			delete(term.alerts.shown, key)
			term.alerts.mu.Unlock()
			t.alert(term)
		}

		return
	}
}

// typeAnswer types text into term with Enter after it. It refuses text of
// more than one line, and a terminal whose shell has the foreground again.
func (t *Terminals) typeAnswer(term *terminal, text string) error {
	if strings.ContainsAny(text, "\r\n") {
		return &api.Error{Code: api.CodeBadRequest, Message: "an answer typed into a terminal is one line"}
	}

	group, err := foreground(term)
	if err != nil || group == term.PID {
		return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("the program in terminal %s has stopped waiting", term.ID)}
	}

	_, err = term.master.WriteString(text + "\r")

	return err
}

// foreground returns the process group in term's foreground.
func foreground(term *terminal) (int, error) {
	var group int

	err := term.control(func(fd int) (err error) {
		group, err = unix.IoctlGetInt(fd, unix.TIOCGPGRP)

		return err
	})

	return group, err
}

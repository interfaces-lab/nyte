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

const alertEvery = 250 * time.Millisecond

type alerts struct {
	mu sync.Mutex
	// rerun is the terminal that took these over, whose status they show.
	rerun *terminal
	shown map[string]*alertShown
	last  time.Time
	due   *time.Timer
}

func newAlerts() *alerts {
	return &alerts{shown: map[string]*alertShown{}}
}

func (a *alerts) follow(term *terminal) {
	a.mu.Lock()
	defer a.mu.Unlock()

	a.rerun = term
}

type alertShown struct {
	holder *activity.Holder
	record activity.Record
}

func (t *Terminals) alert(term *terminal) {
	a := term.alerts

	a.mu.Lock()
	defer a.mu.Unlock()

	if a.due != nil {
		return
	}
	if a.rerun != nil {
		term = a.rerun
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

func foreground(term *terminal) (int, error) {
	var group int

	err := term.control(func(fd int) (err error) {
		group, err = unix.IoctlGetInt(fd, unix.TIOCGPGRP)

		return err
	})

	return group, err
}

package broker

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/interfaces-lab/nyte/server/chats"
	"github.com/interfaces-lab/nyte/server/internal/id"
	"github.com/interfaces-lab/nyte/server/internal/supervisor"
	"github.com/interfaces-lab/nyte/server/modules/activity"
	"github.com/interfaces-lab/nyte/server/modules/terminals"
)

const (
	jobColumns = 200
	jobRows    = 50
	jobTitle   = 200

	reportHead = 1 << 10
	reportTail = 3 << 10
)

func (b *Broker) startJob(ctx context.Context, call *chats.ToolCall, dir, command string, within time.Duration) (string, chats.Outcome) {
	chat, run, job := call.Chat(), call.Run(), id.NewTerminal()
	if err := b.terminals.Start(context.WithoutCancel(ctx), terminals.Terminal{ID: job, Folder: dir, Command: command, Chat: &chat, Columns: jobColumns, Rows: jobRows}); err != nil {
		return "Couldn't start the job: " + err.Error(), chats.OutcomeError
	}

	var limit <-chan time.Time
	if within > 0 {
		limit = time.After(within)
	}

	returned, exited, err := b.terminals.Exited(job)
	if err != nil {
		return "Couldn't follow the job: " + err.Error(), chats.OutcomeError
	}

	select {
	case <-returned:
		<-exited
		text, exit, readErr := b.terminals.Text(job)
		if readErr != nil {
			return "Couldn't read what it printed: " + readErr.Error(), chats.OutcomeError
		}
		if code := *exit.Code; code != 0 {
			return fmt.Sprintf("%s\nExit code %d.", clip(text), code), chats.OutcomeError
		}
		return clip(text), chats.OutcomeOK
	case <-time.After(time.Second):
	case <-ctx.Done():
	}

	record := activity.Record{ID: job.String(), App: "job", State: activity.StateWorking, Title: truncate(command, jobTitle), Chat: &chat, Run: &run, Actions: []activity.Action{{ID: "stop", Label: "Stop"}}}
	holder, err := b.activity.Hold(record)
	if err != nil {
		return "Couldn't report the job: " + err.Error(), chats.OutcomeError
	}

	go b.followJob(context.WithoutCancel(ctx), chats.Job{ID: job, Command: record.Title}, holder, record, exited, limit)

	text, _, err := b.terminals.Text(job)
	if err != nil {
		return "Couldn't read what it printed: " + err.Error(), chats.OutcomeError
	}
	return fmt.Sprintf("Running in the background as job %s. Its result will arrive as a message once it ends; until then, read it or stop it with job. So far it printed:\n%s", job, clip(text)), chats.OutcomeOK
}

func (b *Broker) followJob(ctx context.Context, job chats.Job, holder *activity.Holder, record activity.Record, exited <-chan struct{}, limit <-chan time.Time) {
	acting, stopActing := context.WithCancel(ctx)
	go func() {
		for {
			_, taken, err := holder.Next(acting)
			if err != nil {
				return
			}
			taken(b.terminals.Stop(ctx, job.ID))
		}
	}()

	timedOut := false
	select {
	case <-exited:
	case <-limit:
		timedOut = true
		_ = b.terminals.Stop(ctx, job.ID)
		<-exited
	}
	stopActing()

	defer holder.Release()

	text, exit, err := b.terminals.Text(job.ID)
	if err != nil || exit.Code == nil {
		return
	}
	record.State, record.Actions, record.Msg = activity.StateDone, nil, exitNote(*exit.Code)
	if timedOut {
		record.Msg = "Ended at its time limit."
	}
	if *exit.Code != 0 {
		record.State = activity.StateError
	}
	holder.Update(record)

	if ended, _ := b.terminals.Job(job.ID); ended.Stopped && !timedOut {
		return
	}
	printed := supervisor.Clip{Head: reportHead, Tail: reportTail}
	_, _ = printed.Write([]byte(text))
	_ = b.chats.ReportJob(ctx, *record.Chat, job, *exit.Code, fmt.Sprintf("[job %s ended] %s\n$ %s\n%s", job.ID, record.Msg, job.Command, printed.String()))
}

// ReportLostJobs tells each chat which of its jobs ended with the last server.
func (b *Broker) ReportLostJobs(ctx context.Context, lost []terminals.Terminal) {
	for _, term := range lost {
		if term.Chat == nil || term.Command == "" {
			continue
		}
		job := chats.Job{ID: term.ID, Command: truncate(term.Command, jobTitle)}
		_ = b.chats.ReportJob(ctx, *term.Chat, job, -1, fmt.Sprintf("[job %s ended] The Nyte server restarted, which stopped it. Start it again if you still need it.\n$ %s", job.ID, job.Command))
	}
}

// ReportLostSubagents tells each chat which subagents of its agent a stopping
// server cuts off. The message starts a run on the next server.
func (b *Broker) ReportLostSubagents(ctx context.Context) error {
	titles := map[id.Chat][]string{}
	for _, subagent := range b.activity.Subagents() {
		titles[*subagent.Chat] = append(titles[*subagent.Chat], subagent.Title)
	}

	var failed []error
	for chat, lost := range titles {
		named := truncate(strings.Join(lost, ", "), jobTitle)
		job := chats.Job{ID: id.NewTerminal(), Command: named}
		failed = append(failed, b.chats.ReportJob(ctx, chat, job, -1, "[subagents cut off] The Nyte server stopped while these subagents of yours were working, which ended them: "+named+". The files they changed are as they left them. Check how far each one got, and resume or restart those still needed."))
	}
	return errors.Join(failed...)
}

type jobInput struct {
	ID   id.Terminal `json:"id" jsonschema:"the job's ID, as shell answered"`
	Stop bool        `json:"stop,omitzero" jsonschema:"end the job first, and answer once it has exited"`
}

func (b *Broker) job(ctx context.Context, call *chats.ToolCall, input jobInput) (string, chats.Outcome) {
	job, known := b.terminals.Job(input.ID)
	if !known || job.Chat != call.Chat() {
		return fmt.Sprintf("This chat has no job %s.", input.ID), chats.OutcomeError
	}

	if input.Stop {
		if err := b.terminals.Stop(ctx, input.ID); err != nil {
			return "Couldn't stop it: " + err.Error(), chats.OutcomeError
		}
	}

	text, exit, err := b.terminals.Text(input.ID)
	if err != nil {
		return "Couldn't read it: " + err.Error(), chats.OutcomeError
	}

	state := "is running"
	switch {
	case exit != nil && exit.Code == nil:
		state = "ended when the Nyte server restarted"
	case exit != nil:
		state = strings.ToLower(strings.TrimSuffix(exitNote(*exit.Code), "."))
	}
	return fmt.Sprintf("[job %s %s]\n%s", input.ID, state, clip(text)), chats.OutcomeOK
}

func clip(text string) string {
	c := supervisor.Clip{Head: supervisor.OutputHead, Tail: supervisor.OutputTail}
	_, _ = c.Write([]byte(text))
	return c.String()
}

func exitNote(code int) string {
	if code < 0 {
		return "Exited when it was stopped."
	}
	return fmt.Sprintf("Exited with code %d.", code)
}

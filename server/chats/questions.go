package chats

import (
	"context"
	"errors"
	"fmt"
	"slices"

	"github.com/interfaces-lab/nyte/server/api"
	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store"
)

type askParams struct {
	api.Object

	Run     id.Run         `json:"run"`
	ID      id.Question    `json:"id"`
	Call    string         `json:"call,omitzero"`
	Text    string         `json:"text"`
	Options []store.Option `json:"options,omitzero"`
}

// Answer is what the owner answered: one of the question's options, or text
// when the question gave none.
type Answer struct {
	api.Object

	Option string `json:"option,omitzero"`
	Text   string `json:"text,omitzero"`
}

type answerParams struct {
	api.Object

	Chat     id.Chat     `json:"chat"`
	Question id.Question `json:"question"`
	Option   string      `json:"option,omitzero"`
	Text     string      `json:"text,omitzero"`
}

// ask puts a question to the owner and waits for the answer. The question is
// saved, so every client shows it and the chat list counts it; the wait is
// this call staying open, as a claim is.
func (c *Chats) ask(ctx context.Context, engine api.Engine, p askParams) (Answer, error) {
	if problem := questionProblem(p); problem != "" {
		return Answer{}, &api.Error{Code: api.CodeBadRequest, Message: "runs.ask: " + problem}
	}

	var work *working

	answered := make(chan Answer, 1)

	err := c.store.Write(ctx, func(tx *store.Tx) error {
		run, err := requireRun(ctx, tx, p.Run)
		if err != nil {
			return err
		}

		if work, err = c.requireClaim(run, engine); err != nil {
			return err
		}

		// The answer is handed over through the run's record, so the question
		// is known there before any client can see it to answer it.
		c.mu.Lock()
		work.asked[p.ID] = answered
		c.mu.Unlock()

		return store.Ask(ctx, tx, run.Chat, store.Question{ID: p.ID, Run: run.ID, Call: p.Call, Text: p.Text, Options: p.Options})
	})
	if err != nil {
		if work != nil {
			c.mu.Lock()
			delete(work.asked, p.ID)
			c.mu.Unlock()
		}

		return Answer{}, err
	}

	select {
	case answer := <-answered:
		return answer, nil
	case <-work.ended.Done():
		return Answer{}, ended(p.Run, "ending")
	case <-ctx.Done():
	}

	c.mu.Lock()
	delete(work.asked, p.ID)
	c.mu.Unlock()

	// The engine stopped waiting, so nobody is left to hear an answer.
	withdraw := context.WithoutCancel(ctx)

	withdrawErr := c.store.Write(withdraw, func(tx *store.Tx) error {
		run, runErr := requireRun(withdraw, tx, p.Run)
		if runErr != nil {
			return runErr
		}

		_, closeErr := store.CloseQuestion(withdraw, tx, run.Chat, p.ID)

		return closeErr
	})

	return Answer{}, errors.Join(ctx.Err(), withdrawErr)
}

func (c *Chats) answer(ctx context.Context, _ api.Owner, p answerParams) (api.None, error) {
	var asked store.Question

	result, err := c.write(ctx, func(tx *store.Tx) error {
		if _, err := requireChat(ctx, tx, p.Chat); err != nil {
			return err
		}

		open, err := store.Questions(ctx, tx, p.Chat)
		if err != nil {
			return err
		}

		at := slices.IndexFunc(open, func(question store.Question) bool { return question.ID == p.Question })
		if at < 0 {
			return &api.Error{Code: api.CodeConflict, Message: fmt.Sprintf("question %s isn't open in chat %s: it was answered, or its run ended", p.Question, p.Chat)}
		}

		asked = open[at]

		if len(asked.Options) == 0 {
			if p.Text == "" || p.Option != "" {
				return &api.Error{Code: api.CodeBadRequest, Message: "questions.answer: this question takes text, and no option"}
			}
		} else if !slices.ContainsFunc(asked.Options, func(option store.Option) bool { return option.ID == p.Option }) {
			return &api.Error{Code: api.CodeBadRequest, Message: fmt.Sprintf("questions.answer: option %q isn't one of this question's options", p.Option)}
		}

		_, err = store.CloseQuestion(ctx, tx, p.Chat, p.Question)

		return err
	})
	if err != nil {
		return api.None{}, err
	}

	// The question is closed in the store, so this answer is the one that
	// counts. The run's record may be gone if the run ended meanwhile.
	c.mu.Lock()

	if work := c.working[asked.Run]; work != nil && work.asked[asked.ID] != nil {
		work.asked[asked.ID] <- Answer{Option: p.Option, Text: p.Text}
		delete(work.asked, asked.ID)
	}

	c.mu.Unlock()

	return result, nil
}

// A question goes to every client whole, so a client never acts on part of
// one: these bound what one may hold.
const (
	questionText   = 16 << 10
	questionChoice = 32
	choiceLabel    = 200
)

func questionProblem(p askParams) string {
	switch {
	case p.Text == "":
		return "text is empty"
	case jsonSize(p.Text) > questionText:
		return fmt.Sprintf("text takes %d bytes written out; a question holds at most %d", jsonSize(p.Text), questionText)
	case jsonSize(p.Call) > nameLimit:
		return fmt.Sprintf("call takes %d bytes written out; it names a tool call, which takes at most %d", jsonSize(p.Call), nameLimit)
	case len(p.Options) > questionChoice:
		return fmt.Sprintf("there are %d options; a question offers at most %d", len(p.Options), questionChoice)
	}

	for _, option := range p.Options {
		if jsonSize(option.Label)+jsonSize(option.ID) > choiceLabel {
			return fmt.Sprintf("option %s takes %d bytes written out; an option holds at most %d", option.ID, jsonSize(option.Label)+jsonSize(option.ID), choiceLabel)
		}
	}

	return ""
}

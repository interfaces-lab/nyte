package store

import (
	"context"
	"fmt"
	"time"

	"github.com/interfaces-lab/nyte/server/id"
	"github.com/interfaces-lab/nyte/server/store/internal/db"
)

type Spending struct {
	Start, End time.Time
	Offset     time.Duration
	Chat       *id.Chat
	Folder     string
}

type Spent struct {
	Day   string
	Model Model
	Runs  int
	Usage Usage
}

const instant = "2006-01-02T15:04:05"

func SpentByDay(ctx context.Context, from Reader, spending Spending) ([]Spent, error) {
	asked := db.SpentParams{
		Shift:  fmt.Sprintf("%+d minutes", int(spending.Offset.Minutes())),
		Start:  spending.Start.UTC().Format(instant),
		End:    spending.End.UTC().Format(instant),
		Folder: spending.Folder,
	}
	if spending.Chat != nil {
		asked.Chat = spending.Chat.String()
	}

	rows, err := from.queries().Spent(ctx, asked)
	if err != nil {
		return nil, err
	}

	spent := make([]Spent, len(rows))
	for i, row := range rows {
		spent[i] = Spent{
			Day:   row.Day,
			Model: Model{Provider: row.Provider, ID: row.Model},
			Runs:  int(row.Runs),
			Usage: Usage{Input: row.Input, Output: row.Output, CacheRead: row.CacheRead, CacheWrite: row.CacheWrite, Cost: row.Cost},
		}
	}
	return spent, nil
}

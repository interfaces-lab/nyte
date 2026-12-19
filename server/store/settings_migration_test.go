package store_test

import (
	"database/sql"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/interfaces-lab/nyte/server/store"
)

// migrateSettings opens a copy of template, a database a released build
// left, with stored as the owner's settings, and answers what they are once
// the store has migrated it.
func migrateSettings(t *testing.T, template string, stored map[string]string) map[string]jsontext.Value {
	t.Helper()

	path := filepath.Join(t.TempDir(), "nyte.db")
	copied, err := os.ReadFile(template)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, copied, 0o600); err != nil {
		t.Fatal(err)
	}

	old, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	values := map[string]jsontext.Value{}
	for id, value := range stored {
		values[id] = jsontext.Value(value)
	}
	encoded, err := json.Marshal(values)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := old.ExecContext(t.Context(), "INSERT INTO settings (name, value) VALUES ('settings', ?)", string(encoded)); err != nil {
		t.Fatal(err)
	}
	if err := old.Close(); err != nil {
		t.Fatal(err)
	}

	s, err := store.Open(t.Context(), path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	migrated, err := store.Setting[map[string]jsontext.Value](t.Context(), s, "settings")
	if err != nil {
		t.Fatal(err)
	}
	return migrated
}

// releasedDatabase writes a database as the released build 73d040bb18 left
// it, for migrateSettings to copy, and returns its path.
func releasedDatabase(t *testing.T) string {
	t.Helper()

	template := filepath.Join(t.TempDir(), "released.db")
	oldDatabase(t.Context(), t, template, orderings(t)["73d040bb18"])
	return template
}

// absent stands for a setting the owner never set, in the cases below.
const absent = ""

func TestTheTwoSleepSwitchesBecomeOneChoice(t *testing.T) {
	t.Parallel()

	template := releasedDatabase(t)
	for _, keepAwake := range []string{absent, "true", "false"} {
		for _, pauseOnSleep := range []string{absent, "true", "false"} {
			stored := map[string]string{"storage.snapshot_days": "60"}
			if keepAwake != absent {
				stored["agents.keep_awake"] = keepAwake
			}
			if pauseOnSleep != absent {
				stored["agents.pause_on_sleep"] = pauseOnSleep
			}
			want := map[string]string{"storage.snapshot_days": "60"}
			// Only a Mac the owner let sleep differs from keep_awake, the
			// default.
			if keepAwake == "false" {
				want["agents.sleep"] = `"pause"`
			}

			if got := migrateSettings(t, template, stored); !sameSettings(got, want) {
				t.Errorf("agents.keep_awake %q and agents.pause_on_sleep %q migrated to %s, want %v", keepAwake, pauseOnSleep, show(got), want)
			}
		}
	}
}

func TestTheNotificationSwitchesBecomeOneList(t *testing.T) {
	t.Parallel()

	template := releasedDatabase(t)
	states := []string{absent, "true", "false"}
	on := func(state string, byDefault bool) bool { return state == "true" || state == absent && byDefault }
	for _, enabled := range states {
		for _, waiting := range states {
			for _, failed := range states {
				for _, done := range states {
					t.Run(fmt.Sprintf("enabled=%q,waiting=%q,failed=%q,done=%q", enabled, waiting, failed, done), func(t *testing.T) {
						t.Parallel()

						stored := map[string]string{"notifications.dock": "false", "terminal.theme": `"dark"`}
						for id, state := range map[string]string{"notifications.enabled": enabled, "notifications.waiting": waiting, "notifications.failed": failed, "notifications.done": done} {
							if state != absent {
								stored[id] = state
							}
						}

						want := map[string]string{"notifications.dock": "false"}
						when := []string{}
						for choice, picked := range map[string]bool{"waiting": on(waiting, true), "failed": on(failed, true), "done": on(done, false)} {
							if picked {
								when = append(when, choice)
							}
						}
						order := []string{"waiting", "failed", "done"}
						slices.SortFunc(when, func(a, b string) int { return slices.Index(order, a) - slices.Index(order, b) })
						if enabled == "false" {
							when = []string{}
						}
						anySet := enabled != absent || waiting != absent || failed != absent || done != absent
						if anySet && !slices.Equal(when, []string{"waiting", "failed"}) {
							encoded, _ := json.Marshal(when)
							want["notifications.when"] = string(encoded)
						}

						if got := migrateSettings(t, template, stored); !sameSettings(got, want) {
							t.Errorf("migrated to %s, want %v", show(got), want)
						}
					})
				}
			}
		}
	}
}

// sameSettings reports whether got holds exactly the settings in want, each
// with the same JSON text.
func sameSettings(got map[string]jsontext.Value, want map[string]string) bool {
	if len(got) != len(want) {
		return false
	}
	for id, value := range got {
		if string(value) != want[id] {
			return false
		}
	}
	return true
}

func show(settings map[string]jsontext.Value) string {
	encoded, _ := json.Marshal(settings)
	return string(encoded)
}

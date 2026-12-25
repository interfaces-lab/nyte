//go:build codebench

package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/interfaces-lab/nyte/server/client"
)

const (
	armNone = "none"
	// armCalled is the arm whose message begins with a link to the skill
	// nyte-code, as the owner calls one. Nothing else tells its agent of the
	// engine, and nothing else differs from the none arm.
	armCalled = "called"
	// armOptional is the arm of earlier builds, whose agent was told of the
	// engine by a prompt section and left to use it or not. It isn't run any
	// more. Its records said engine.
	armOptional = "optional"

	// skillSetting is the switch those builds had for the section. A build that
	// has it still adds the section, and its trials would be of another arm.
	skillSetting = "code.skill"
	skillName    = "nyte-code"
)

// checkArms says which arms can run.
func checkArms(arms []string) error {
	for _, arm := range arms {
		if arm != armNone && arm != armCalled {
			return fmt.Errorf("-arms takes %s, %s or both, not %q", armNone, armCalled, arm)
		}
	}
	return nil
}

// engineArmOf is the arm of the records that has the engine, which is another
// one in records of earlier builds.
func engineArmOf(records []record) string {
	for _, r := range records {
		if r.Arm != armNone {
			return r.Arm
		}
	}
	return armCalled
}

// byArm puts the none arm first.
func byArm(a, b string) int {
	if (a == armNone) != (b == armNone) {
		if a == armNone {
			return -1
		}
		return 1
	}
	return strings.Compare(a, b)
}

// taught is what a trial confirmed about the skill before its chat was made.
type taught struct {
	// Trusted says catalog.watch gave the copy as a folder the owner trusts,
	// in every arm, so the server reads the copy's .nyte/code.json.
	Trusted bool `json:"trusted"`
	// Setting is the value of code.skill in builds that had it, where on meant
	// that the prompt told of the engine.
	Setting bool `json:"code_skill"`
	// Listed says catalog.watch listed the skill nyte-code for the copy.
	Listed bool `json:"skill_listed"`
	// Skill is the SHA-256 of the SKILL.md the server wrote in its home. The
	// file is there in both arms; only the called arm's message names it.
	Skill string `json:"skill,omitzero"`
	// Link is what the called arm's message begins with.
	Link string `json:"link,omitzero"`
}

var errSeen = errors.New("seen")

// message is what the agent is asked: the prompt, and in the called arm the link
// to the skill before it.
func (t taught) message(prompt string) string { return t.Link + prompt }

// told confirms what the arms have in common and gives what they differ in.
// Both wait until the server lists the skill, whose file its agent writes as
// it starts, and find that no switch of a prompt section is left in the build:
// only then does a chat start with the same prompt in both. -dry compares the
// prompts themselves.
//
// Before that the copy is made a folder the owner trusts, as the desktop's
// Trust Folder dialog does. A trusted folder's context files are preloaded, and
// its .nyte/code.json is read: the none arm has both, and its declaration does
// nothing unless the agent runs nyte code unasked, which the summary flags.
func told(ctx context.Context, owner *client.Client, arm, home, dir string) (taught, error) {
	ctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	if err := owner.Call(ctx, "workspace.trust", map[string]any{"folder": dir, "trusted": true}, nil); err != nil {
		return taught{}, err
	}
	err := owner.Stream(ctx, "catalog.watch", map[string]any{"folder": dir}, func(event jsontext.Value) error {
		var catalog struct {
			Trusted bool `json:"trusted"`
			Skills  []struct {
				Name string `json:"name"`
			} `json:"skills"`
		}
		if err := json.Unmarshal(event, &catalog); err != nil {
			return err
		}
		for _, skill := range catalog.Skills {
			if catalog.Trusted && skill.Name == skillName {
				return errSeen
			}
		}
		return nil
	}, nil)
	if !errors.Is(err, errSeen) {
		return taught{}, fmt.Errorf("the catalog never said the copy is trusted and lists the skill %s: %w", skillName, err)
	}

	var declared struct {
		Settings []struct {
			ID string `json:"id"`
		} `json:"settings"`
	}
	if err := owner.First(ctx, "settings.watch", map[string]any{}, &declared); err != nil {
		return taught{}, err
	}
	for _, setting := range declared.Settings {
		if setting.ID == skillSetting {
			return taught{}, fmt.Errorf("this build of nyte has the setting %s, so it adds a section on the engine to every prompt: build one without it", skillSetting)
		}
	}

	file := filepath.Join(home, "agent", "skills", skillName, "SKILL.md")
	text, err := os.ReadFile(file) //nolint:gosec // The path is inside the bench's own home.
	if err != nil {
		return taught{}, err
	}
	sum := sha256.Sum256(text)
	confirmed := taught{Trusted: true, Listed: true, Skill: hex.EncodeToString(sum[:])}
	if arm != armNone {
		confirmed.Link = fmt.Sprintf("[$%s](%s) ", skillName, file)
	}
	return confirmed, nil
}

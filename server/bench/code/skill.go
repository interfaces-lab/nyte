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
	"time"

	"github.com/interfaces-lab/nyte/server/client"
)

const (
	armNone   = "none"
	armEngine = "engine"

	// skillSetting is the switch of the code extension
	// (packages/agent/src/extensions/code.ts). On, the extension lists the
	// skill nyte-code and adds one prompt section that points at it, to Nyte's
	// own loop, Claude Code and Codex. Off, it adds neither. nyte code itself
	// runs either way.
	skillSetting = "code.skill"
	skillName    = "nyte-code"
)

// taught is what a trial confirmed about the skill before its chat was made.
type taught struct {
	// Trusted says catalog.watch gave the copy as a folder the owner trusts,
	// in every arm, so the server reads the copy's .nyte/code.json.
	Trusted bool `json:"trusted"`
	// Setting is the value of code.skill as settings.watch gave it.
	Setting bool `json:"code_skill"`
	// Listed says catalog.watch listed the skill nyte-code for the copy.
	Listed bool `json:"skill_listed"`
	// Skill is the SHA-256 of the SKILL.md the server wrote in its home. The
	// file is there in both arms; only the engine arm is pointed at it.
	Skill string `json:"skill,omitzero"`
}

var errSeen = errors.New("seen")

// teach is the one thing the arms differ in. The engine arm leaves code.skill
// as a new home has it, on, and the none arm sets it to false. Both wait for
// the catalog to say so, because a Claude Code or Codex chat keeps the prompt
// it started with.
//
// Both arms first wait for the skill to be listed. The extension connects
// without it and lists it once it is told its setting, so a catalog read
// before that lacks the skill in either arm, and a none arm that took that
// for its answer could start its chat just before the skill appeared.
//
// Before that, and the same in both arms, the copy is made a folder the owner
// trusts, as the desktop's Trust Folder dialog does. A trusted folder's
// context files are preloaded, and its .nyte/code.json is read: the none arm
// has both, and its declaration does nothing unless the agent runs nyte code
// unasked, which the summary flags.
func teach(ctx context.Context, owner *client.Client, arm, home, dir string) (taught, error) {
	ctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	if err := owner.Call(ctx, "workspace.trust", map[string]any{"folder": dir, "trusted": true}, nil); err != nil {
		return taught{}, err
	}
	listed := func(want bool) error {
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
			has := false
			for _, skill := range catalog.Skills {
				has = has || skill.Name == skillName
			}
			if catalog.Trusted && has == want {
				return errSeen
			}
			return nil
		}, nil)
		if errors.Is(err, errSeen) {
			return nil
		}
		return fmt.Errorf("the catalog never said the copy is trusted and the skill %s is listed=%t: %w", skillName, want, err)
	}

	on := arm == armEngine
	if err := listed(true); err != nil {
		return taught{}, err
	}
	if !on {
		if err := owner.Call(ctx, "settings.set", map[string]any{"id": skillSetting, "value": false}, nil); err != nil {
			return taught{}, err
		}
		if err := listed(false); err != nil {
			return taught{}, err
		}
	}

	var declared struct {
		Settings []struct {
			ID    string         `json:"id"`
			Value jsontext.Value `json:"value"`
		} `json:"settings"`
	}
	if err := owner.First(ctx, "settings.watch", map[string]any{}, &declared); err != nil {
		return taught{}, err
	}
	confirmed := taught{Trusted: true, Listed: on}
	for _, setting := range declared.Settings {
		if setting.ID == skillSetting {
			confirmed.Setting = string(setting.Value) == "true"
		}
	}
	if confirmed.Setting != on {
		return taught{}, fmt.Errorf("%s is %t in the %s arm", skillSetting, confirmed.Setting, arm)
	}
	text, err := os.ReadFile(filepath.Join(home, "agent", "skills", skillName, "SKILL.md")) //nolint:gosec // The path is inside the bench's own home.
	if err != nil {
		return taught{}, err
	}
	sum := sha256.Sum256(text)
	confirmed.Skill = hex.EncodeToString(sum[:])
	return confirmed, nil
}

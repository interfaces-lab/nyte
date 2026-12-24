//go:build codebench

package main

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
)

const (
	armNone   = "none"
	armEngine = "engine"
)

// listSkill is the one thing the arms differ in: in the engine arm the agent
// is told the engine's skill exists, and in the none arm it is not. The prompt,
// the model, the server and the nyte on the PATH are the same in both, so
// nyte code is there in the none arm too, unannounced. It returns the SHA-256
// of the SKILL.md it listed.
//
// TODO(code engine): how the skill ships isn't settled. Today this copies the
// skill's folder, given with -skill, into the trial's copy where each agent
// looks for a project's skills: .claude/skills for Claude Code, and
// .agents/skills for Codex and for the agents Nyte runs itself. That needs
// nothing from the server, and it holds only while the server lists the skill
// to no agent on its own. Once the skill ships with the server, as the canvas
// skill does from packages/agent/src/extensions/canvas.ts, the none arm must
// turn that listing off and the engine arm must leave it on, here, through
// whatever switch the skill's author provides: a setting to set over the API
// before the chat is made, or a variable in the server's environment.
func listSkill(arm, skill, dir string) (string, error) {
	if arm != armEngine {
		return "", nil
	}
	text, err := os.ReadFile(filepath.Join(skill, "SKILL.md")) //nolint:gosec // The owner names the skill's folder.
	if err != nil {
		return "", err
	}
	// The copies stay out of git's sight, so the agent's own changes are all
	// git status and the trial's patch show.
	exclude, err := os.OpenFile(filepath.Join(dir, ".git", "info", "exclude"), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600) //nolint:gosec // The path is inside the trial's copy.
	if err != nil {
		return "", err
	}
	defer exclude.Close()
	for _, skills := range []string{".claude/skills", ".agents/skills"} {
		listed := filepath.Join(skills, filepath.Base(skill))
		if _, err := exclude.WriteString("/" + listed + "/\n"); err != nil {
			return "", err
		}
		if err := os.CopyFS(filepath.Join(dir, listed), os.DirFS(skill)); err != nil {
			return "", err
		}
	}
	sum := sha256.Sum256(text)
	return hex.EncodeToString(sum[:]), nil
}

func checkArm(arm, skill string) error {
	switch {
	case arm != armNone && arm != armEngine:
		return errors.New("-arms takes none, engine or both")
	case arm == armEngine && skill == "":
		return errors.New("the engine arm lists the engine's skill: name its folder with -skill")
	}
	return nil
}

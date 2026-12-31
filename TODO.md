# TODO

Open items for this repository. Finished work lives in the commit history.

- [x] Watch the CI run for the 2026-12-31 batch on `main` — run 52948937107 (f4c963b) is green; c48bc6c fixed the smoke-test fixture that broke be892b1.
- [ ] Triage the independent code-review findings for the 2026-12-31 batch once the review lands; fix anything Critical/Important in a follow-up commit.
- [ ] Consider teaching the script itself to check hard-coded paths in scripts and quarantine READMEs; today SKILL.md only tells the agent to grep them manually after a move (the script reads markdown, so those go stale unseen).
- [ ] **Compatibility** — make the skill work across harnesses, not only Claude Code (Codex, Cursor, Gemini CLI, …). Claude Code stays the primary target for now; generalise the Claude Code assumptions: the personal install path `~/.claude/skills/repo-structure-audit`, `.claude/skills/`, `.claude/CLAUDE.md` / `.claude/AGENTS.md`, CLAUDE.md-centric wording, the plugin-marketplace section, and anything the script or docs assume about the host agent.
- [ ] **Generalization** — remove workspace-specific example names from SKILL.md and script comments (`###20261215新增文件/`, `2026年10月20 29…/`, `20260903推进会/`, `20261013…/`, `2026年总结和…/`, `01_方案与上级文件/` …): they were copied from one real document workspace and should become generic, obviously synthetic examples (or placeholders) so the skill is not tied to that workspace's history.

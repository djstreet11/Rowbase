---
name: learn
description: Self-learning loop. Use at the end of any task that taught something durable — a user correction or preference, a new fact about code/env, a design decision, a pitfall, a recurring procedure — to update CLAUDE.md, SPEC.md, docs/decisions.md, docs/progress.md, .claude/skills/ or .claude/agents/.
---

# learn — keep the agent's knowledge current

## The one question
After each task: did I learn something that would have saved time if I had known it at the start? If no, change nothing.

Skip: trivia derivable from code or `git log`, one-off conversation details.

## Where each kind of knowledge goes
| Knowledge | Target |
|---|---|
| User correction | Explicit rule in `CLAUDE.md` (or the relevant skill). Highest priority: never needed twice |
| Stable fact, command, convention, env quirk, gotcha | `CLAUDE.md` → "Project facts" (matching section) |
| Product features, architecture, roadmap | `SPEC.md` (relevant section + "Last update" date) |
| Design choice with alternatives | `docs/decisions.md` (entry newest on top, template below) |
| Current state, open work, next steps | `docs/progress.md` (overwrite, don't append) |
| Recurring multi-step procedure | New skill or extend the closest one; no near-duplicates |
| Area I had to explore and will need again | Reference skill (map: what lives where, entry points, invariants) |
| Skill wrong or incomplete | Fix that skill in place |
| `worker` needed extra instructions | `.claude/agents/worker.md` |
| Anything now false | Fix or delete it — stale knowledge is worse than none |

## Procedure
1. Read the target section first; edit in place, merge with existing lines, prune. Never append dated log entries to `CLAUDE.md`.
2. One line per fact, English, imperative for rules; absolute dates (`YYYY-MM-DD`) only in `decisions.md`.
3. Keep `CLAUDE.md` under ~150 lines: move area-specific detail into the matching skill instead of growing it.
4. New skill: `.claude/skills/<kebab-name>/SKILL.md`, English, under ~80 lines. Frontmatter `name` + one-sentence `description`
   stating exactly WHEN to use it (task, area, keywords). Procedure = numbered steps, exact commands, minimal example, pitfalls,
   how to verify. Reference = map, not a copy of the code. Add it to the Skills line in `CLAUDE.md` → Layout.
5. Commit knowledge changes separately: `git commit -m "docs: knowledge — <summary>"` (only when committing is in scope).
6. Report in the «Знания» line of the final report: files updated or created, one line each, or «без изменений».

## decisions.md entry template
```
## YYYY-MM-DD — <title>
Context: … | Decision: … | Alternatives: … | Consequences: …
```

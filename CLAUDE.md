# Древо — notes for Claude

This file is auto-loaded every session. Details live in `claude/` — read the
relevant file before touching the area it covers.

**New to the project, or chat history was lost?** Start with
`docs/welcome.md` — project overview, rules, and a table of contents for all
documentation.

## Quick facts

- Dev server: `python .claude/nocache_server.py 8199` (never `file://` — ES
  modules need http). Launch via `preview_start({name: "static"})`. Custom
  server exists because stock `http.server`'s 1s `Last-Modified` granularity
  serves stale 304s during fast edits.
- No build step, vanilla JS/CSS, ES modules.
- **No colons in descriptions.** Perk/combo/note/tip descriptions (including
  table cells) must not use `:`. Use `.`, `,` or `—` instead. See
  `claude/collaboration.md`.
- `MOBILE_ADAPT` (mobile tab layout toggle) exists in **two** places that
  must be changed together by hand: `js/constants.js`'s `export const
  MOBILE_ADAPT` and a duplicate plain `var` in `index.html`'s early inline
  script. See `claude/mobile-layout.md`.
- **Planning/proposing non-trivial changes** — this project uses
  [OpenSpec](https://github.com/Fission-AI/OpenSpec) (`openspec/` +
  `.claude/commands/opsx/`). Before implementing anything more than a small
  fix, prefer `/opsx:propose "<idea>"` (or `/opsx:explore` if the idea isn't
  fully formed yet) over just diving in — it writes a reviewable
  proposal/design/tasks set under `openspec/changes/` first. `/opsx:apply`
  implements an approved change, `/opsx:archive` files it once done.
  `openspec/config.yaml`'s `context:` block carries the same "read
  CLAUDE.md/claude/*.md first" grounding for whatever generates these
  artifacts — keep it in sync if those docs' scope changes.

## Working rule: "cap"

When the user writes **"cap"**, that means: commit and push (to **all**
remotes — `origin` and `origin-gitlab`), then remind them to run
`bash scripts/backup_to_obsidian.sh` (a zip of HEAD into their Obsidian
vault — a safety layer against losing the GitHub/GitLab accounts).
**Never run that script yourself** — not during testing, not after "cap".
Only `bash -n scripts/backup_to_obsidian.sh` (syntax check) is fine, and a
run with `--dest <temp dir>` only if the user explicitly allows it (delete
the temp dir afterwards). Without "cap" or an explicit request, don't
commit or push.

## Read before working in these areas

- **Any UI/DOM work, verification, or "is this actually rendering" doubt** →
  `claude/dev-workflow.md` (sandbox rAF/screenshot quirks, how to actually
  prove something painted).
- **Creating SVG elements in JS, or connector-line visuals** →
  `claude/gotchas.md`.
- **The UI zoom feature (`js/zoom.js`, +/− buttons)** →
  `claude/zoom-architecture.md`.
- **Mobile/tablet tab layout, `MOBILE_ADAPT`, anything touching `.col`
  visibility** → `claude/mobile-layout.md`.
- **`note-link-popup.js`'s cascading chain layout** →
  `claude/cascade-layout.md`.
- **Perk/ability lore, souls, memory, cloning, amuons** → `claude/lore.md`.
- **How this user gives feedback and expects iteration** →
  `claude/collaboration.md`.

These used to live only in Claude's local per-machine memory
(`~/.claude/projects/.../memory/`), which doesn't travel with the repo to
another computer — moved here instead so a fresh session on any machine has
the same context.

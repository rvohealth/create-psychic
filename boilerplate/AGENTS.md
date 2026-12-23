## CRITICAL: load psychic-skill before backend work

This is a Dream ORM / Psychic web framework application. Before reading or editing **any** file under `api/`, you MUST load **psychic-skill**. It is the single source of truth for Dream and Psychic conventions — generators, migrations, STI, serializers, controllers, naming, testing. There are no inline framework rules in this file.

How to load it depends on your agent:

- **Codex CLI** auto-discovers skills from its skills directories. Confirm a `psychic-skill` skill is listed; if not, install it per `api/AGENTS.md`. <!-- source: https://developers.openai.com/codex/skills accessed 2026-04-25 -->
- **Any other agent that does not natively support skills** (Aider, Cursor, Cline, Windsurf, Gemini CLI, etc.): treat the skill files as prescribed reading. See `api/AGENTS.md` for the file locations and the order to read them in.

Do not attempt backend work without the skill loaded — every previous attempt has produced code that violates framework conventions.

## Project layout

There is **no root `package.json`**. The repo is a monorepo containing:

- `api/` — the Dream/Psychic back end. Almost every script you run is defined in `api/package.json`, and `api/` is the directory you run it from.
- One or more front-end apps in sibling directories (e.g. `client/`, `admin/`, `internal/`), each with its own `package.json`. Names and count are project-specific.

## Installing dependencies

Run `pnpm install`, `npm install`, `yarn install` or `bun install`, whichever matches the app's lockfiles, inside **each directory that has a `package.json`** — `api/` and every front-end directory. There is no root install.

## Where to run commands

**From `api/` — almost everything:**

- `{{PM}} psy <command>` — Psychic CLI (migrations, generators, `sync`, `db:reset`, etc.). Always check a command's `--help` before using a generator. With npm, and only npm, options go after a `--`: `npm run psy <command> -- --help`.
- `{{PM}} uspec`, `{{PM}} fspec`, `{{PM}} fspec:visible` — unit specs, headless feature specs, and feature specs with a visible browser. Feature specs drive the front-end apps.
- `{{PM}} web:dev`, `{{PM}} worker:dev`, `{{PM}} ws:dev` — API web server, background worker, and websocket server.
- **Front-end dev servers also launch from `api/`.** Generated projects include wrapper scripts — typically `{{PM}} client`, `{{PM}} admin`, `{{PM}} internal` (and a `:fspec` variant of each used by feature specs) — that run `{{PM_CWD}}=../<name> next dev`. **Do not `cd` into a front-end directory to start it.**
- Front-end code reads the API's URL from `VITE_API_URL` (React, Vue), `NEXT_PUBLIC_API_URL` (Next.js) or `useRuntimeConfig().public.apiUrl` (Nuxt), never a hardcoded one. Feature specs set it; see "The API's URL in front ends" in `README.md` for development.
- `{{PM}} console` — Psychic REPL.
- `{{PM}} build`, `{{PM}} build:spec` — production and spec/type-check builds.
- `{{PM}} format`, `{{PM}} lint` — prettier write, and eslint + prettier check. Run `{{PM}} format` before committing.

**From a front-end directory — rare:**

Only the scripts defined in that directory's own `package.json` (e.g. `{{PM}} dev`, `{{PM}} build`, `{{PM}} lint`). Day-to-day work rarely needs these; the `api/` wrapper scripts above handle dev server startup.

## Parallel worktrees

To work on a feature in its own git worktree, run `scripts/agent-worktree.mjs <name>` from the project root, not `git worktree add`: it also sets up the worktree's databases, feature-spec ports and env files, and prints the directory to work in. `scripts/agent-worktree.mjs <name> teardown` removes it all, and stops if that would lose work. Add `--discard` only when the user has agreed to delete that work. Limits and details: "Parallel worktrees" in the root `README.md`.

## Front-end datetime handling

Do not hand-roll date, time, or datetime handling in front-end code — no raw `Date` arithmetic, no manual string parsing or formatting, no ad-hoc timezone math. Use a well-maintained datetime library. **Luxon** (`DateTime`, `Duration`, `Interval`) is the recommended default; if the project already uses a different modern library consistently, match it. This applies to every front-end app in the repo (commonly `client/`, `admin/`, `internal/`, but anything outside `api/`).

Backend datetime rules are different and live in the psychic-skill — do not apply this guidance to anything under `api/`.

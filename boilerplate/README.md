# Welcome to your new Dream & Psychic app!

Check out [the docs](https://psychicframework.com/) or the [BearBnB demo app](https://github.com/rvohealth/bearbnb).

Perhaps [create some resources](https://psychicframework.com/docs/controllers/generating#resources)?

If you run into problems, ask questions on [Stack Overflow](https://stackoverflow.com/) using the `dream` or `psychic` tags.

### Parallel worktrees

`scripts/agent-worktree.mjs` gives a feature its own git worktree, databases and feature-spec ports, so several agents or people can work on this app at once. The development database starts as a copy of the main checkout's. From the project root:

```bash
scripts/agent-worktree.mjs my-feature                     # create it and open a shell there
scripts/agent-worktree.mjs my-feature teardown            # remove it, its databases and its branch
scripts/agent-worktree.mjs my-feature teardown --discard  # the same, deleting unsaved work too
```

Teardown stops and lists what would be lost when there are uncommitted files, or commits that are not merged or pushed. If `gh` is installed and signed in, it also asks GitHub whether the branch's pull request was merged; without it, some merged branches look unmerged.

Before removing anything, teardown copies env vars you added in the worktree to the env files of the main checkout and the other worktrees. If you changed a value the main checkout also has, it keeps its own and gets yours as a comment.

To change the names, the ports, or the steps that run after create and before teardown, edit the "Yours to change" section at the top of the script.

Limits:

- It needs macOS or Linux, git 2.31 or newer, a Postgres 13 or newer server, and Postgres client tools (`psql`, `pg_dump`) on your machine at least as new as the server.
- Before git 2.39, teardown recognizes a squash or rebase merge only through `gh`.
- Feature-spec ports are unique among worktrees made from one home directory. Another user of the machine can get the same ones.
- Development servers use the same ports in every checkout, so run them in one at a time. Redis is shared too, so a worker in one checkout can take another's background jobs.
- A variable exported in your shell, such as `DB_NAME`, beats the worktree's env files. The shell that create opens is cleared of the ones the script sets; other terminals are not.
- Running feature specs with a Next.js front end changes its `tsconfig.json`, and migrations write generated files. Commit those, or teardown stops.
- A worktree with an initialized submodule can only be removed with `--discard`.
- Do not move a worktree's directory with `mv`: teardown would take it for deleted and drop its databases.

### The API's URL in front ends

If this app has front ends, feature specs give each one the URL of the API they started. Read it from there instead of hardcoding it:

| Front end  | Variable              | Read it as                         |
| ---------- | --------------------- | ---------------------------------- |
| React, Vue | `VITE_API_URL`        | `import.meta.env.VITE_API_URL`     |
| Next.js    | `NEXT_PUBLIC_API_URL` | `process.env.NEXT_PUBLIC_API_URL`  |
| Nuxt       | `NUXT_PUBLIC_API_URL` | `useRuntimeConfig().public.apiUrl` |

Only the `:fspec` scripts in `api/package.json` set these. In development, Nuxt falls back to `http://localhost:7777` and the others have no value until you set one. If you start an `:fspec` script by hand, export `DEV_SERVER_PORT` first when it is not 7778, because the script does not read `.env.test`.

### AI

This project ships with AI tooling for Dream and Psychic development.

**Psychic-skill** — If you chose to install the psychic-skill during setup, it provides comprehensive rules and conventions for Dream and Psychic development. Codex reads it from `.agents/skills/psychic-skill`. When you selected both Claude and Codex, that is the single committed copy and `.claude/skills/psychic-skill` references it (a symlink repaired on `install` by a root `postinstall`, or a real copy under npm); Claude Code loads it automatically either way.

**AI rules** — `./api/CLAUDE.md` and `./api/AGENTS.md`\* direct your agent to the **psychic-skill**, which is the single source of truth for Dream and Psychic conventions, patterns, and rules. Update the skill itself (via `/psychic-update-skill` or `git fetch origin && git reset --hard origin/main && ./setup` inside the skill directory) to get the latest guidance.

\* if this Psychic app was created without a front-end client, then these files are in the project root

# Security incident — injected `init` payload in the repository

Date: 2026-12-30 · Branches affected: all ten remote branches · Handled on `Development`

## What was found

Commit `df95c6c` on `preview-runtime-fix` ("Apply platform model lock to runtime chat
overrides") was not a normal commit. Its legitimate change is two files
(`services/api/src/routes/ai-proxy.ts` and its test). Everything else in it was added
by something else:

- **23 new files named `init`**, one beside every `package.json`. Each starts with a
  harmless helper and then, after about 780 spaces on the same line, carries about
  33 KB of obfuscated JavaScript ending in `(global,require)`.
- **Every `package.json` rewritten** so that `dev`, `start` and `build` begin with
  `node init && `. The files were also re-serialised.
- **`.gitignore` edited**: `.env`, `.env.local` and `.vscode/` are no longer ignored,
  and `config.bat`, `temp_auto_push.bat`, `temp_interactive_push.bat` and
  `branch_structure.json` are ignored (so files the payload creates never show in
  `git status`).
- **`apps/web/postcss.config.mjs`** had the same payload appended behind a run of tabs.
- `branch_structure.json` — a list of the repository's branches — was added on
  `ai-platform-core-extraction`.

The same pattern was on the tip of every remote branch: `orbin-deployment`,
`Development`, `develop`, `main`, `upstream-main`, `preview-runtime-fix`,
`preview-native-fix`, `feature/orbin-agent-experience-20261227`,
`ai-platform-core-extraction`, `docs/source-extraction-agent-sync-2026-10-10`.

## How it runs automatically

`package.json` scripts are the loading mechanism. Anything that installs and starts
or builds the project on a checkout of an infected branch — `pnpm dev`, `pnpm build`,
`pnpm start`, `next build`, `docker compose build/up` — executes `node init` first.
On 2026-12-29 at 21:08 UTC the automated "Compose build check" workflow built and
started the infected commits on GitHub's runners.

## How it spread

The payload is re-applied to the **newest commit of each branch**. Evidence:

- GitHub's own record says pull request #10 was merged as `78ffd7f` (committer
  "GitHub", clean). `orbin-deployment` was then moved to `41df92d`, a commit with the
  same message and author created two seconds later by a different client, containing
  the payload although both of its parents are clean.
- The Round 1 commit `109d9fe` was replaced on `Development` by a twin, `876ab53`,
  with the same message and author date but different content. That replacement also
  dropped the Round 2 commit that had just been pushed.
- At 21:08 UTC three branches received rewritten tips within 40 seconds.
- An earlier attempt to remove it on `develop` ("SECURITY: remove supply-chain
  payload files…", `37f37ab`) was itself rewritten and still carries the payload.

Whoever or whatever does this has write access to the repository through the account's
token. This cleanup removes the payload from every branch but **cannot stop it from
coming back while that token is valid** — see "What still has to be done".

## What was done

Each infected tip was rebuilt from its own parent with the legitimate changes kept and
the injected parts removed (`clean_branches.py`, `clean_branches_extra.py`):

- every `init` file and `branch_structure.json` dropped;
- every touched `package.json` restored to the parent's exact bytes (or, where the
  commit also changed it legitimately, kept with the `node init && ` prefix removed);
- `.gitignore` rebuilt without the payload's ignore entries and with `.env*` /
  `.vscode/` ignored again; `postcss.config.mjs` restored;
- merge commits on `main`, `upstream-main` and the docs branch rebuilt as real merges
  of their clean parents.

All ten branches were force-pushed with `--force-with-lease` on the exact infected
commit IDs and re-verified from the remote: 0 `init` files, 0 `node init` hooks,
0 payload signatures, 0 helper files.

`orbin-deployment` now points at the clean `Development` tip (Round 1 + Round 2 +
the sharing features), which contains everything the clean merge `78ffd7f` had.

## What still has to be done (needs the account/server owner)

1. **Revoke the GitHub token** that is being used to push (and any other token with
   write access to this repository), then issue a new one. This is the only step that
   stops the rewriter.
2. **Check the Alma Linux server.** If it deployed `orbin-deployment` after
   2026-12-29 19:31 UTC (or any other infected branch), the payload ran there with the
   production environment loaded. Look for `init` files, `config.bat`,
   `temp_auto_push.bat`, `temp_interactive_push.bat`, `branch_structure.json`, and for
   `node init` in `package.json` files:
   `grep -rl "node init" --include=package.json /root/orbin` and
   `find /root/orbin -name init -not -path '*/node_modules/*'`.
3. **Rotate every secret** that server had in its environment: database password,
   JWT secret, internal secret, Stripe keys, AI provider keys, GitHub and Vercel
   tokens, Cloudflare credentials.
4. **Check every machine or agent session** that ran `pnpm install`/`dev`/`build` on
   an infected branch for the same files and for tokens stored in its home directory.
5. Old infected commits remain reachable on GitHub by commit ID until GitHub garbage
   collects them; if they must be removed sooner, ask GitHub Support.
6. Review the workflows that run on every push (`compose-build-check`, `typecheck`,
   `web-runtime-artifact`) — they executed the payload on GitHub-hosted runners.

The payload itself was only read, never executed, during this analysis; what it does
after starting is therefore not documented here.

## Deploying the clean code

This sandbox has no access to the server (no SSH client, address or credentials), so
the deployment could not be performed from here. The documented procedure is:

- bare-metal install: `cd /root/orbin && git fetch origin && git reset --hard
  origin/orbin-deployment && pnpm install && (cd services/api && pnpm db:migrate) &&
  pnpm --filter web build && systemctl restart orbin.service`
- Docker install: `docker compose -f docker-compose.secure.yml pull && docker compose
  -f docker-compose.secure.yml up -d` (migrations run on boot)

Run steps 2 and 3 of the list above on the server **before** starting the clean code.

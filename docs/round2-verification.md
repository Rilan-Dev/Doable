# Round 2 — Sharing, Visual Editing and Platform Verification

Branch: `Development` (deployed as a Vercel preview from this branch; production
is unchanged until approval). All checks below were run against a local
full-stack instance (API, web, PostgreSQL with the real migrations 001–112).
Test accounts: workspace admin `admin@orbin.local`, collaborator `bob@orbin.local`,
newly invited users `designer@example.com` / `second.teammate@example.com`.

## 1. Sharing and collaboration (Lovable parity)

| Problem found (root cause) | Fix | Verified |
| --- | --- | --- |
| Adding a collaborator returned **500** — the application calls `orbin_lookup_user_by_email()` / `orbin_lookup_users_by_ids()` but migrations only ever created the pre-rename `doable_*` names. The invitee was never added and the Share dialog could not list collaborators. | Migration `110_orbin_lookup_function_aliases.sql` defines the `orbin_*` functions (SECURITY DEFINER, same bodies). | Bob is added as editor and appears in the collaborator list. |
| A shared project **did not appear** for the other user: `GET /projects` only listed the user's own workspace projects, and the dashboard always opened on "Recently viewed", which is empty for a new invitee. | `GET /projects` merges projects shared with the caller on the unfiltered first page (`includeShared=true` opts in when a workspace is scoped); the dashboard now opens on **All projects** and marks shared cards with a "Shared with me" badge. | As Bob: 3 shared projects listed first (`sharedWithMe: true`), badges visible in the browser; search/status/folder filters stay scoped. |
| No way to invite someone **without an account** — the API answered "User not found". | New project invitations: migration `111_project_invites.sql`, routes `POST/GET/DELETE /projects/:id/invites`, public `GET /invites/project/:token`, `POST /invites/project/accept`; email with the accept link; page `/invite/project?token=…`; Share dialog "Invite by email" with role (Can edit / Can view / Can manage) and a pending-invitations list with revoke. | Registered users are added instantly; unknown addresses get an emailed link. Accept requires the invited address (Bob gets a clear error on someone else's invite), works once (410 afterwards), revoked links are dead (404), invalid emails are rejected (400). Full browser run: invite → designer signs up → accepts → "Open project" loads the editor. |
| **Duplicate project produced an empty project** — it only inserted a `projects` row and copied no files. Remix (public projects) copied text into `project_files` only, dropping images/fonts, and could copy `.env` files into another user's remix. | `services/api/src/projects/copy-project.ts` copies the source tree (disk first, `project_files` fallback), mirrors text files into `project_files`, copies assets, and never copies `.env*`, `node_modules`, build output or `.git`. Used by Duplicate, community Remix and the new `POST /projects/:id/remix`. | Duplicate of a project with `src/App.tsx`, `public/robots.txt`, a `.woff` asset, a `.env` and `node_modules`: all source files and the font copied, `.env` and `node_modules` excluded. Bob remixed a shared project into his own workspace. Dashboard menu offers "Remix to my workspace" on shared cards. |
| `POST /domains/:domainId/verify` had **no authorization check**. | Same admin/owner gate as domain deletion. | Unknown domain → 404; non-admin → 403. |

## 2. Visual editor

| Problem found (root cause) | Fix | Verified |
| --- | --- | --- |
| **"Copilot SDK error: invalid input value for enum ai_session_mode: \"visual-edit\""** — the application writes `ai_session_mode = 'visual-edit'`, but no migration ever added that value to the Postgres enum. The message blamed Copilot because the generic error handler prefixed every failure with "Copilot SDK error". | Migration `109_ai_session_mode_visual_edit.sql` adds the enum value; `describeChatFailure()` now distinguishes AI-provider errors, database errors and other server errors. | Enum accepts `visual-edit`; chat failures report the real cause. |
| Switching Design Mode **reloaded the preview** and sent it back to the home page — `activateVisualEdit()` rewrote `iframe.src`, and the post-save path forced another reload. | Selection is enabled on the live document through the existing bridge; a single reload is only a fallback if the bridge never reports in (1.5 s). The forced post-save reload is gone. | Browser: navigated the preview to "About", toggled Select → still on "About", one document load (no reload). |
| Design View was always shown; element selection was only reachable from the Design tab. | A **Select / Selecting** toggle in the preview header starts selection from anywhere; the floating toolbar (prompt, parent, code, delete) appears on click; a new **Edit styles** button opens the full property panel (text, colors, spacing, typography, size, border, radius) on demand and keeps the current selection. | Browser: clicking the heading highlights it with an "h1" label and opens the toolbar; "Edit styles" opens the Design panel for the same element without a reload. |

## 3. SEO, Analytics, Speed, Domains, Environments

| Area | Result |
| --- | --- |
| SEO | Project SEO settings (title, description, Open Graph / Twitter tags, robots) are written into the project's `index.html`. Edited the title and description through the files API → the served preview HTML carried the new `<title>`, description and `og:title` after the rebuild. New projects now also get a `public/robots.txt` (allow all), as Lovable ships. |
| Analytics | Built-in analytics work (overview returned visitors, page views, sessions, bounce rate; timeseries, pages, referrers, devices, browsers, OS and realtime endpoints exist). Added a Lovable-style **Google Analytics connector**: migration `112_analytics_google_analytics.sql`, `googleAnalyticsId` on the analytics settings endpoint (validated `G-…`, 400 on bad input) and a "Google Analytics" card in the Analytics panel. The standard `gtag.js` snippet is injected into every served page while connected and removed on disconnect. |
| Speed | Publishing runs a real production build (`vite build`, minified, gzip reported: HTML 0.77 kB, CSS 2.49 kB) and serves that bundle for the published site. |
| Custom domains | Flow exists (add → DNS instructions → verify → SSL) and is plan-gated. Without a published site the API answers "Project must be published at least once before adding a custom domain". Verification is now authorization-checked. |
| Environments / URLs | Preview (`/preview/<projectId>/`) serves the latest work; `POST /deploy/:id/publish` creates a production deployment (`environment: "production"`, `status: "live"`, URL from the configured sites base) and `/deploy/:id/history` lists releases with build logs and rollback. Published output on disk contains the SEO title. In this sandbox the published URL could not be fetched over HTTPS (no local host mapping for the sites hostname) — the build output was checked on disk instead. |

## 4. Reliability fix found during testing

`spawn … EAGAIN` (a transient fork failure under resource pressure) crashed the
whole API process because the uncaught-exception handler only swallowed
`ENOENT`. Transient `EAGAIN` / `EMFILE` / `ENOMEM` spawn errors are now logged
and the process keeps serving.

## 5. Checks

- `tsc --noEmit` clean for `apps/web` and `services/api` (the two pre-existing
  failures on the base branch — `admin-library.ts`, `packages/orbin-sdk` — are
  unchanged).
- ESLint clean on every changed web file.
- Tests: theme engine 14/14, admin theme routes 12/12.
- Production build of the web app (`next build`): passed.
- Migrations 109–112 applied locally in order; all are idempotent.

## 6. Added afterwards (same session)

- Ownership transfer (`POST /sharing/:id/transfer`), password-protected share links
  (`PUT /sharing/:id/share-password`, join via `POST /sharing/:id/share-access`, page
  `/share/<projectId>`) and a per-project "public remixing" toggle
  (`PUT /sharing/:id/remix-settings`, page `/remix/<projectId>`). Migration
  `113_project_sharing.sql`. Each was verified end to end against the local API;
  password hashing has unit tests (`services/api/src/lib/__tests__/share-password.test.ts`).
- The repository was found to carry an injected payload on every branch; see
  `security-incident-payload-cleanup.md`. All branches were cleaned and re-verified.

## 7. Not done / needs a decision

- Database migrations 109–113 are **not applied on the production server**; they run
  during the release (`pnpm db:migrate` on bare metal, automatically on Docker boot).
- The production deployment itself could not be performed from the sandbox (no server
  access); the steps are listed in the incident document.
- Vercel deployment protection for the preview is unchanged.

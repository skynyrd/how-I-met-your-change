# Epic 15 — Polish, Onboarding & Release

> Status: DECIDED CONTEXT. Personal tool first (Q1), local-first `npx`
> (Q2), Anthropic runners (Q3), GitHub device flow (Q5), library + export
> (Q7).

## Purpose

Turn a working product into one that feels finished: the first run, the
waiting experience, errors, settings, performance, accessibility, and the
packaging and docs to ship it.

## Scope

In scope:
- Home/input page with the story library (Epic 16 provides the data)
- First-run onboarding: choose Claude Code (plan) or an Anthropic API key;
  connect GitHub
- Settings: profiles and roles, providers status, privacy and consents,
  data deletion, theme
- Generation (waiting) experience end to end
- Error, empty and edge states, with copy
- "How this story was made" panel (provenance: runner, models, tokens,
  cost, time; what was filtered)
- Performance budgets and accessibility audit
- Packaging (`npx`), versioning, README and docs, license (Q1), release
  checklist

Out of scope: the core features owned by Epics 04–12.

## Important design decisions

- **D15.1** The home page is a single, quiet input: "Paste a pull request
  or commit URL". Below it is the story library (Q7). No marketing hero.
- **D15.2** The first run detects what is available (API keys in env,
  installed CLIs and their login state, Ollama running, `gh` auth) and
  proposes the best option. It is honest about mechanism, billing and data
  recipient (Epic 06 `RunnerInfo`, Epic 13 copy).
- **D15.3** Waiting is part of the story. The generation screen narrates
  progress in sentences ("Reading 31 changed files · Setting aside 19
  mechanical changes · Finding the problem…") and opens the Problem chapter
  as soon as it's ready.
- **D15.4** Every typed error code (Epic 02) has user copy, a cause and a
  next action. No raw stack traces in the UI (they're available behind
  "details").
- **D15.5** Distribution (Q1/Q2): `npx how-i-met-your-change <url>`
  (binary alias `himyc`). A desktop app comes later if chosen.

## Dependencies

- Upstream: all feature epics, Epic 08 (look), Epic 13 (consent/privacy
  copy), Epic 14 (release gates), decisions Q1, Q2, Q5, Q7.

## Risks / open questions

- Onboarding complexity with many runner choices. Default to one clear
  recommendation, with "Other options" collapsed.
- Native dependency (keyring) install issues via `npx`. Prebuilt binaries
  or a graceful fallback are needed.
- License choice affects the "Sign in with ChatGPT" self-serve eligibility
  (open source only) and community contribution. See Q1.

## TODO

### Entry & library
- [x] Home: URL/path input with validation and examples; library list
      (title, repo, date, status), from Epic 16
      _2026-10-04: the library is a grid of story cards with repository badges, models with
      versions, counts and status, filters by repository and headline, and delete (owner's
      request; see Epic 08 "Library cards and badges"). Errors from the engine show under the
      input; empty and engine-less states explain what to do; the top bar keeps one line on
      phones (the mark alone below 440 px). Checked at 1440, 1920, 390 and 360 px in Paper,
      Ink, Dracula, Solarized Light and Gruvbox._
      _2026-10-04 (flows): the input is checked before the page is left (`POST /api/stories`
      answers 400 in plain words: "No folder at …", "This folder isn't a git repository —
      browse to pick one" with a link, "“HEAD~99” is not a commit in bovi"; GitHub inputs pass
      through); what was typed is kept. Under the input: the repository bare revisions are
      read in (`GET /api/browse` → `cwdRepo`). Live and failed runs are cards with the
      repository, the change and the models; a failed one can be dismissed (`DELETE
      /api/jobs/:id`) and sorts by time among the stories; a run tried again since speaks for
      the old one. Back to the library restores its scroll position._
- [x] Browse a repository (`/new`): one pick per tab, a range read live from From/To
      (disabled with a reason when both ends are one commit or one doesn't resolve, via
      `GET /api/repo/rev`), the default range `default…current` only when they differ (else
      `HEAD~1..HEAD`), a slim bar with the pick, the models and "Tell the story →" while the
      button is out of view, stacked commit rows below 720 px, "Told · Open story →" on
      commits that have a story, recent repositories as name + path, `?path=` opens a folder
      (a repository straight at its history)
      _2026-10-04 (flows)_
      _2026-10-04 (flows verify): the slim bar's models never get cut short (the pick gives way;
      on phones the pick, the models and the buttons stack); a stale link reads as one on this
      page and on the home input instead of "Missing or wrong access token"; editing the home
      input puts away the message about what was typed before_
- [ ] Paste-to-start (start as soon as a link is pasted)
- [ ] Re-open a cached story instantly. "Regenerate with another model"
      action (uses `rerun`)

### Onboarding
- [ ] Environment detection summary (from `/api/providers` + GitHub auth
      status)
- [ ] Runner choice screen with two options:
  - [ ] "Claude Code (your Claude plan)": detected/not installed/not
        logged in, with the caveat notice
  - [ ] "Anthropic API key": metered billing
  - [ ] Each shows mechanism, billing, data recipient and caveat
- [ ] API key entry flow (secrets store), with validation by a cheap test
      call
- [x] Claude Code guidance ("Install Claude Code / run `claude auth
      login`"), and re-check
      _2026-10-04 (flows): Doctor and the top bar. `runner.status()` reads `loggedIn` and the
      exit code of `claude auth status --json` (logged out → "Run `claude auth login`"); a
      genuine unknown is a neutral third state ("Claude Code (login not confirmed)", "?" in
      Doctor), never "logged in via unknown". A stale link or a stopped engine shows a neutral
      "Reader link expired", not a Claude Code failure. Doctor lists 12 recent calls of up to
      40 ("Show all (N)")._
      _2026-10-04 (flows verify): `claude auth status` killed before it answers (no exit code)
      is "login not confirmed", not "not logged in"; Doctor shows calls of a stopped run as
      "stopped", not as red errors_
- [ ] "Connect GitHub" device-flow dialog (code, open github.com, waiting,
      connected as @user), with app-installation guidance for private
      org repos
- [ ] Investigation toggle and budget (Advanced), with an explanation of
      what it does and its egress

### Settings
- [ ] Profiles: pick the active profile; advanced per-role overrides
- [ ] Providers: status, models, keys (masked), remove
- [ ] Privacy: consents list with revoke, debug-prompt logging toggle
      (with a warning), links to `docs/privacy.md`
- [ ] Data: cache size, clear story/repo/all
- [x] Data: where stories are saved
      _2026-10-05 (owner): a Folder field with **Browse…** (the engine's folder listing in a Modal), "Move the N stories saved now", "Use the default folder"; `himyc settings --stories-dir <folder|default> [--no-move]`; `PUT /api/settings {storiesDir, moveStories}` → `{…, moved: {moved, left}}`; Doctor's "Stories folder" check and a notice on the library page ("Your stories folder can't be used now", so a missing disk never looks like an empty library); `Engine.generate` stops with `STORE_UNAVAILABLE` before any model call when the folder is gone. See `.plan/decisions.md`_
- [ ] Stories folder: warn when the chosen folder is inside a git repository or a known sync
      folder (the stories hold code); today the card and `docs/security-and-privacy.md` say it
- [x] Export: file names (a pattern of `{repo}` `{change}` `{title}` `{date}`)
      _2026-10-05 (owner): six presets and "your own pattern" with a live check and an example (`checkExportName`, `exportFileName` in `@himyc/schema`); applies to the Export dialog, the engine's download and `himyc export`; `himyc settings --export-name <pattern|default>`_
- [ ] Appearance: theme (system/day/night), reduced-motion override, code
      font size

### Generation experience
- [ ] `ProgressNarration` sentences mapped from SSE events (copy deck)
- [ ] Auto-transition into the story when the Problem chapter arrives, with
      later chapters filling in
- [x] Cancel button; resume after failure (cached stages); the
      `CHANGE_TOO_LARGE` confirmation flow
      _2026-10-04 (flows): Stop sits next to the overall bar. `POST /api/jobs/:id/retry
      {allowLarge?}` starts a browser-started run again from its request (consent is
      remembered, finished stages come from the cache; 409 for runs the CLI started or still
      running, 404 for unknown ones). A change too big stops with "This change has 9,240
      story-relevant lines in 60 changes — stories work best below 8,000." (the server rewrites
      the hint for browser runs; pipeline and CLI wording unchanged), "Tell it anyway — takes
      longer and uses more of your plan" and "Pick a smaller range". Every ending has "Try
      again" and "← Your stories" (source errors also "Browse a repository"); a stop and a
      declined consent are calm ("Stopped by you", "Not sent — nothing left this computer": no
      red rule, no alert). The running stage turns failed/stopped (no bar, no activity); while
      consent is pending nothing is current; elapsed time is the run's (`createdAt`). Stages
      carry a gutter glyph (✓ done in ink, the mark bar current, ○ pending in ink-3 sans)._
- [x] The consent preview names the change and the models first ("Change": `bovi@85b44e2 ·
      subject`; "Sent to": "Opus 5.5 for the analysis and writing", "Haiku 4.5 for sorting the
      changes"), and a "Size" row (story-relevant lines); the run heading shows the resolved
      change too
      _2026-10-04 (flows): `EgressPreview.change/models/changedLines` (additive)_
      _2026-10-04 (flows verify): above `EgressPreview.lineLimit` (additive) the Size row says
      the run will ask before any model reads it; a range of several commits is named "3
      commits, up to “…”" instead of its latest subject alone; Cancel shows no progress bar
      before "Not sent", and its "Try again" asks again; a size stop's library card reads "A
      big change in bovi waits for your OK"_

### Errors & edge states (copy deck + UI)
- [ ] Source: not found, private without auth, rate limited (with reset
      time), git missing, clone failed
- [ ] Model: not configured, auth failed, plan/rate limit reached,
      overloaded, output invalid after repair, context exceeded (suggest
      a bigger-context model or a smaller range)
- [ ] Story: partial (which chapters are affected), nothing meaningful
      (positive framing), binary-only changes
- [x] Offline / engine not running (UI loaded without server)
      _2026-10-04 (flows): without a token the home page and stories say where links come
      from; a stale token (401) shows "This page's link is from an earlier launch of himyc. Run
      `pnpm himyc open` for a fresh one."; an unknown run (404) says "This run belongs to an
      earlier launch of himyc. Finished stories are in your library." without the stage list;
      unknown pages and stories ("Nothing here", "No story here") offer "← Your stories" and
      "Browse a repository"._
- [ ] Remote inputs (GitHub links) are still only checked inside the run (they need the
      network); a check before the run, like local inputs get, would catch a mistyped
      owner/repo on the home page
- [ ] A run left waiting for consent (the page closed) waits until the reader stops; it no
      longer hides the told story or shows as a second card once a newer run of the same
      story exists, but nothing expires it

### Provenance panel
- [ ] "How this story was made": runner + model per stage, tokens, cost
      (metered vs. subscription estimate), duration, cache hits, pipeline
      and prompt versions, and filtered counts

### Performance & accessibility
- [ ] Budgets: story page first render < 1.5 s from cached JSON; diff view
      20k lines smooth; JS bundle < 400 KB gz initial (code-split Shiki,
      ELK and diff)
- [ ] Full keyboard audit, screen-reader pass (VoiceOver + NVDA), contrast
      audit, reduced-motion audit
- [ ] Responsive pass: 1440, 1280, 1024, 768 and 390 px widths
- [x] One page frame: home, New story, Doctor, run, specimen and messages share
      `.page-frame` (base.css; `--page-narrow`, `--page-wide`) and `.page-title`
      (`--text-page-title`, 28 → 36 px) with a kicker; every title starts at the top bar's
      brand (32 px, 16 px on phones)
      _2026-10-04 (flows): measured at 1440, 1920 and 390 px_
- [x] Scroll on route changes: a new page starts at its top (not with a hash, not when only
      the hash or the query changes); the library restores its scroll after loading
      (sessionStorage per history entry)
      _2026-10-04 (flows)_

### Release
- [ ] (Only before any public release, Q1) Choose a license, add
      `LICENSE` and NOTICE for fonts and grammars, ship a project-owned
      GitHub App client ID, and re-verify Anthropic's terms for the Claude
      Code runner
- [ ] README: what it is / isn't, quickstart, runner options with honest
      caveats, privacy summary, screenshots
- [ ] `docs/`: usage, configuration, privacy, runners, troubleshooting,
      contributing (incl. `.plan/` workflow)
- [ ] npm packaging: `bin`, engines, prebuilt web assets, keyring
      prebuilds or fallback; smoke test `npx` on macOS, Linux and Windows
- [ ] Versioning and changelog (Changesets or manual)
- [ ] Release checklist: eval gate thresholds met (Epic 14), provider
      policy copy re-verified (Epic 13 D13.4), Claude Code runner policy
      re-verified (Epic 06), security tests green

## Definition of done

- A new user goes from `npx himyc <url>` to a readable story in one
  sitting, understanding which model ran where, with no dead ends in
  error states.
- The release checklist passes.

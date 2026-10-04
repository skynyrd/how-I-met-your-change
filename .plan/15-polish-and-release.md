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
- [ ] Claude Code guidance ("Install Claude Code / run `claude auth
      login`"), and re-check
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
- [ ] Appearance: theme (system/day/night), reduced-motion override, code
      font size

### Generation experience
- [ ] `ProgressNarration` sentences mapped from SSE events (copy deck)
- [ ] Auto-transition into the story when the Problem chapter arrives, with
      later chapters filling in
- [ ] Cancel button; resume after failure (cached stages); the
      `CHANGE_TOO_LARGE` confirmation flow

### Errors & edge states (copy deck + UI)
- [ ] Source: not found, private without auth, rate limited (with reset
      time), git missing, clone failed
- [ ] Model: not configured, auth failed, plan/rate limit reached,
      overloaded, output invalid after repair, context exceeded (suggest
      a bigger-context model or a smaller range)
- [ ] Story: partial (which chapters are affected), nothing meaningful
      (positive framing), binary-only changes
- [ ] Offline / engine not running (UI loaded without server)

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

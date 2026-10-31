# Epic 13 — Security & Privacy

> Status: DECIDED CONTEXT. Local-first (Q2); Anthropic runners only
> (Q3: Claude Code CLI on the user's plan, Anthropic API key); GitHub device
> flow (Q5); read-only repo investigation tools (Q8); HTML export (Q7).

## Purpose

Make sure source code, which may be private, only goes where the user
explicitly chose. Credentials stay safe. The local engine can't be abused by
other websites or processes. Untrusted repository content can't hijack the
system. Also make every data flow **visible** in the UI.

## Scope

In scope:
- Data inventory and data-flow disclosure (what goes where, and when)
- Egress consent before code is sent to any model provider
- Secrets handling: model API keys, GitHub tokens
- Local server hardening (DNS rebinding, CSRF, cross-origin, port exposure)
- CLI runner sandboxing and repo-config isolation
- Prompt-injection posture
- Logging, redaction, caches and data deletion
- Provider policy copy (retention/training), with sources and review dates

Out of scope: hosted multi-tenant security (not planned; Q2 chose
local-first).

## Data inventory (local-first)

| Data | Stored where | Sent where | Notes |
|---|---|---|---|
| Repository clone (code, history) | local data dir `repos/` | — | Blobless partial clone; deletable via `himyc cache clear` |
| PR/issue metadata | local `stories/<id>/source.json` | — | From GitHub API |
| Context packs (code excerpts, PR text) | **not persisted** by default (debug only) | **Selected model provider only** | Shown in the egress preview |
| Stage outputs / story JSON | local `stories/<id>/` | — | Contains code excerpts (quotes) and narrative |
| Q&A threads | local `stories/<id>/qa/` | Model provider (as follow-up context) | |
| Model API keys | OS keychain (fallback: env vars) | That provider only | Never in `settings.json`, logs or the UI after entry |
| GitHub user token + refresh token (device flow) | OS keychain | github.com only | Never in git config or remotes; env / `gh` fallbacks read at use time |
| Investigation tool reads (Q8) | tool trace in story provenance | Model provider (as tool results) | Read-only, git objects only; listed after the run |
| Exported HTML files (Q7) | wherever the user saves them | wherever the user sends them | Contain code excerpts; privacy summary before export |
| Claude/Codex/Copilot CLI credentials | **Never read by us** | — | The vendor's binary manages them |
| Logs | off by default; local `logs/` when enabled | — | Redacted; prompts excluded unless `--debug-prompts` |
| Telemetry | none | none | MVP has no telemetry at all |

## Egress consent

Before the first model call for a story, the engine computes an
`EgressPreview` and the UI shows it:

```
This story will send code to Anthropic (Claude API, model claude-sonnet-5-5)

  Repository     skynyrd/payments (private)
  Code included  23 files · ~41 KB · from base a1b2c3 and head d4e5f6
  Also included  PR #482 description, 2 linked issues, README excerpt
  Excluded       12 generated/lock/vendored files (never sent)
  Provider terms API data isn't used for training; retained up to 30 days.  ↗ policy

  [ Continue ]   Remember for this repository + provider   [ Choose another model ]
```

- Consent is remembered per (repository, runner, model provider). It is
  re-asked when the provider changes, or when the repo was public and is
  now private.
- With a **local model** on localhost, the preview says "Nothing leaves
  this machine" and needs no consent.
- With **subscription runners** (Claude Code / Codex / Copilot), the policy
  line describes **consumer data controls** (e.g. "Uses your Claude plan;
  whether chats may be used for training follows your Claude privacy
  settings") with a link.
- **Investigation (Q8):** the model chooses which extra files to read, so
  the preview can't list them in advance. It says "The model may also read
  up to 25 additional files (≤ 400 KB) from this repository, read-only."
  After the run, the provenance panel lists exactly which files were read.
  Consent covers this. A setting disables investigation.

## Threat model (local-first)

| Threat | Mitigation |
|---|---|
| A malicious website calls the local engine API (CSRF / drive-by) | Random port; **per-launch bearer token** required on all `/api` routes (passed via URL fragment, kept in memory); strict `Origin` check; no CORS allowances |
| DNS rebinding to `127.0.0.1` | Validate the `Host` header ∈ {`127.0.0.1:<port>`, `localhost:<port>`}; bind 127.0.0.1 only |
| Other local users reading the cache | Data dir permissions 0700; files 0600 |
| Token leakage via git | Per-command auth headers or `GIT_ASKPASS`; never persisted in config; redaction in logs/errors |
| Repo-controlled config executes code via a CLI runner (`.claude/settings.json` hooks, `.mcp.json`, Codex config) | CLI runners run in an **empty temp cwd**, never in the repo; `--safe-mode`/`--strict-mcp-config`/`--tools ""`; Codex read-only sandbox |
| Prompt injection via PR body/code ("ignore previous instructions…") | Runners have **no tools**; data is delimited and labelled untrusted; outputs are schema-validated; quotes must verbatim-match sources; injection can at worst skew narrative, and that risk is documented |
| Prompt injection with investigation tools (Q8) | Tools are our own, read-only, and backed only by git objects at two SHAs (no filesystem, shell or network); budget caps; the Claude Code runner has all built-in tools disabled and only our MCP tools allowed; outputs validated |
| Device flow token theft | Keychain storage; least-privilege GitHub App permissions (read-only); expiring tokens with refresh; "Disconnect" revokes |
| Exported files leaking code | Export privacy summary (Epic 16 D16.5); no secrets ever in exports; Q&A inclusion opt-in |
| XSS from model output or repo content rendered in UI | RichText is parsed into an AST and rendered as React nodes; **never `dangerouslySetInnerHTML`**; code is rendered as text tokens; URLs in content are not auto-linked except known GitHub URLs |
| Malicious diffs (e.g. path traversal names, enormous lines) | Paths are treated as opaque strings and never used to write files; line-length caps in rendering |
| Supply chain (npm deps) | Lockfile, minimal deps, `pnpm audit` in CI, pinned GitHub Actions |
| Untrusted repo makes our own git run hooks | Bare/no-checkout clone; we never run checkout hooks; `core.hooksPath=/dev/null` for our git invocations; no `git submodule update` |

## Important design decisions

- **D13.1** No code leaves the machine without (a) a user-selected runner
  and (b) consent for that repo + provider (except localhost models).
- **D13.2** We never handle subscription credentials for any vendor (see
  Epic 06 D6.4).
- **D13.3** No telemetry, no crash reporting, and no remote calls besides
  GitHub and the chosen model provider. Fonts and assets are bundled.
- **D13.4** Provider policy copy lives in one reviewed file with "last
  verified" dates and links, so it's easy to update when vendors change
  terms.
- **D13.5** Debug prompt logging is opt-in, local only, and marked "contains
  source code" in the UI and CLI.

## Dependencies

- Upstream: Epic 02 (server, store), decisions Q2 and Q3.
- Cross-cutting: Epic 04 (git/token handling), Epic 06 (runners, egress
  metadata), Epic 07 (untrusted-data prompt rules), Epic 09/12 (rendering
  safety, consent UI), Epic 15 (settings and data-deletion UI).

## Risks / open questions

- Provider terms change. Policy copy needs periodic review, so keep it in
  the release checklist.
- Keychain availability on Linux (libsecret may be missing). The fallback
  to env vars must be explained clearly.
- Users may paste a Claude `setup-token` OAuth token into the "API key"
  field. Detect the token prefix if feasible, and explain why it's not
  accepted.
- If a hosted mode is ever added, this epic must be re-planned (multi-tenant isolation,
  server-side key storage, data retention commitments).

## TODO

### Disclosure & consent
- [x] `EgressPreview` computation in the pipeline (files, bytes, extra
      context, excluded files, recipient, policy line)
      _Computed by the engine (`packages/server/src/engine.ts` `preview()`), not the pipeline.
      2026-10-04 (flows): it also names the change as resolved (`bolt@85b44e2` and its
      subject), the models that will read it with their versions and roles, and the
      story-relevant line count (additive optional fields)_
- [x] Consent store (repo × runner × provider), with revoke in Settings
- [x] Consent UI (with Epic 15) and CLI equivalent (`--yes` for scripted
      use, which prints the preview)
      _2026-10-04 (flows): "Change" and "Sent to" (models with versions) are the first rows;
      Cancel ends calmly ("Not sent — nothing left this computer") with "Try again"; consent
      is recorded only on "Send", so a retry after Cancel asks again_
- [x] Local story inputs are checked read-only before any job (`git rev-parse` with the
      fixed safe git config; revisions must pass `isSafeRev` first), so a mistyped path never
      reaches a run
      _2026-10-04 (flows): `packages/server/src/check.ts`_
- [ ] `providers-policy.ts`: per-runner policy summaries, URLs, and
      `lastVerified` dates (seed from `research/ai-execution.md`)

### Secrets
- [ ] Secrets backend: `@napi-rs/keyring` (macOS Keychain, Windows
      Credential Manager, libsecret), plus an env-var backend, plus clear
      errors when no secure store exists
- [ ] Key entry UI: write-only fields, masked display (last 4 chars),
      delete
- [ ] Token-shape checks (e.g. reject a Claude OAuth subscription token in
      an API-key field, with an explanation)
- [ ] GitHub device-flow token storage, refresh and revocation (with Epic
      04)
- [x] Ensure the Claude Code runner's environment allowlist doesn't pass
      our GitHub or Anthropic tokens to the `claude` process

### Local server hardening
- [x] Bind 127.0.0.1 only. Random port
- [x] Per-launch token: generated by the CLI, passed in the URL fragment,
      stored in memory; `Authorization: Bearer` on every request, and SSE
      via a query token or cookie scoped to 127.0.0.1 (pick one, document
      it)
      _SSE is read with `fetch` + `Authorization` header (no query token, no cookie). The UI keeps the token in `sessionStorage` (this tab only) so reloads work, and strips it from the address bar_
- [x] `Host` and `Origin` validation middleware with tests (rebinding,
      cross-site POST)
      _`packages/server/src/security.ts`, tests in `packages/server/test/server.test.ts`; also refuses `Sec-Fetch-Site: cross-site`_
- [x] Security headers on served UI: strict CSP (self only, no inline
      scripts), `X-Content-Type-Options`, `Referrer-Policy: no-referrer`
      _CSP allows `'wasm-unsafe-eval'` for Shiki and inline style attributes; no inline scripts. Fonts are never inlined as data URLs_

### Process & repo isolation
- [x] Git invocations: `-c core.hooksPath=/dev/null`, no checkout, no
      submodules, `GIT_TERMINAL_PROMPT=0`, credentials per command
- [x] CLI runners: temp cwd per call, cleanup, locked-down flags (Epic
      06), no inherited env beyond an allowlist (PATH, HOME, locale, vendor
      config dirs)
- [x] Data dir permissions (0700/0600) and tests

### Content safety
- [x] RichText renderer: AST-only; fuzz test with hostile strings
      (HTML, `javascript:` URLs, giant tokens) — `apps/web/test/richtext.test.ts`
- [ ] Fix: `-c diff.external=` sets an empty external diff instead of
      turning it off (`sources/src/git.ts:32`); callers without
      `--no-ext-diff` fail (`it.fails` in `sources/test/git.test.ts`)
- [x] Prompt "untrusted data" delimiters and instructions (with Epic 07)
- [x] RepoTools sandbox tests (path traversal, unknown SHAs, budget
      exhaustion) and the egress trace (Epic 06)
- [ ] Injection test fixtures: PR bodies and code comments that try to
      steer the narrative or exfiltrate; verify validators and the
      no-tools posture (Epic 14)

### Logs & data lifecycle
- [ ] Redaction utility (tokens, keys, `Authorization` headers, URLs with
      credentials), applied to all log sinks and error messages
- [ ] `--debug-prompts` opt-in, with a warning banner
- [ ] Data deletion: per story, per repo, everything (`himyc cache
      clear --all`), and Settings UI equivalents
- [ ] `docs/privacy.md`: a plain-language data-flow doc, linked from
      Settings and the README

## Definition of done

- The egress preview and consent are shown before any code is sent;
  localhost models are clearly labelled.
- Security tests pass for CSRF, rebinding, XSS fuzzing and token redaction.
- No credential for any subscription product is ever read, stored or
  transmitted by our code.

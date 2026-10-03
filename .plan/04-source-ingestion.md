# Epic 04 — Source Ingestion (GitHub & Git)

> Status: DECIDED SCOPE.
> - **Q4:** PRs and commits (plus compare URLs) from GitHub, public and
>   private, and from **local repositories**.
> - **Q5:** "Connect GitHub" via the **OAuth device flow** (GitHub App by
>   default, Q5.1), with env / `gh` token fallbacks.

## Purpose

Turn a user input (a PR URL, a commit or compare URL, or a local repo
path plus ref/range) into a normalized `RawChange`: metadata, base and head SHAs, the unified
diff, lazy access to full file contents at both sides, and the human context
around the change (PR body, commit messages, linked issues).

## Scope

In scope:
- Input parsing and resolution
- GitHub metadata retrieval: PR, commits, linked issues
- Git object retrieval through a cached **blobless partial clone**
- Diff generation with rename detection
- A lazy file-content accessor (base/head) for context packing and "expand
  context" in Diff mode
- Repository context: README, manifest files, top-level tree, and code owners
  where useful
- Auth: the GitHub device flow, token storage/refresh, fallbacks; rate
  limits, retries, caching
- Local repositories (read-only), with optional PR enrichment through a
  GitHub remote

Out of scope: diff parsing and classification (Epic 05). Non-GitHub hosts
such as GitLab and Bitbucket are later; the interface stays host-agnostic.

## Interface

```ts
interface ChangeSource {
  /** Cheap: parse + validate input, no network. */
  parse(input: string): SourceRef | ParseError;
  /** Network: resolve refs to SHAs, fetch metadata, ensure objects are available locally. */
  resolve(ref: SourceRef, opts: { signal: AbortSignal; onProgress }): Promise<RawChange>;
}

interface RawChange {
  source: SourceRef;
  meta: ChangeMeta;                   // see Epic 03
  unifiedDiff: string;                // `git diff --find-renames --full-index -U<n> base head`
  files: FileAccessor;                // lazy
  repoContext: RepoContext;
}
interface FileAccessor {
  read(path: string, side: 'old' | 'new'): Promise<string | null>;  // null if absent/binary
  list(side: 'old' | 'new', dir?: string): Promise<string[]>;       // for tree overviews
  grep(pattern: string, side: 'old' | 'new', pathGlob?: string): Promise<GrepHit[]>;  // retrieval + RepoTools (Q8)
}
interface RepoContext {
  readme?: string;                    // truncated
  manifests: { path: string; content: string }[];   // package.json, pyproject, go.mod, Cargo.toml…
  topLevelTree: string[];
  primaryLanguages: string[];
}
```

## Recommended strategy: GitHub API for *metadata*, git for *code*

```
input URL ──parse──▶ SourceRef
                         │
         ┌───────────────┴────────────────┐
         ▼                                ▼
  GitHub REST/GraphQL               git (blobless clone, cached)
  • PR title/body/labels            • git clone --filter=blob:none --no-checkout
  • commit messages                 • git fetch origin pull/N/head  (PRs, incl. forks)
  • linked/closing issues           • git merge-base base head
  • issue title/body                • git diff --find-renames base...head
                                    • git show <sha>:<path>  (lazy blobs)
```

Why:
- **Code via git**: no per-file API calls. No REST diff size limits (the
  REST diff and files endpoints cap the number of files; verify the current
  caps). Full file contents at any SHA. Identical code paths for local
  repositories (Q4). Public clones don't consume the REST rate limit.
- **Metadata via API**: PR bodies, linked issues and labels exist only on
  GitHub.
- **Degrades gracefully**: with no token, use REST unauthenticated (low rate
  limit, about 60 requests per hour per IP; verify), and parse issue
  references from text (`#123`, `fixes #123`, full URLs). The GraphQL
  `closingIssuesReferences` field needs a token.

Alternative, kept possible for a future hosted mode: a `GitHubApiSource` that
uses only REST (`.diff` media type plus contents API). It is noted but not
built in the MVP.

## Important design decisions

- **D4.1** PR diff = `merge-base(base, head)..head` (what GitHub shows in
  "Files changed"). A commit's diff is against its first parent. A merge
  commit is diffed against its first parent, with a warning. A root commit is
  diffed against the empty tree.
- **D4.2** Clones are cached per repository under the data dir (Epic 02) and
  fetched incrementally. Blobs are fetched lazily, so large repos stay cheap.
- **D4.3** Credentials are **never written into `.git/config`** or a remote
  URL. Pass the token per command (`git -c http.extraHeader="Authorization:
  Bearer …"`, or `GIT_ASKPASS`) and redact it from logs (Epic 13).
- **D4.4** Auth order: **the connected account (device flow token from the
  keychain)** → `GITHUB_TOKEN`/`GH_TOKEN` env → `gh auth token` →
  unauthenticated (public only). The UI shows which one is in use.
- **D4.7** **Device flow via a GitHub App (Q5.1 default).**
  - Permissions: Contents (read), Pull requests (read), Issues (read),
    Metadata (read). Expiring user tokens with refresh.
  - The app must be installed on each account/org whose **private** repos
    are read. Public repos work without installation (verify).
  - The client ID is configurable. Since the tool is personal for now (Q1),
    the owner registers the app once (setup doc in this epic); an
    open-source release would ship a project-owned client ID.
  - Device flow needs no client secret.
  - The alternative, an OAuth App with the `repo` scope, grants write access
    too. Supported only behind a setting.
- **D4.8** For private repos, git uses the same token
  (`http.extraHeader` per command). A GitHub App user token works for
  `git fetch` over HTTPS on repos the installation covers (verify in the
  spike).
- **D4.9** Local sources are **strictly read-only**: no checkout, no index
  or worktree changes, and no fetch unless the user asks for PR enrichment.
  Uncommitted changes are out of scope for the MVP (the input is
  commits/ranges).
- **D4.5** Linked context is limited for the MVP: the PR body, commit
  messages, and issues referenced from them in the same repository (title +
  body, truncated). Cross-repo issues, Jira and Linear are later.
- **D4.6** Review comments and discussion threads are **not** ingested in the
  MVP. They're noisy and costly, and the product isn't review-centric.
  Revisit if evals show the problem chapter lacks evidence.

## Dependencies

- Upstream: Epic 02 (store/data dir, error model), Epic 03 (`SourceRef`,
  `ChangeMeta`), Epic 13 (token storage and redaction rules).
- Downstream: Epic 05 (consumes `unifiedDiff` and `FileAccessor`), Epic 07
  (`meta`, `repoContext`), Epic 05/06/12 (`FileAccessor` read/list/grep
  back deterministic retrieval and the RepoTools).

## Risks / open questions

- **GitHub App installation friction** for private org repos (an org admin
  may need to approve). Fallbacks: env/`gh` token, or an OAuth App.
- Token refresh races when several requests hit an expired token. Use a
  single-flight refresh.
- Very large monorepos: even blobless clones fetch all commits and trees,
  which can mean hundreds of MB. Mitigations: `--depth` + `--shallow-since`
  for the relevant range, `--filter=tree:0`, or falling back to the API
  source above a size threshold. Measure on a large repo (e.g. a major
  open-source monorepo).
- Force-pushed or deleted PR heads: `pull/N/head` still exists on GitHub. A
  head SHA might not, so handle `SOURCE_NOT_FOUND`.
- Fork PRs from deleted forks: handled by the `pull/N/head` refspec.
- GitHub Enterprise hosts: the URL parser must accept a configurable host.
  Only github.com is tested in the MVP.
- `git` must be installed. `himyc doctor` checks it (Epic 02).
- Windows: path separators, CRLF in diffs (`core.autocrlf`). Disable
  autocrlf in our clone config.

## TODO

### Input parsing
- [x] Parse GitHub URLs: `/pull/N`, `/pull/N/files`, `/pull/N/commits/<sha>`,
      `/commit/<sha>`, `/compare/<base>...<head>`, plus short forms
      `owner/repo#N` and `owner/repo@sha`
- [x] Parse local inputs: `.`, `<path>`, `<path>@<ref>`,
      `<path> <base>..<head>`, and `HEAD~1` relative to the cwd
- [x] Clear `ParseError` messages with examples of accepted formats
- [x] Unit tests over a URL table, including trailing slashes, query strings
      and anchors

### Auth
- [ ] Register a GitHub App (owner, one-time). Write
      `docs/github-app-setup.md`: permissions per D4.7, device flow enabled,
      expiring tokens on, install on the needed accounts/orgs
- [x] Device flow: `POST /login/device/code` → show `user_code` +
      verification URI (UI dialog and CLI `himyc login`) → poll
      `/login/oauth/access_token` (honoring `interval` and `slow_down`) →
      store access and refresh tokens in the keychain (Epic 13)
- [ ] Token refresh (single-flight) and revocation/"Disconnect GitHub"
- [ ] Detect "repo not covered by installation" (404 on a private repo
      while connected), and show "Install the app on <owner>" with a link
- [x] The auth chain (D4.4) as a `GitHubAuthProvider`, including env and
      `gh auth token` fallbacks
- [ ] Token validation (`GET /user`, `/rate_limit`), reported in
      `himyc doctor` and Settings
- [ ] Optional OAuth App mode behind a setting (D4.7 alternative)
- [ ] Spike: a GitHub App user token can `git fetch` private repos over
      HTTPS via `http.extraHeader`; public repos are readable without
      installation

### GitHub metadata client
- [x] Thin REST client (fetch-based or Octokit) with ETag caching,
      rate-limit header handling and retry-after support
- [x] PR: title, body, author, state, labels, base/head refs and SHAs,
      commits list, merged_at
- [x] Commit: message, author, parents
- [ ] Linked issues: GraphQL `closingIssuesReferences` (with a token), plus
      text parsing of PR body and commit messages for `#N`, `GH-N` and issue
      URLs. Fetch each issue's title and body (truncated, e.g. 4 KB)
- [x] Map errors: 404 (not found, or private without auth), 401/403 (auth),
      403/429 with a rate-limit header (`GITHUB_RATE_LIMITED`, with the reset
      time)

### Git layer
- [x] `GitRunner`: spawn `git` with an args array (no shell), a timeout, an
      `AbortSignal`, stdout streaming and stderr capture. Fixed env:
      `GIT_TERMINAL_PROMPT=0`, `LC_ALL=C`
- [ ] Repo cache manager: `ensureClone(host, owner, repo)` → blobless bare
      clone, with lock files to avoid concurrent clones
- [x] `ensureObjects(shas[])`: fetch `pull/N/head`, or a specific SHA
      (`git fetch origin <sha>` works on GitHub for reachable SHAs)
- [x] `mergeBase(a, b)`, `diff(base, head, {renames: true, contextLines})`,
      `show(sha, path)`, `lsTree(sha, dir)`, `grep(sha, pattern)` (using
      `git grep` against a tree-ish)
- [x] Binary and large-file detection (`git diff --numstat` shows `-` for
      binary; size check via `git cat-file -s`)
- [ ] Cache eviction policy (LRU by last use, size cap, `himyc cache clear`)
- [x] `LocalGitSource` reuses the same `GitRunner` on the user's repo
      path, **read-only** (D4.9). Metadata comes from commit messages
- [ ] PR enrichment for local sources: detect a github.com remote; find the
      PR containing the head commit (`GET /repos/{o}/{r}/commits/{sha}/pulls`);
      offer it to the user; use its title, body and linked issues
- [x] Local input forms: `.`/`<path>` (HEAD vs. parent), `<sha>`,
      `<base>..<head>`, `<branch>` (merge-base with the default branch →
      branch tip)

### Repo context
- [x] README (first ~6 KB), manifest detection by language, and a top-level
      tree (depth 2, capped)
- [ ] Primary-language estimate (by changed-file extensions plus manifest
      presence)

### Output
- [x] Assemble `RawChange`. Persist `source.json` (meta) in the story dir.
      Keep the diff text cached
- [x] Emit progress events: `resolving`, `cloning (x MB)`, `fetching`,
      `diffing`, `metadata`

### Tests
- [x] Integration tests against a **local fixture git repo** built by a
      script (no network): renames, binary, merge commit, root commit,
      CRLF, submodule change
- [x] Recorded HTTP fixtures for GitHub responses (PR, commit, issues, rate
      limit, 404, private-without-auth)
- [ ] One opt-in live smoke test against a small public repo (skipped in CI
      without a token)

## Definition of done

- `resolve()` returns a correct `RawChange` for PR, commit and compare URLs
  on public and private repos (connected via the device flow), and for
  local repo commits and ranges.
- No token ever appears in git config, logs, or error messages.
- Works on macOS, Linux and Windows CI.

# Security policy

How I Met Your Change runs a local server, runs git on your repositories and
drives your own Claude Code. We take reports about any of these seriously.

## Reporting a vulnerability

Please **do not open a public issue** for a security problem.

Report it privately with GitHub's
[private vulnerability reporting](https://github.com/skynyrd/how-I-met-your-change/security/advisories/new)
(the **Security** tab → **Report a vulnerability**). Include:

- what an attacker can do, and what they need first (for example a crafted
  pull request, a web page you visit while `himyc` runs, or a repository you
  analyse);
- the steps or a small proof of concept;
- the version (commit) you tested.

You should get a first answer within a week. We will tell you when a fix is
released and credit you unless you ask us not to.

## Scope

Examples of what we want to hear about:

- a web page that can reach the local API, read a story or the launch token;
- a repository, pull request or diff that makes git or `claude` run
  something, write outside its folder, or leave the read-only tools;
- model output that ends up as live HTML or script in the reader or in an
  exported page;
- credentials (GitHub tokens) that reach a log, an error, a story or `claude`.

How the app is protected today is described in
[docs/security-and-privacy.md](docs/security-and-privacy.md).

## Supported versions

Only the latest commit on `main` is supported.

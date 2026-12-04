# How I Met Your Change. Run `make` to see every target.
#
# Each target is a thin wrapper around a pnpm script in package.json. Without
# make (on Windows, for example), run the pnpm command that the target shows.

.DEFAULT_GOAL := help

# The reader takes a free port. To use a fixed one: make open PORT=4321
PORT ?=
PORT_FLAG := $(if $(PORT),--port $(PORT))

# pnpm writes this file on every install, so it is a good marker of "installed".
INSTALLED := node_modules/.modules.yaml

.PHONY: help setup open doctor update build dev check test lint format typecheck e2e e2e-setup fixtures clean _tools

help: ## Show this help
	@awk 'BEGIN { FS = ":.*?## " } \
		/^##@/ { printf "\n\033[1m%s\033[0m\n", substr($$0, 5) } \
		/^[a-zA-Z0-9_-]+:.*?## / { printf "  \033[36m%-10s\033[0m %s\n", $$1, $$2 }' $(MAKEFILE_LIST)
	@echo

##@ Use it

setup: $(INSTALLED) ## Install everything, build the reader and check your setup
	pnpm build:web
	@echo
	@pnpm --silent himyc doctor \
		&& printf '\nReady. Run: make open\n' \
		|| printf '\nInstalled. Fix what is marked with ✗ above, check again with `make doctor`, then run: make open\n'

open: $(INSTALLED) ## Open the reader in your browser (Ctrl-C stops it)
	pnpm --silent himyc open $(PORT_FLAG)

doctor: $(INSTALLED) ## Check node, git, Claude Code and GitHub access (uses no quota)
	pnpm --silent himyc doctor

update: _tools ## Get the latest version, then install and build it again
	git pull --ff-only
	pnpm install --frozen-lockfile
	pnpm build:web

# ------------------------------------------------------------------ develop

##@ Work on it

build: $(INSTALLED) ## Build the reader (apps/web/dist)
	pnpm build:web

# The engine serves the API on 5174 and Vite serves the UI with hot reload on
# 5173. Open the address that himyc prints: it carries the launch token.
dev: $(INSTALLED) ## Run the reader with hot reload against a live engine (Ctrl-C stops both)
	@trap 'kill 0' INT TERM; \
	pnpm --silent himyc open --dev --port 5174 & \
	pnpm dev:web & \
	wait

check: $(INSTALLED) ## Typecheck, lint, dependency rules and unit tests (what CI runs)
	pnpm check

test: $(INSTALLED) ## Run the unit and integration tests
	pnpm test

lint: $(INSTALLED) ## Lint and check the formatting (Biome)
	pnpm lint

format: $(INSTALLED) ## Format every file (Biome)
	pnpm format

typecheck: $(INSTALLED) ## Typecheck the engine and the reader
	pnpm typecheck

e2e: build ## Run the browser tests (Playwright and axe); needs `make e2e-setup` once
	pnpm e2e

e2e-setup: $(INSTALLED) ## Install Chromium for the browser tests
	pnpm --filter @himyc/web exec playwright install chromium

fixtures: $(INSTALLED) ## Rebuild packages/fixtures/data after you edit a reference story
	pnpm fixtures:build

clean: ## Remove the built reader and the test reports
	rm -rf apps/web/dist apps/web/playwright-report apps/web/test-results coverage

# -------------------------------------------------------------------- internal

$(INSTALLED): package.json pnpm-lock.yaml pnpm-workspace.yaml | _tools
	pnpm install --frozen-lockfile
	@touch $@

_tools:
	@command -v git >/dev/null 2>&1 || { echo "git is needed: https://git-scm.com"; exit 1; }
	@command -v node >/dev/null 2>&1 || { echo "Node.js 22 or newer is needed: https://nodejs.org"; exit 1; }
	@node -e 'process.exit(+process.versions.node.split(".")[0] >= 22 ? 0 : 1)' \
		|| { echo "Node.js 22 or newer is needed (you have $$(node -v)): https://nodejs.org"; exit 1; }
	@command -v pnpm >/dev/null 2>&1 \
		|| { echo "pnpm 10 is needed: npm install -g pnpm@10  (or see https://pnpm.io/installation)"; exit 1; }

# markread Development Guidelines

Auto-generated from all feature plans. Last updated: 2025-12-29

## Active Technologies
- TypeScript 5.7 with Node.js (Electron 33.4.11) + React 18.3.1, Zustand 4.5.0, markdown-it 14.1.0, Zod 3.22.0, react-router-dom 6.20.0 (001-git-repo-integration)
- File system cache (AppData folder), OS credential manager (Windows Credential Manager/macOS Keychain/Linux Secret Service) (001-git-repo-integration)
- TypeScript 5.7 / Node.js with Electron 33.4.11 + React 18.3.1, Zustand 4.5.0, electron-store 11.0.2, react-router-dom 6.20.0 (001-home-recents-favorites)
- electron-store (persistent local storage in AppData folder) (001-home-recents-favorites)
- TypeScript 5.7 / Node.js 20+ with Electron 33.4.11+ + electron-builder (NSIS packaging), electron-updater (auto-updates), GitHub Actions (CI/CD), Windows SDK signtool (code signing) (002-packaging-modernization)
- File system (logs in %LOCALAPPDATA%\MarkRead\Logs, portable settings in local folder), GitHub Releases (distribution) (002-packaging-modernization)

- JavaScript/TypeScript with Node.js + Electron 39.2.7 (main framework), React 18.3.0 (UI framework), Zustand 4.5.0 (state management), markdown-it 14.1.0 (markdown parsing), Highlight.js 11.11.1 (syntax highlighting), Mermaid.js 11.12.2 (diagram rendering), chokidar 5.0.0 (file watching) (006-electron-redesign)
- axios (HTTP client), better-sqlite3 (cache storage), p-retry (exponential backoff), Electron safeStorage API (credential encryption) (001-git-repo-integration)

## Project Structure

```text
src/
tests/
```

## Commands

npm test; npm run lint

## Code Style

JavaScript/TypeScript with Node.js + Electron + React: Follow standard conventions with React functional components and hooks

## Recent Changes
- 002-packaging-modernization: Added TypeScript 5.7 / Node.js 20+ with Electron 33.4.11+ + electron-builder (NSIS packaging), electron-updater (auto-updates), GitHub Actions (CI/CD), Windows SDK signtool (code signing)
- 001-search-find: Added TypeScript 5.7 with Node.js (Electron 33.4.11)
- 001-home-recents-favorites: Added TypeScript 5.7 / Node.js with Electron 33.4.11 + React 18.3.1, Zustand 4.5.0, electron-store 11.0.2, react-router-dom 6.20.0
- 001-git-repo-integration: Added TypeScript 5.7 with Node.js (Electron 33.4.11) + React 18.3.1, Zustand 4.5.0, markdown-it 14.1.0, Zod 3.22.0, react-router-dom 6.20.0


<!-- MANUAL ADDITIONS START -->

## Testing

Run from the repository root. `.github/workflows/app-ci.yml` runs the same
commands with the same text; change both together.

- `npm ci`: installs the dependencies from the lockfile.
- `npm run type-check`: the TypeScript check.
- `npm run lint`: ESLint.
- `npm test`: the Vitest unit tests in `tests/unit/`.
- `npm run build`: the production build.

The Playwright end-to-end tests (`npm run test:e2e`) are not part of the
standard checks and do not run in CI.

## Conventions

- Branch names: `<type>/<short-description>`, for example
  `feat/outline-panel` or `fix/reveal-crash`. Reference the issue number in
  the pull request.
- Commit messages and pull request titles: a conventional prefix (`feat`,
  `fix`, `docs`, `test`, `refactor`, `chore`) with an optional scope, then a
  short summary and the issue number: `feat(nav): new pages open at the top (#29)`.
- This repository leaves out Gimli's `claude.yml` workflow, so mentioning Claude
  in a GitHub comment starts nothing: the run would read text by strangers with
  write access. After a run of `/gimli:setup`, remove the file again.

<!-- MANUAL ADDITIONS END -->

<!-- gimli:begin -->
## How work happens here

This repository follows the Gimli development lifecycle. Gimli is a Claude
Code plugin, `gimli@gimli`: its stage skills are `/gimli:<stage>`, its agents
`gimli:<kind>`, and its process documents and scripts ship in the plugin. A
path written `${CLAUDE_PLUGIN_ROOT}/...` below is in the installed plugin,
where the skills read and run it. Claude Code fills that variable in only in
a skill's text: outside a skill, run the stage's `/gimli:<stage>` skill, or
use the plugin's folder that `claude plugin list` shows. How to install the plugin, set a repository
up with `/gimli:setup` and update to a new release is in
[Gimli's installing guide](https://github.com/schalkje/Gimli/blob/main/docs/installing.md).

- Every change starts as a GitHub issue created from the work item template.
  Do not start implementation from an informal request; create or refine an
  issue first.
- Follow the stages in `${CLAUDE_PLUGIN_ROOT}/docs/lifecycle.md` in order:
  Refine, Plan, Build, Test, Evidence, Assess, Review, Merge. Each stage has
  entry and exit criteria. Do not skip a stage or declare one complete
  without meeting its exit criteria. A stage with a skill is run as
  `/gimli:<stage> <issue>`, which hands on to the next stage's skill; the
  table at the end of the lifecycle says which stages have one.
- Assess risk using `${CLAUDE_PLUGIN_ROOT}/docs/risk-assessment.md`. Every
  change gets an AI review; the risk tier decides what human review it needs
  on top of that.
- Mark a pull request ready for review only when the Evidence stage is
  complete: marking it ready starts the AI review on GitHub
  (`.github/workflows/claude-code-review.yml`). It reviews a pull request
  once; if that review skipped, did not finish, or predates later commits,
  run `/code-review <pr>` on the final diff.
  `@claude` in a comment asks Claude for an explanation or a fix. Both
  workflows need the Claude GitHub App and the `CLAUDE_CODE_OAUTH_TOKEN`
  secret.
- Use the `gh` CLI for all GitHub interaction: reading and updating issues,
  commenting, creating pull requests, applying labels.
- Move issues between stages with
  `sh "${CLAUDE_PLUGIN_ROOT}/scripts/stage.sh" <issue> <stage> [note]`, and
  set the risk tier with
  `sh "${CLAUDE_PLUGIN_ROOT}/scripts/risk.sh" <issue> <tier> [note]`, never
  by editing `stage:*` or `risk:*` labels directly. See
  `${CLAUDE_PLUGIN_ROOT}/scripts/README.md`.
- Changes reach `main` only through a squash-merged pull request. Where
  `/gimli:setup --ruleset` has applied the `protect-main` ruleset
  (`${CLAUDE_PLUGIN_ROOT}/scripts/protect-main.sh`), GitHub enforces it with
  no bypass for anyone; see
  `${CLAUDE_PLUGIN_ROOT}/docs/repository-settings.md`. Everything else in
  Review, including human approval, is a process rule GitHub does not check.
- Merge a `risk:high` or higher pull request, or one that adds
  an ADR, only on the owner's explicit instruction in that session, and record
  it in a pull request comment first:
  `Human approval: <owner> instructed the merge on <date>.` `/gimli:merge`
  follows this rule: it merges `risk:low` and `risk:medium` pull requests that
  meet the Review exit criteria with no human step, except one that adds an
  ADR, which stays with the owner. It waits while a person's objection is
  open, and for `risk:medium` records a `Standing approval:` comment first, as
  Review in `${CLAUDE_PLUGIN_ROOT}/docs/lifecycle.md` says.
- Do not change, disable or delete the ruleset or the repository's merge
  settings unless the owner asks in that session. The admin credentials Claude
  runs with could; that is why this rule exists.
- Record decisions and evidence in GitHub, not only in the conversation. Plans
  go on the issue as a `## Plan` comment, which for a large change links to its
  change folder in `docs/changes/`; test evidence goes in the pull request body.
<!-- gimli:end -->

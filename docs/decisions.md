# Decisions (ADR-lite)

Newest on top. Format: Context | Decision | Alternatives | Consequences.

## 2026-12-05 — Signed release checksums (task 17)
Decision: `SHA256SUMS` is signed with the existing Sparkle Ed25519 key (`sign_update -p` in the macOS `publish` job) →
`SHA256SUMS.sig`; `rowbase update` verifies it with a ~90-line stdlib Ed25519 (`rowbase/ed25519.py`, RFC 8032 vector +
a real `sign_update` vector in tests) and refuses unsigned releases. `install.sh` ships as a release asset with
`ROWBASE_TAG` pinned; it checks the checksum always and the signature when openssl ≥ 3 exists.
Why: one key and one secret to guard; no new dependency (PyPI `cryptography`/minisign rejected: stdlib-first, extra tool).
Rejected: signing in Python on Linux (Sparkle's exported key format would have to be re-implemented); optional signature
check (stripping the `.sig` would bypass it).

## 2026-12-05 — MySQL sql_mode: strip NO_BACKSLASH_ESCAPES, honour ANSI_QUOTES
Context: guard scanner and `lit()` assumed backslash escapes; with `NO_BACKSLASH_ESCAPES` a forbidden call could hide after `'a\'` and edited values with `\` were stored doubled. Under `ANSI_QUOTES` (and always for backticks) `\` does not escape inside identifiers — a real guard bypass (`` `a\`, SLEEP(5) AS `b` ``).
Decision: sessions drop `NO_BACKSLASH_ESCAPES` (read once per session, again after a `SET` on RW); `ANSI_QUOTES` is kept and the guard re-runs with `ansi=True` once the session reports it. Vectors: `ansi_quotes` section in `guard_vectors.json`.
Alternatives: refuse such sessions (unusable for servers with that default); scan under every mode and refuse on any (false refusals for `'O\'Brien;'`); mode-aware `lit()` (needs the session before SQL is built).
Consequences: user SQL on such servers is interpreted with backslash escapes inside Rowbase; one extra `SELECT @@sql_mode` per new MySQL session.

## 2026-12-04 — Streaming results (Python): driver cursors + spooled export
Context: task 12, 1 M-row export peaked at 735 MB (PG) / 565 MB (MySQL). | Decision: `engine.execute` fetches in `BATCH` rows and formats
as it goes; SELECT (no `INTO`) streams via MySQL `SSCursor` / PG `DECLARE rb_stream CURSOR` (both via Parse, single-statement rule kept);
a truncated RO MySQL stream drops the connection instead of draining. Export renders through `export.Writer` into an 8 MB
`SpooledTemporaryFile`, then sends with `Content-Length`. | Alternatives: chunked/close-delimited response (rejected — the truncation
header must precede the body and the UI buffers to a Blob anyway); `SELECT * FROM (<stmt>) LIMIT` wrap (rejected — breaks ORDER BY/
locking clauses, still buffers up to the cap). | Consequences: peak RSS 50 / 46 MB; PG export ~17% slower (FETCH round trips).
Swift follows the same rule (`SQLGuard.streamable`): PG `DECLARE`/`FETCH`; MySQLNIO's text protocol cannot stop a result, so `onRow`
keeps cap+1 rows and an RO session closes the connection past the cap (RW drains, then commits).

## 2026-11-21 — Agent knowledge files moved into CLAUDE.md (supersedes 2026-10-03 entry)
Context: user installed shared Working Rules (CLAUDE.md) + `worker` subagent. | Decision: CLAUDE.md = Working Rules + project facts;
AGENTS.md only `@CLAUDE.md` for Amp; `docs/progress.md` holds current state. | Alternatives: keep AGENTS.md canonical (rejected — rules require
CLAUDE.md). | Consequences: `learn` skill rewritten to target CLAUDE.md + progress.md.

## 2026-10-05 — Auto-update: Sparkle 2 for the app, `rowbase update` for one-file binaries (design, docs/UPDATES.md)
Context: user wants the Claude/PhpStorm flow — Check for Updates → Install → relaunch. Decision: native app uses Sparkle 2
(MIT) with an EdDSA-signed appcast published as a GitHub release asset (`releases/latest/download/appcast.xml`), update
payload = zipped app; one-file binaries self-replace via `rowbase update` (SHA-256 from `SHA256SUMS`, signed since task 17); pip installs only get
the upgrade command. GitHub Releases is the single source of truth, no own server, opt-out `ROWBASE_NO_UPDATE_CHECK`.
Alternatives: home-grown updater (re-implements atomic replace, admin auth, relaunch — rejected), Homebrew cask only (not
one-click), Mac App Store (sandbox breaks ssh/Keychain sharing). Consequences: EdDSA private key = critical secret (GitHub
secret + offline backup); ad-hoc builds re-prompt Keychain access after each update until Developer ID signing.
Owner: ship before Developer ID; ask before installing until then (auto-install default on after); no beta channel.

## 2026-10-04 — Native project = pure SwiftPM, app bundle by script
Context: no XcodeGen/Tuist installed; agents must build/test from CLI. Decision: `native/Package.swift` with RowbaseCore library +
Rowbase executable; `scripts/bundle.sh` assembles an ad-hoc signed `Rowbase.app`; Xcode opens Package.swift directly.
Alternatives: .xcodeproj (binary-ish, merge-hostile), XcodeGen (extra tool). Consequences: AppDelegate must set activation policy;
signing/notarization handled in the script later (Phase 4).

## 2026-10-04 — Shared guard conformance vectors
Decision: `tests/guard_vectors.json` is the single source of guard test cases for Python and Swift. Consequences: guards cannot drift silently.

## 2026-10-03 — Name "Rowbase", drop work-specific code
Context: prototype was tied to the work project (AWIS, 1C metadata, Config.php). User: not needed here.
Decision: product/CLI/package name **Rowbase**; 1C ref resolution replaced by generic FK navigation (catalog `fk`, `referencedBy`).
Alternatives: keep a plugin for 1C (rejected — out of scope). Consequences: no company specifics in repo.

## 2026-10-03 — Read-only safety = 4 layers, driver first
Decision: (1) driver executes one statement per call (pymysql default, psycopg prepare=True, sqlite3), (2) dialect-aware guard,
(3) READ ONLY tx / sqlite mode=ro + rollback, (4) statement timeouts. RW connections skip (2) and commit.
Consequences: guard bugs alone cannot cause writes; tests verify (1) with the guard bypassed.

## 2026-10-03 — Connection store & secrets
Decision: `~/.config/rowbase/connections.json` (no secrets) + Keychain (`keyring`, service `rowbase`, account = id), 0600 file fallback,
env override. Same location and Keychain items for the native app (non-sandboxed). Alternatives: per-track stores (rejected — agents and app must share).

## 2026-10-03 — Native macOS stack
Context: Track B must feel perfectly native and fast on Apple Silicon.
Decision: Swift 6 + SwiftUI shell, AppKit `NSTableView` grid and `NSTextView` (TextKit 2) editor; SwiftNIO drivers (MySQLNIO, PostgresNIO), system sqlite3; Keychain for secrets; macOS 14+.
Alternatives: pure SwiftUI `Table` (too slow for large result sets), Electron/Tauri (not native), Catalyst.
Consequences: some AppKit bridging code; best perf and native feel.

## 2026-10-03 — Agent knowledge files
Context: user wants a self-updating agent.
Decision: canonical `AGENTS.md` (Claude imports via `CLAUDE.md` → `@AGENTS.md`; Amp reads AGENTS.md natively), `SPEC.md`, skills in `.claude/skills/`, `learn` skill as the update loop.
Alternatives: CLAUDE.md only (not shared with Amp).
Consequences: one source of truth for all agents.

## 2026-10-03 — Shared contracts between tracks
Decision: same `connections.json` schema (no secrets), history JSONL, guard rules in Python and Swift tracks.
Consequences: agents (CLI) and the native app see the same connections.

## 2026-12-19 — Non-commercial project, no paid tiers
Decision: Rowbase stays non-commercial Apache-2.0: no Pro/Team tiers, licence keys or upsells; all features free.
Why: eligibility for OSS programs (JetBrains, 1Password, AI-assistant programs) requires non-commercial use; trust model.
Rejected: open-core Pro/Team tiers (old ANALYSIS.md §3; kept privately in the git-ignored `MONETIZATION.local.md`).
Funding: donations (GitHub Sponsors / Open Collective) and free OSS signing/tool programs only.

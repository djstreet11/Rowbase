# Changelog

All notable changes to Rowbase. Versions apply to the native macOS app, the one-file binaries and the PyPI package
`rowbase-db` alike. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]
### Added
- Claude plugin (`packaging/claude-plugin`): the MCP server plus a skill for querying your saved connections.
  Install: `claude plugin marketplace add djstreet11/Rowbase`, then `claude plugin install rowbase@rowbase`.
- Website: <https://rowbasedb.com/> with downloads, setup guides and comparisons; linked from PyPI, the MCP Registry and the `.deb`.

## [0.4.1] - 2026-12-18
0.4.0 was tagged but never published: its release build failed on a retired macOS runner. 0.4.1 ships the same changes.

### Security
- MySQL executable comments (`/*! … */`, `/*M! … */`) are scanned by the read-only guard instead of being skipped.
- MCP `query`, `sample`, `count` and `explain` stay read-only when writes are allowed; writes go only through `apply_changes`.
- The local web API requires a per-user token (opened URL → HttpOnly cookie), so other local users and web pages cannot call it.
- A stored password is reused only for the saved target, never sent to a changed host, port, user, socket or SSH tunnel.
- MySQL sessions strip `NO_BACKSLASH_ESCAPES` and honour `ANSI_QUOTES`, so the guard reads literals like the server;
  backslashes no longer escape inside quoted identifiers; more PostgreSQL side-effect functions (`pg_stat_reset*`,
  `pg_notify`, WAL, xid, replication slots) are refused on read-only connections.
- One-file self-update and `install.sh` verify an EdDSA-signed `SHA256SUMS`; `install.sh` is pinned to its release.
- `secrets.json` and `history.jsonl` are written atomically with mode 0600; the native app trims history the same way.
### Added
- MySQL TLS in the Python track (`ssl-mode` / `sslmode`, `ssl-ca`), one TLS contract for both tracks.
- TLS mode picker (Default … Verify full, CA file) in the web and native connection forms.
- MCP statements are recorded in the shared history with source `mcp:<tool>`.
- Web UI: windowed result grid (thousands of rows stay fast); header sort on table tabs sorts on the server (`ORDER BY`).
### Changed
- Large results stream instead of being buffered: exports of millions of rows run in constant memory, and the native
  app stops reading at the row cap.
- Release builds run only after the full test suite passes.
- MCP caches `tables` / `describe` / the schema resource for 60 s; `rowbase://schema/<connection>` is capped at
  2 000 columns with a `truncated` marker; an unresolved UUID in `find_ref` is not rescanned for 10 minutes.
### Fixed
- Web UI: sorting after staging edits or deletes no longer applies them to other rows.
- Following a foreign key or implicit reference into a `BINARY(16)` key or a leading-zero text key (`00123`) finds the row.
- Saving a row whose values contain ` WHERE ` on MySQL.
- No auto `LIMIT` after `FETCH FIRST`, `LIMIT ALL` or a locking clause.
- Concurrent first queries through an SSH tunnel start exactly one `ssh` process.
- Native app: a dropped pooled session reconnects transparently; a statement already sent is never retried.
- Socket timeouts follow the statement timeout on reused sessions.

## [0.3.0] - 2026-10-08
### Added
- Column filters in both apps: filter any column from its header with a value list and counts or any operator
  (contains, starts with, between, LIKE, regex, NULL, …).
- Visual query builder in both apps: tables with FK-suggested joins, aggregates with implicit GROUP BY, conditions,
  sorting, live SQL, "Edit as SQL".
- Linux: `.deb` packages with an apps-menu entry, a no-root installer, and single-instance start.

## [0.2.5] - 2026-10-05
### Added
- Auto-update: Sparkle 2 in the Mac app (*Check for Updates…*), `rowbase update` for one-file binaries, an update
  check in `rowbase doctor` and the web UI.

## [0.2.4] - 2026-10-05
### Added
- Implicit UUID references (schemas without foreign keys, e.g. 1C-style) in both apps and the MCP tool `find_ref`.
### Changed
- Native grid: fast vertical scrolling on wide tables.

## [0.2.3] - 2026-10-05
### Fixed
- Native app: crashes on header cell copy and on selectable text on macOS 15.0.1.

## [0.2.2] - 2026-10-05
### Changed
- MCP tool descriptions rewritten for assistants; Dockerfile for the MCP server; MCP Registry publishing after each release.

## [0.2.1] - 2026-10-05
### Added
- Published on PyPI as `rowbase-db` and in the official MCP Registry as `io.github.djstreet11/rowbase`.

## [0.2.0] - 2026-10-04
First public release: native macOS app and Python track (CLI, web UI, MCP server) for MySQL/MariaDB, PostgreSQL and
SQLite; read-only by default; OS keychain for passwords; FK navigation, row inspector, SQL console with autocomplete,
EXPLAIN and cancel; row editing with SQL preview; export to CSV/TSV/JSON/Markdown/SQL; SSH tunnels; database switcher;
one-file binaries for macOS, Linux and Windows; Apache-2.0.

[Unreleased]: https://github.com/djstreet11/Rowbase/compare/v0.4.1...HEAD
[0.4.1]: https://github.com/djstreet11/Rowbase/compare/v0.3.0...v0.4.1
[0.3.0]: https://github.com/djstreet11/Rowbase/compare/v0.2.5...v0.3.0
[0.2.5]: https://github.com/djstreet11/Rowbase/compare/v0.2.4...v0.2.5
[0.2.4]: https://github.com/djstreet11/Rowbase/compare/v0.2.3...v0.2.4
[0.2.3]: https://github.com/djstreet11/Rowbase/compare/v0.2.2...v0.2.3
[0.2.2]: https://github.com/djstreet11/Rowbase/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/djstreet11/Rowbase/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/djstreet11/Rowbase/releases/tag/v0.2.0

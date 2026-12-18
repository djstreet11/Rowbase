# Rowbase — Product & Technical Spec

> Living document. Updated by the agent via the `learn` skill whenever new facts/decisions appear.
> Last update: 2026-10-07 (column filters + visual query builder in both tracks, Linux .deb).

## 1. Origin & idea

Started at work as a tool for an AI agent (Claude Code / Amp) to read a company MySQL database safely: a CLI + skill,
then a local web UI (JetBrains DB console was inconvenient), then a polished UX because existing tools (Adminer, TablePlus,
DbGate, …) are paywalled, confusing or dated. The work version was tied to that company's stack; **Rowbase** is the clean,
universal re-implementation — nothing company-specific is carried over.

**Name:** Rowbase (CLI `rowbase`, Python package `rowbase`, future app "Rowbase.app").

**Goal:** a fast, beautiful, safe-by-default DB client that stores connections (TablePlus-like), with:
- **Track A — Python**: CLI for agents + local web UI. Cross-platform by nature.
- **Track B — Native macOS app** for Apple Silicon, native language & UI, full feature set.
- **Future (far):** Linux (Ubuntu) and Windows.

## 2. Current state — Track A (Python)

```
rowbase/
  guard.py    dialect-aware read-only guard (length-preserving scanner: comments, quotes, E'' and $$ strings)
  drivers.py  MySQL (PyMySQL), Postgres (pg8000 via prepare(): one statement), SQLite (stdlib): connect, begin, run, catalog SQL
  mcp.py      MCP server (stdio) + toon.py (token-efficient output); edit.py (row editing); export.py; tunnel.py (SSH)
  store.py    connections.json + secrets (keyring / 0600 file / env), URL parsing
  engine.py   execute (guard, auto LIMIT, pool, RO/RW tx), formatting, catalog (tables, table_info with FKs)
  cli.py      `rowbase add|rm|conns|ping|tables|desc|q|ui|doctor|mcp|update`
  server.py   stdlib HTTP server (127.0.0.1) + JSON API + history
  static/     vanilla JS/CSS UI (index.html, app.js, app.css)
tests/        unittest: guard, engine+catalog on real SQLite/PG/MySQL, store, HTTP API
pyproject.toml  deps (all pure Python): PyMySQL, pg8000, keyring · packaging/ one-file Nuitka builds
```

### 2.1 Safety model (read-only connections — the default)
1. **Driver**: exactly one statement per call — PyMySQL without MULTI_STATEMENTS, pg8000 `prepare()` (protocol Parse),
   sqlite3 `execute`. Verified by tests even with the guard bypassed.
2. **Guard**: one statement; first keyword allow-list per dialect; forbidden patterns (locks, sleep, file I/O, `set_config`,
   PG `INTO` and side-effect functions callable in a READ ONLY tx (`pg_stat_reset*`, `pg_notify`, WAL/xid/slot functions),
   sqlite `load_extension`, …). MySQL sessions: `NO_BACKSLASH_ESCAPES` is stripped from `sql_mode` on connect (and after a
   `SET` on write connections) so the scanner and literals match the server; `ANSI_QUOTES` is kept and the guard re-scans
   with `"…"` as an identifier. Backslashes never escape inside quoted identifiers.
3. **Transaction**: MySQL `START TRANSACTION READ ONLY`, PG `BEGIN READ ONLY` (+`SET LOCAL statement_timeout`),
   SQLite file opened `mode=ro`. Always rolled back.
4. **Timeouts**: MySQL `max_execution_time`, MariaDB `max_statement_time`, PG `statement_timeout`, SQLite progress-handler deadline.
5. Write-enabled connections (`readOnly: false`) skip the guard and commit; still one statement per call.

### 2.2 Execution
- Auto `LIMIT n+1` for SELECT (and WITH on RO) without a trailing LIMIT → `truncated`. Otherwise fetch cap 50 000 rows.
- Pool: ≤4 idle sessions per connection, keyed by connection config (edits invalidate), retry once on dropped session.
- Values: bytes(16) → UUID (or hex), other bytes → utf-8 or `0x…`, Decimal/dates/UUID/inet → str, json → JSON text.

### 2.3 Connection store (shared contract, see §5)
- `~/.config/rowbase/connections.json` (override dir: `ROWBASE_HOME`), no secrets.
- Passwords: OS keychain via `keyring` (service `rowbase`, account = connection id) → fallback `secrets.json` 0600
  (`ROWBASE_SECRETS=file` forces it) → `ROWBASE_PASSWORD_<NAME>` env overrides.
- URLs: `mysql|mariadb://`, `postgres|postgresql|pg://` (`?sslmode=`, `?socket=`), `sqlite:///abs/path`.

### 2.4 HTTP API (header `X-Rowbase: 1`, Host must be localhost, UI token: `?t=` → HttpOnly cookie, or `X-Rowbase-Token`)
GET `/api/conns`, `/api/tables?conn`, `/api/table?conn&name` → `{name, quoted, driver, columns[{…, fk}], indexes, referencedBy}`,
`/api/history?limit&conn`, `/api/version[?force=1]` → `{current, latest, available, kind, how, notes_url, canSelfUpdate}`.
POST `/api/build` (`{conn, table, filters}` → `{where}` · `{conn, query}` → `{sql}`), `/api/values` (`{conn, table, column,
where, search, limit}` → `{values[[v, count]], truncated}`), `/api/query`, `/api/conns/save`, `/api/conns/delete`, `/api/conns/test`, `/api/refresh`, `/api/update` (one-file
binary: swap + re-exec on the same port).
History: `~/.config/rowbase/history.jsonl` (0600, last 2000 entries; `store.history_add`). Sources: `''`/`count`/`export:<fmt>`/`edit`
(web), `mcp:<tool>` (MCP `query`/`sample`/`count`/`explain`/applied `apply_changes`).

### 2.5 Web UI features
Connection manager (modal: URL paste, test, RO toggle, env/color/group), connection switcher with RO/RW badge and prod
accent, table sidebar with filter (`/`), tabs persisted in localStorage, Data/Structure views, WHERE/ORDER BY with
autocomplete, paging, COUNT, grid/transpose, column picker, row inspector with "Referenced by", **FK navigation** and
implicit UUID references (1C-style schemas, §5) with
breadcrumbs, SQL console (highlighting, ⌘/Ctrl+Enter statement under caret, dialect EXPLAIN buttons, schema-aware
autocomplete), confirmation for writes on RW connections, history drawer, copy JSON/TSV. English UI, no deps.
**Column filters** (funnel in headers: value list with counts or any operator; chips with all/any; right-click a cell;
console results wrapped as `SELECT * FROM (<sql>) AS rb_f WHERE …`) and the **visual query builder** tab (tables + FK-suggested
joins, columns/aggregates with implicit GROUP BY, conditions, sort, limit, live SQL, "Edit as SQL").

### 2.6 Known gaps
- Web UI and MCP have no query cancel; PostgreSQL defaults to
  `disable`, not libpq's `prefer`. SSH is key/agent only. Python streams SELECTs (MySQL SSCursor, PG
  `DECLARE` cursor, 2000-row batches); Swift stops at the cap (PG `DECLARE`, MySQLNIO `onRow` keeping cap+1 rows).
- Web: console results sort client-side (current page only); table tabs sort on the server. Grid is windowed above 200 rows.
- No i18n yet (English only). Layout not adapted to very narrow windows (<700px): fixed 270px sidebar.

## 3. Product vision

**Positioning:** fast, beautiful, free(-core) DB client. TablePlus-level polish, agent-friendly, safe by default.

### 3.1 Principles
1. **Safe by default** — read-only unless switched per connection; env color tags (prod = red); writes reviewed before commit.
2. **Fast** — instant open, virtualized grids, pooled sessions, cancelable queries.
3. **Keyboard-first** — shortcuts everywhere; command palette (⌘K).
4. **Agent-friendly** — CLI with stable JSON output, same guard and connection store; MCP server (done).
5. **Native look** — OS conventions, light/dark.

### 3.2 Target feature set
- **Connections**: CRUD, groups, color/env, RO flag, SSH tunnel (key/password/agent), TLS, socket, import (TablePlus/DBeaver/URL), export w/o secrets, test.
- **Drivers**: MySQL/MariaDB, PostgreSQL, SQLite (done in Track A); later ClickHouse, MS SQL, Redis.
- **Browser**: schemas → tables/views/routines; favorites; recents.
- **Grid**: virtualized, server-side sort, filter builder + raw WHERE, column picker, transpose, row inspector, FK navigation, copy as JSON/TSV/CSV/SQL INSERT/Markdown, export to file.
- **Editing** (RW only): inline edit, add/delete rows, pending-changes panel with SQL preview, commit/discard.
- **Structure**: columns, indexes, FKs, DDL; later structure editing.
- **SQL editor**: highlighting, autocomplete, statement/selection run, multiple results, EXPLAIN visualizer, formatter, saved queries, cancel.
- **History**, **session restore**.
- **Later**: ER diagram, data compare, dump/restore, AI assistant (NL→SQL), MCP server.

## 4. Architecture

### 4.1 Track A — Python
See §2. Principles: stdlib-first, zero frontend deps, minimal Python deps. New drivers = one class in `drivers.py`
(connect/begin/run/alive/ident/lit + catalog SQL) + guard rules in `guard.py` + tests in `tests/test_engine.py`.

### 4.2 Track B — Native macOS (Apple Silicon) — MVP done
- **Stack**: Swift 6 (strict concurrency), SwiftPM package `native/` (macOS 14+), SwiftUI shell + AppKit `NSTableView` grid
  (virtualized) and `NSTextView` SQL editor. Drivers: PostgresNIO (extended protocol), MySQLNIO (text protocol, no
  MULTI_STATEMENTS), system sqlite3. `scripts/bundle.sh` → ad-hoc signed `dist/Rowbase.app`.
- **Layout**:
  ```
  native/
    Package.swift
    Sources/RowbaseCore   Models (Connection, Dialect, QueryResult, TableInfo), Store (+Keychain, URL parsing), Guard (port),
                          Driver (DBSession protocol + Catalog SQL), SQLite/Postgres/MySQL sessions, Engine actor (+History)
    Sources/Rowbase       App, AppState, WorkTab, Sidebar, TabBar, TableTab, Structure, QueryTab, ResultGrid, SQLEditor,
                          RowInspector, ConnectionsSheet, HistorySheet, FilterViews (filter popover + chips),
                          BuilderModel / BuilderTabView (visual query builder)
    Tests/RowbaseCoreTests  guard conformance (shared JSON), store/URL, engine on real SQLite/PG/MariaDB
  ```
- **Features (MVP)**: shared connection store + Keychain, connection manager sheet (URL paste, test, RO toggle, env/color/group),
  table browser with filter, tabs, data/structure views, WHERE/ORDER BY, paging, count, FK navigation + breadcrumbs, row inspector
  with referenced-by, SQL console (highlighting, ⌘↩ statement under caret, EXPLAIN, PG Seq Scan highlight), RW confirmation
  (incl. data-modifying WITH / EXPLAIN ANALYZE), prod accent bar, history (same JSONL as Python), copy TSV/JSON.
  Since 2026-10-04: flat NSSplitView layout (closable sidebar ⌥⌘S / inspector ⌘I / Esc), schema-aware autocomplete popup,
  query cancel (Stop / ⌘.), SSH tunnels, psql-like date/time formatting.
  Database switcher in the sidebar (lists server databases; required for MySQL connections without a database;
  choice remembered per connection as UI state, not written to connections.json).
- **Debug**: `ROWBASE_SNAPSHOT=…png` renders the window to PNG and exits (see `native-app` skill).
- **Parity with web UI**: reached 2026-10-04 (transpose, column picker, WHERE/ORDER BY autocomplete, EXPLAIN ANALYZE, tab restore,
  tables/views filter, history errors filter, MySQL EXPLAIN highlight). Editing + export in both tracks.
  Since 2026-10-07: column filters (header funnel button → popover with every operator and a searchable value list with counts
  from `QueryBuilder.valuesSQL`, other filters applied; fallback = loaded rows; chips with all/any; right-click cell → = ≠ contains
  > < is NULL; effective WHERE = `(raw WHERE) AND (filters)` for data, COUNT, export, "Open in SQL Editor"; persisted with the tab)
  and a "Query Builder" tab (from + FK-suggested joins with plain-language types, columns with count/sum/avg/min/max and implicit
  GROUP BY, conditions with the same operators/value picker, sort incl. aggregates, limit, live highlighted SQL, Run → normal grid,
  Edit as SQL; opened from the toolbar, ⌥⌘T, or a table tab's "…" menu carrying its column filters).
- **Gaps (both)**: no structure (DDL) editing, empty result sets show no column names (MySQL/PG), Postgres values decoded from binary
  (unknown types → text/hex fallback), SSH password auth (key/agent only), web UI has no query cancel, not notarized.
- **Distribution**: `native/scripts/release.sh` → DMG (app + Applications link + volume icon), generated app icon, version in
  `native/VERSION`; Developer ID signing + notarization opt-in via env (docs/RELEASING.md). Sparkle later. No App Store (sandbox).

### 4.3 Future: Linux / Windows
Options: (a) Python track + `pywebview` native window, (b) Tauri shell around the web UI, (c) Compose Desktop / Avalonia.
Deferred; keep contracts (§5) portable.

## 5. Shared contracts (must stay identical across tracks)

`~/.config/rowbase/connections.json`:
```json
{"version": 1, "connections": [{
  "id": "uuid", "name": "shop prod", "driver": "mysql|postgres|sqlite", "host": "…", "port": 3306, "socket": "/tmp/mysql.sock",
  "database": "…", "path": "/abs/file.db", "user": "…", "readOnly": true, "env": "local|dev|stage|prod",
  "color": "#d33", "group": "work", "options": {"sslmode": "require"},
  "ssh": {"host": "bastion", "port": 22, "user": "deploy", "identityFile": "~/.ssh/id_ed25519"}
}]}
```
- Secrets: keychain service `rowbase`, account = `id`.
- TLS (`drivers.tls`, `TLS.swift`, pinned by `tests/tls_vectors.json`): MySQL `options.ssl-mode` (or `sslmode`) DISABLED / PREFERRED
  (default) / REQUIRED / VERIFY_CA / VERIFY_IDENTITY, CA `ssl-ca` (or `sslrootcert`); PostgreSQL `sslmode` disable (default) / allow / prefer /
  require / verify-ca / verify-full, CA `sslrootcert`. prefer falls back to plain text, require encrypts without verifying, verify-ca checks
  the chain, verify-full also the host name; unknown values are an error; a unix socket never uses TLS. Native MySQL checks `Ssl_cipher`
  after connect because MySQLNIO silently stays in plain text. Both connection forms have a TLS picker (Default / Disable / Prefer /
  Require / Verify CA / Verify full + CA file): it reads any alias and writes `sslmode` / `sslrootcert` (valid for both drivers),
  dropping `ssl-mode` / `ssl-ca`; other options are kept; untouched picker = options unchanged.
- SSH: tunnels through the system `ssh` (`-N -L 127.0.0.1:<free>:<target>`, BatchMode, key/agent); URL form `?ssh=user@host:port`.
- History JSONL: `{"ts","conn"(id),"connName","sql","source","rows"|"error","elapsed","affected"?,"db"?}` (`db` only when it differs from the
  saved connection's); file 0600, past 2 MB trimmed to the last 2000 lines atomically. Pinned by `tests/history_vectors.json`.
- Guard: same allow-lists/forbidden patterns; `tests/test_guard.py` vectors are the conformance suite.
- Row editing (`rowbase/edit.py`, `Edit.swift`): changes `[{op: update, key: {pk: v}, set: {col: v|null}} | {op: insert, values} | {op: delete, key}]`;
  write-enabled connection + primary key required, binary/unknown columns refused, values sent as quoted literals,
  one transaction, every UPDATE/DELETE must hit exactly 1 row (MySQL unchanged-value case verified by COUNT) else rollback.
  Web: `POST /api/edit {conn, table, changes, dryRun}`.
- Export: csv (RFC 4180, CRLF), tsv, json, md, sql (INSERT per row) — byte-identical across tracks via `tests/export_vectors.json`.
  Web: `POST /api/export` re-runs the statement with up to 1M rows.
- Implicit references (`rowbase/refs.py`, `Refs.swift`): UUID values in non-FK columns link to tables whose single-column PK
  can hold a UUID (char/varchar(36), uuid, binary(16); SQLite text). Resolution order: sibling type column (`X_TRef`/`X_Type`
  value, e.g. `Catalog.Counterparties`) → learned (table, column) target → column-name match (`SenderAddress` → `…Addresses`)
  → scan all, 40 tables per UNION ALL query. Label = first non-empty of Description/Name/Title/Label/Number/Code.
  Heuristics pinned by `tests/ref_vectors.json`. Web: `GET /api/reftables?conn` → `{count}`, `POST /api/resolve
  {conn, value, table, column, hint}` → `{matches[{table, pk, label}], how}`. MCP tool `find_ref`.
- Filters & visual queries (`rowbase/query.py`, `QueryBuilder.swift`): condition `{col, src?, op, value, value2, values}`,
  group `{match: all|any, conds}` (nestable), spec `{from, joins[{type, table, as, on[{left, right}]}], columns[{src, col, agg, as}],
  distinct, where, orderBy, limit}`. Ops: eq ne gt ge lt le between in not_in contains not_contains starts ends like not_like
  regex null not_null empty not_empty. Negative ops keep NULL rows; contains/starts/ends are case-insensitive (PG ILIKE,
  non-text cast to TEXT) with `ESCAPE '!'`; numbers unquoted only for numeric types; MySQL BINARY(16) UUID → `UNHEX()`.
  Incomplete conditions are skipped. SQL pinned by `tests/query_vectors.json`.
- Database switch: web connection key `<id>::<db>`; native per-connection override in UI state. Not stored in connections.json.

## 6. Roadmap

| Phase | Scope | Status |
|---|---|---|
| 0 — Foundation | git, spec, agent file, skills | ✅ 2026-10-03 |
| 1 — Python generalization | package, store + keychain, MySQL/PG/SQLite, FK navigation, connection manager UI, English UI, tests | ✅ core 2026-10-03 |
| 1b — Python polish | query cancel, SSH tunnel, CSV/SQL export, server-side sort, virtualized grid, i18n (en/ru/uk) | 🟡 SSH, export, row editing done; rest open |
| 2 — Native MVP | Swift app: connection manager (Keychain), MySQL+PG+SQLite, sidebar, virtualized grid, SQL editor, history, guard | ✅ 2026-10-04 |
| 3 — Native parity+ | autocomplete, FK navigation, transpose, inspector, export, editing w/ pending changes, SSH, command palette | ✅ except command palette |
| 4 — Ship | signing/notarization, DMG, auto-update ([design](docs/UPDATES.md)), onboarding, import from TablePlus | 🟡 DMG + pipeline 2026-10-04; needs Developer ID |
| 5 — Beyond | ER diagrams, AI assistant, MCP server, Linux/Windows | 🟡 MCP server ✅ (PyPI + MCP Registry); Linux .deb / one-file binaries |

## 7. Open questions
- License: decided — Apache-2.0, non-commercial (no paid tiers); funding only via donations/OSS programs.
- UI languages beyond English (user speaks Russian/Ukrainian).


## 8. Open source, distribution, AI
- License: **Apache-2.0** (LICENSE, NOTICE, THIRD_PARTY_LICENSES.md — all deps permissive). README/CONTRIBUTING/SECURITY.
- One-file binaries (CLI + web UI + MCP): macOS arm64, Linux arm64/x64 (glibc ≥ 2.28), Windows x64 (10/11) — docs/BUILDING.md,
  GitHub Actions release on tag. No installer, no admin, no Python on the target. No-arg start opens the web UI.
- Native app embeds the macOS one-file binary (Contents/Resources/rowbase) → identical MCP server; AI / MCP sheet.
- MCP server: tools guide/connections/databases/tables/describe/search_schema/sample/count/query/explain (+apply_changes when
  allowed), TOON output, knowledge-base guide + resources + prompts, settings shared by CLI/web/native — docs/MCP.md.
- Updates (design, docs/UPDATES.md): app = Sparkle 2 + EdDSA appcast on GitHub Releases; one-file binaries = `rowbase update`;
  pip installs = upgrade hint; no telemetry, opt-out `ROWBASE_NO_UPDATE_CHECK=1`.

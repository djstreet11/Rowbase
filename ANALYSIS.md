# Rowbase — project analysis

Date: 2026-11-10 · Version analysed: 0.3.0 (`5f4e4df`, branch `main`) · Mode: read-only (no code changed).

**How this was produced.** Read `AGENTS.md`, `SPEC.md`, all `docs/`, all 7 skills in `.claude/skills/`, CI/release
workflows, the whole Python track (`rowbase/*.py`), `RowbaseCore` (Swift) and the write/confirm paths of the Swift UI;
skimmed `rowbase/static/app.js` and the rest of the Swift UI by grep. Ran the Python suite locally
(**77 tests, OK**, PostgreSQL and MariaDB reachable). `swift test` was **not** run. Items marked **[verified]** were
reproduced against the local scratch servers; everything else is from reading code. Competitor and market statements
are from general knowledge, not researched for this report.

**Revision 2026-11-14.** Merged with an independent second analysis (`ANALYSIS_ARGON.md`); every accepted code claim
was re-checked in the source (read, not executed). See the merge log at the end.

---

## 1. Product & idea assessment

**What it is.** A database client for MySQL/MariaDB, PostgreSQL and SQLite that is read-only by default, delivered as
(A) a Python package — CLI, local web UI, MCP server — also shipped as one-file binaries, and (B) a native macOS app
(Swift 6, SwiftUI + AppKit). Both share one connection store and one set of behaviour contracts (SPEC §5).

**Target user.** (1) Developers who let an AI agent (Claude Code, Cursor, Codex) look at real databases and want a
hard guarantee it cannot break anything. (2) Developers/analysts who want a free TablePlus-like browser. (3) A niche
but real one: people on 1C-style schemas with UUID references and no foreign keys (`rowbase/refs.py`).

**Core value.** "Look at prod without fear — you and your agent." The read-only model is layered and real
(driver single-statement → guard → `READ ONLY` transaction + rollback → timeouts), and the same store serves the GUI,
the CLI and MCP, so a connection added once is immediately usable by the agent.

**Honest evaluation.**
- The *GUI client* idea alone is weak: the category is saturated (TablePlus, DBeaver, DataGrip, Beekeeper Studio,
  DbGate, Postico) and three engines is the minimum entry ticket, not a differentiator.
- The *safe agent access* idea is the strong one, and it is where the code is most original: forced read-only for MCP
  regardless of connection mode (`mcp.py:_conn`), exposure list, TOON output, a built-in guide, tool descriptions tuned
  for agents, `apply_changes` with dry-run. This is the product; the GUI is its companion.
- The project currently markets both equally (README headline: "for humans and for AI agents"). That splits a very
  small amount of attention across two audiences.

**Strengths.**
- Defence in depth is tested with the guard bypassed (`tests/test_engine.py:test_driver_single_statement_even_when_trusted`).
- Cross-track behaviour is pinned by shared JSON vectors (guard, export, TOON, refs, query builder) — unusually
  disciplined for a two-language codebase.
- Distribution breadth for a solo project: PyPI, MCP Registry, Glama, one-file binaries for 4 targets, `.deb`, DMG,
  Sparkle auto-update, `rowbase update`.
- Tiny dependency surface (PyMySQL, pg8000, keyring; zero frontend deps), Apache-2.0.

**Weaknesses.**
- Two full implementations of every feature (Python + Swift) maintained by one person. Every feature costs double
  and the tracks have already drifted in places (§5.3).
- Unsigned builds on macOS and Windows. For a tool that asks for production database credentials, a Gatekeeper /
  SmartScreen warning on first launch is the single biggest adoption blocker.
- No website, no changelog file, no user docs beyond README + `docs/MCP.md`.
- The safety claim — the whole positioning — has a real hole on MySQL (§5.2, C1).

**Risks.**
- Platform risk: DB vendors and IDEs ship their own MCP servers; "safe DB MCP" may become a commodity feature.
- Reputation risk: one publicised guard bypass undoes the "your AI can't break it" message.
- Bus factor 1; the Sparkle EdDSA private key is a single point of failure for all installed apps.

**Alternatives users will compare against.** GUI: TablePlus, DBeaver, Beekeeper Studio, DataGrip, DbGate.
Agent access: DBHub (Bytebase), Google's MCP Toolbox for Databases, vendor MCP servers (Supabase, Neon, etc.),
and "just give the agent a read-only DB role".

The last one is the real competitor. The honest answer to it is: Rowbase works when you *cannot* create a role, adds
timeouts/auto-LIMIT/exposure lists, and gives the human the same view. That should be said explicitly in the README.

Against headless MCP database servers the sharpest differentiator is credentials: they take a DSN (with password) in
the client's MCP config file, one entry per database; Rowbase's client config is only `rowbase mcp`, secrets stay in
the OS keychain, and one server routes to every exposed connection. Lead with this in README/FAQ/comparison copy.

---

## 2. Features

### 2.1 Inventory

| Area | Python (CLI / web / MCP) | Native macOS | State |
|---|---|---|---|
| Connection store, keychain, URL paste, env/colour/group | ✅ | ✅ | done |
| Read-only layers | ✅ | ✅ | done, **one bypass on MySQL** (C1) |
| Table browser, data/structure, paging, count | ✅ | ✅ | done |
| FK navigation, referenced-by, implicit UUID refs | ✅ | ✅ | **partial**: follow fails on MySQL `BINARY(16)` keys and numeric-looking string keys (C13) |
| Column filters + visual query builder | ✅ | ✅ | done |
| SQL console, autocomplete, EXPLAIN | ✅ | ✅ | done |
| Query cancel | ❌ web/MCP | ✅ | **partial** |
| Row editing with SQL preview, atomic save | ✅ | ✅ | done; **web: sort after staging edits retargets them to other rows (C12)**; one Python bug (C7) |
| Export csv/tsv/json/md/sql | ✅ | ✅ | done; fully buffered (C6) |
| SSH tunnel (key/agent) | ✅ | ✅ | done; no password auth; duplicate `ssh` on concurrent first use (C14) |
| TLS | PG only, MySQL none | PG + MySQL | **partial, tracks differ**; no form control in either UI (C5) |
| Database switcher | ✅ | ✅ | done |
| MCP server (11 tools + `apply_changes`) | ✅ | embedded CLI | done |
| Auto-update | `rowbase update`, web button | Sparkle 2 | done; unsigned |
| Grid virtualization | ❌ (slow > 5k rows) | ✅ | **partial** |
| Server-side sort | ❌ (current page only) | client-side sort too | **partial** |
| Empty result set column names | ✅ | ❌ MySQL/PG | **broken (native)** |
| History | ✅ (trimmed at 2 MB) | ✅ (never trimmed) | done; MCP not recorded |
| i18n | ❌ | ❌ | not started |

### 2.2 Missing features users will expect
1. **Signed + notarized builds** (not a feature, but users experience it as one).
2. **Query cancel in the web UI and MCP** — a stuck query blocks the single-threaded MCP loop until timeout.
3. **MCP audit log** — nothing records what an agent ran (`history_add` is only called from `server.py`).
   For a safety product this is the most conspicuous gap.
4. **Saved queries / snippets**; **import from TablePlus / DBeaver / DataGrip**.
5. **TLS that works everywhere** with CA verification options (cloud MySQL usually requires TLS), **and a TLS mode
   picker in the connection form** — neither `index.html` nor `ConnectionsSheet.swift` has any SSL control; the only
   way in is pasting a URL with `?sslmode=…`, after which the option is preserved invisibly.
6. **DDL view** ("show CREATE TABLE") — structure tab has columns/indexes but no DDL; views, triggers and routines
   are not inspectable at all.
7. **More engines** — SQL Server and ClickHouse are the usual first asks; DuckDB is cheap and fits the audience.
8. **SSH password / keyboard-interactive auth** (BatchMode only today).

### 2.3 Worth cutting or freezing
- **Freeze the web UI at parity; stop adding GUI features twice.** Keep it as the cross-platform/Linux/Windows face,
  but make the native app *or* the web UI the lead GUI, not both. Cheapest path: native app = macOS flagship,
  web UI = "good enough" everywhere else, MCP/CLI = the product core.
- **`vertical`/`table` CLI renderers, `--width`, `--ref hex`**: low value now that TOON/JSON exist; keep, don't extend.
- **Visual query builder**: done and pinned by 4.6k lines of vectors — do not extend (HAVING, subqueries, …);
  the agent is the query builder for this audience.
- **Roadmap item "AI assistant (NL→SQL)" inside the app**: cut. MCP already delivers it through the user's own
  assistant with no API-key handling or inference cost.

### 2.4 New feature ideas, ranked by impact ÷ effort

| # | Idea | Impact | Effort | Why |
|---|---|---|---|---|
| 1 | MCP audit log (`history.jsonl`, `source: "mcp"`) + viewer filter; then a live "agent activity" feed in both GUIs reading the same file | High | S (+S per GUI) |
| 2 | Per-connection MCP policy: allowed tables / hidden columns / masked columns (PII) | High | M | The real answer to "why not a read-only DB role"; natural paid feature |
| 3 | `rowbase mcp --http` with token (remote/team use) | High | M | Opens server/team deployment; Docker image already exists |
| 4 | DuckDB + SQL Server drivers (`add-driver` skill exists) | Med-High | M each | Widens the top of the funnel |
| 5 | Web UI: query cancel + streaming export | Med | M | Removes the two worst web gaps |
| 6 | Import connections from TablePlus/DBeaver | Med | S-M | Cuts onboarding to seconds |
| 7 | "Explain this result to my agent": copy a TOON snapshot of the current grid/filters | Med | S | Bridges GUI ↔ agent, unique to Rowbase |
| 8 | Saved queries shared by CLI/UI/MCP (`queries.json`); parameterized ones (`:user_id`) exposed as typed MCP tools with bound values | Med-High | M | Team knowledge for agents; vetted SQL instead of free-form |
| 8a | TLS mode picker in both connection forms (after task 7) | Med | S-M | Cloud databases; removes a hidden-option trap |
| 9 | ER diagram from FK + implicit refs | Low-Med | L | Nice demo, weak retention |

---

## 3. Monetization & subscription plans

**Current state.** None. Apache-2.0, no accounts, no telemetry, no payment code. SPEC §7 lists
"License / monetization" as an open question. Problems with the status quo: no revenue to pay for the Apple Developer
Program and a Windows signing certificate (which the product needs), and no usage signal at all — with telemetry off
by design, there is no way to know whether anyone uses it beyond GitHub stars and PyPI download counts.

**Constraint to respect.** The trust model (local-only, no telemetry, open source) is the product. Anything that
needs a login for the core client would destroy the positioning. Monetize *team and governance* features, never
single-user safety.

### Proposed tiers

| Tier | Price idea | Contents | Why here |
|---|---|---|---|
| **Free (OSS core)** | 0 | Everything that exists today: all engines, GUI, CLI, MCP read-only, `apply_changes`, editing, export, SSH, auto-update | Adoption and trust; safety must never be paywalled |
| **Pro (individual)** | one-time ~$49–79 or ~$5–7/mo | MCP policies (table allow-lists, column masking), MCP audit viewer with export, saved queries synced via the user's own git/iCloud folder, extra engines beyond the core three (SQL Server, ClickHouse, Oracle), signed "Pro" builds first | Features a solo dev wants once agents touch real data; no server needed |
| **Team** | ~$10–15/user/mo | HTTP MCP gateway with SSO/tokens, shared connection catalog (no secrets) + central policy file, org-wide audit log shipping (file/S3/webhook), enforced read-only (users cannot flip RW) | Buyer is a team lead / security person; value is governance |
| **Enterprise** | quote | On-prem gateway support, SAML, policy-as-code review, priority fixes | Only if Team gets pull |

Implementation note: Pro can be an offline-verified licence key (EdDSA, same primitive already used for Sparkle) —
no account, no phone-home — which keeps the privacy promise. Selling as an individual needs a merchant of record.

**Upsell triggers that arise naturally.**
- User enables *Allow writes* for MCP → show "record everything the assistant changes (audit) — Pro".
- Connection tagged `env: prod` is exposed to MCP, or its schema has columns named like `email`, `phone`,
  `password`, `token` (cheap check on the cached catalog) → non-blocking "N columns look like PII" hint offering
  column masking.
- Second machine / second teammate → shared catalog and policies (Team).
- First connection to a non-core engine.

**Limits.** Do not add artificial limits to the free tier (connection counts, row caps) — competitors do, and
"no limits, no account" is a selling point. Gate by *capability*, not *quantity*.

**Realism check.** Individual developer-tool licences rarely exceed hobby income; the only tier with a plausible
business is Team, and it requires feature #3 (HTTP gateway) and #2 (policies) from §2.4 first. Until then,
GitHub Sponsors + the JetBrains OSS licence already planned are the honest options.

---

## 4. SEO / AEO / GEO

There is **no website**. The public surface is the GitHub README, the PyPI page (same README), the MCP Registry entry
(`server.json`), Glama, and release notes. `pyproject.toml` `Homepage` and `server.json` `websiteUrl` both point at
GitHub. So most classic technical SEO is not applicable yet.

### 4.1 Technical SEO
- Meta / SSR / sitemap / robots / canonical / hreflang / Core Web Vitals / schema.org:
  **N/A — no site exists.** `rowbase/static/index.html` is a localhost app and must stay unindexed.
- What does apply today:
  - GitHub repo: About text and 20 topics are prepared in `docs/PROMOTION.md`; the social preview exists
    (`docs/assets/social-preview.png`). Verify they are actually set on the repository.
  - README images use absolute `raw.githubusercontent.com` URLs — correct for PyPI rendering.
  - PyPI name is `rowbase-db` while the brand is `rowbase` (the bare name belongs to another project). This is a
    permanent entity-consistency problem; say "Rowbase (`rowbase-db` on PyPI)" identically everywhere.
- When a site is created (recommended: static GitHub Pages from `docs/site/`, no framework — matches the project's
  zero-deps rule and gives perfect Core Web Vitals for free): one HTML file per page, `<title>` + meta description,
  canonical, `sitemap.xml`, `robots.txt`, `SoftwareApplication` JSON-LD (name, operatingSystem, applicationCategory
  `DeveloperApplication`, offers price 0, softwareVersion, downloadUrl), `FAQPage` JSON-LD on the FAQ. English only
  first; hreflang only if RU/UK pages are really written.

### 4.2 AEO (answer engines)
- The README has no question-shaped content. Add a short **FAQ** section with one-paragraph answers:
  "Can an AI agent modify my database through Rowbase?", "How is this different from a read-only database user?",
  "Where are passwords stored?", "Does Rowbase send any data anywhere?", "Which databases are supported?",
  "How do I connect Claude Code / Cursor to MySQL / PostgreSQL?".
- Lead each doc with a one-sentence definition. `docs/MCP.md` already does this well; `docs/BUILDING.md` and
  `docs/UPDATES.md` are maintainer docs and should not be the landing targets.
- Keep the tool table in `docs/MCP.md` — it is exactly the entity list answer engines extract.

### 4.3 GEO (LLM answers)
- Add **`llms.txt`** at the repo root (and at the site root later): one-paragraph description, install commands,
  links to README, `docs/MCP.md`, SPEC §2.1 (safety model), releases. Agents fetching the repo get a clean summary.
- The built-in MCP `guide` is already "documentation for LLMs" — publish the same text as `docs/GUIDE.md` so it is
  citable outside a running server.
- Make claims citable and exact: "four layers" is repeated in README, SECURITY.md and SPEC — good. But
  `AGENTS.md` (2026-10-15 note) records that on RO connections `WITH … DELETE` passes the guard and is stopped by
  layer 3; and C1 below shows a guard gap. Until C1 is fixed, public copy should say "writes are blocked by the
  database's own READ ONLY transaction" rather than implying the SQL filter alone is sufficient.
- Brand consistency: "Rowbase" vs CLI `rowbase` vs PyPI `rowbase-db` vs registry `io.github.djstreet11/rowbase` vs
  bundle id `dev.rowbase.Rowbase` (implies a `rowbase.dev` domain — own it or stop implying it).

### 4.4 Concrete pages / content to add
1. `llms.txt` (repo root).
2. README "FAQ" section (6 questions above).
3. `docs/SECURITY-MODEL.md` — the four layers, what each stops, known limits, how to verify. The single most
   citable page the project could have.
4. `docs/guides/claude-code-mysql.md`, `…-postgres.md`, `cursor-…md` — "connect X to Y safely" how-tos; these match
   real search queries and LLM prompts.
5. `docs/COMPARISON.md` — Rowbase vs read-only DB role vs DBHub vs TablePlus, honest table.
6. `CHANGELOG.md` — release notes exist only on GitHub Releases, pasted by hand.
7. Landing page (GitHub Pages) once 1–6 exist; it is mostly a re-layout of them.

---

## 5. Architecture & code quality

### 5.1 Overview and key decisions
- **Layering (Python).** `drivers.py` (per-engine connect/begin/run + catalog SQL) → `engine.py` (guard, auto-LIMIT,
  pool, value formatting, catalog) → front ends `cli.py`, `server.py`, `mcp.py`. Pure SQL generators with no DB access:
  `query.py`, `edit.py:build`, `export.py`, `refs.py` (heuristics), `toon.py`. Clean, small, easy to test.
- **Safety first at the driver** (`docs/decisions.md` 2026-10-03): pg8000 only via `prepare()` (`drivers.py:234`),
  PyMySQL without MULTI_STATEMENTS, sqlite `mode=ro` (`drivers.py:289`). The guard (`guard.py`) is explicitly
  "defence in depth only".
- **Shared contracts** (SPEC §5): `connections.json`, keychain service `rowbase`, history JSONL, guard rules, edit
  change format, export bytes, query-builder SQL — pinned by `tests/*_vectors.json`, read by both suites.
- **Native app.** `RowbaseCore` (no UI deps): `Engine` actor (`Engine.swift`), `DBSession` protocol with three
  sessions, `SQLGuard` port, `ConnectionStore` + Keychain. UI target: SwiftUI shell, AppKit `NSTableView` grid
  (`ResultGrid.swift`, 1 095 lines) and `NSTextView` editor. The app embeds the one-file Python binary for MCP
  (`MCPSupport.swift`) — one MCP implementation, not two. Good call.
- **Local web server.** stdlib `ThreadingHTTPServer` on 127.0.0.1, Host allow-list + mandatory `X-Rowbase: 1`
  header (`server.py:223`) against DNS rebinding and cross-site requests.
- **Updates.** Sparkle 2 + EdDSA appcast as a release asset; one-file binaries self-replace with SHA-256 + self-test
  (`update.py:116`).

### 5.2 Critical issues, ranked

| ID | Severity | Issue |
|---|---|---|
| C1 | **High** | MySQL executable comments bypass the guard |
| C12 | **High** | Web UI: sorting after staging edits/deletes applies them to the wrong rows |
| C2 | **High** | Local HTTP API has no authentication |
| C3 | Medium | MCP `query`, `sample`, `count`, `explain` run unguarded read-write when writes are allowed; docs say otherwise |
| C13 | Medium | FK / implicit-ref follow builds wrong literals (`BINARY(16)`, numeric-looking strings, backslashes) |
| C14 | Medium | SSH tunnel start is not single-flight: concurrent first requests spawn duplicate, untracked `ssh` |
| C4 | Medium | Stored password can be sent to a different host via `/api/conns/test` |
| C5 | Medium | TLS: none for MySQL in Python, off by default for PostgreSQL, tracks differ |
| C6 | Medium | Whole result sets are buffered in memory |
| C7 | Low | `edit.py` re-check splits on the first `" WHERE "` |
| C8 | Low | Auto-LIMIT breaks valid `FETCH FIRST` / `LIMIT ALL` |
| C9 | Low | Guard and literal quoting assume default `sql_mode` |
| C10 | Low | Native "retry once on dropped session" looks unreachable |
| C11 | Low | Update integrity is same-origin only; `install.sh` is piped from `main` |

**C1 — MySQL `/*! … */` and `/*M! … */` are executed by the server but blanked by the guard. [verified]**
`guard.py:41-46` and `Guard.swift:35-39` treat every `/* … */` as a comment. MySQL and MariaDB execute the body of
`/*! … */` (MariaDB also `/*M! … */`). Reproduced on a read-only connection to local MariaDB 11.5:
`SELECT /*! SLEEP(1) */ AS s` passed the guard and took 1.2 s. The same shape passes
`SELECT 1 /*!50000 INTO OUTFILE '/tmp/x' */` and `/*! FOR UPDATE */` through the guard.
Impact: every MySQL forbidden pattern is bypassable — `INTO OUTFILE`/`DUMPFILE` (server-side file write when the DB
user has `FILE`; a `READ ONLY` transaction does not prevent it), `SLEEP`/`BENCHMARK`/`GET_LOCK` (bounded by the
timeout), locking reads. Row writes are still stopped by layers 1 and 3. Affects CLI, web, MCP and the native app.
Fix: in `scan()` for the mysql dialect, do not blank `/*!` and `/*M!` comments (leave the body visible to the
checks) — or refuse them outright on read-only connections. Add vectors to `tests/guard_vectors.json`
(currently zero cases contain `/*!`).

**C2 — Any local process or other OS user can drive the web API.**
`server.py:allowed` checks only the Host header and a constant header. On a shared Linux host (the `.deb`/`install.sh`
audience) another user can `curl -H 'X-Rowbase: 1' 127.0.0.1:8765/api/…` and: run queries with the victim's saved
credentials, flip a connection to read-write (`/api/conns/save`), enable MCP writes (`/api/settings`), or trigger a
self-update. The port is fixed and predictable (8765). Fix: per-launch random token (in the opened URL, then a
`SameSite=Strict` cookie or header), reject requests without it; keep the existing checks.

**C12 — Web UI sort retargets staged edits. [code-verified, not reproduced in a browser]**
Pending updates and deletes are keyed by row *position* (`p.set[ri]`, `p.del`, `app.js:1214-1250`) and `changesOf`
(`app.js:1257-1264`) derives the primary key from `r.rows[ri]` at apply time. `sortBy` (`app.js:644-656`) sorts
`r.rows` in place and nothing blocks a header click while changes are pending (`gridClick`, `app.js:662`). Stage an
edit or delete on row 0, click a header, press Apply → the `UPDATE`/`DELETE` carries another row's key. The SQL
preview shows the wrong key, but nothing flags it; this is silent data damage on read-write connections. The native
grid is not affected (rows immutable, separate `order` permutation in `ResultGrid.swift`). Fix: keep `r.rows`
immutable and sort a permutation (as native), or capture the PK when the change is staged; minimum stopgap: refuse
to sort while `pendCount(t) > 0`.

**C3 — MCP read tools become unrestricted write paths once writes are allowed.**
`_conn` (`mcp.py:85-96`) forces read-only only when `allowWrites` is off; with it on and a write-enabled connection,
`t_query` passes any statement to `engine.execute`, which skips the guard and commits — including `DROP TABLE`.
The same `_conn` is used by `t_sample`, `t_count` and `t_explain` (`mcp.py:173-195`), so these also run unguarded
and outside a `READ ONLY` transaction: `explain` with `analyze: true` and a `DELETE` executes and commits the delete
on PostgreSQL/MariaDB, and the `where` argument of `sample`/`count` is interpolated into unguarded SQL. Only `query`
gets its annotation flipped (`mcp.py:341`); the other three still advertise `readOnlyHint: true`. `docs/MCP.md`
states writes "go through `apply_changes`" (dry-run, by primary key, exactly one row) — the documented property does
not hold. Fix: `_conn(name, write=False)` forcing `readOnly` for every tool except `apply_changes`; keep `query`
guarded always, or add an explicit third setting ("allow raw SQL writes") defaulting to off.

**C13 — FK / implicit-reference follow builds literals without the column type. [code-verified]**
- MySQL `BINARY(16)` keys: `refs.lookup_sql` resolves them with `UNHEX`, but the follow-up filter does not. Web:
  `refs.resolve` returns matches without `pkType` (`refs.py:179`) and `followRef` uses `sqlLit(value)`
  (`app.js:1185`); native: `openRef` uses `d.literal(value.lowercased())` (`AppState.swift:398`) although
  `RefTable.pkType` and `QueryBuilder.literal(_:_:type:)` exist. The opened tab compares a binary column with a
  36-char string → 0 rows.
- Numeric-looking strings: `sqlLit` (`app.js:35`) and the native twins (`AppState.swift:334`,
  `RowInspector.swift:131`) leave anything matching `^-?\d+(\.\d+)?$` unquoted. A `varchar` key `00123` becomes
  `col = 00123`: an error on PostgreSQL (`text = integer`), a loose numeric match on MySQL/SQLite (also hits `123`).
- `sqlLit` does not double backslashes for MySQL, unlike `drivers.lit`.
Fix: quote by target column type through one code path (`/api/build`-style helper on the web, `QueryBuilder.literal`
natively); return `pkType` from `refs.resolve`. No shared vector covers the follow filter.

**C14 — SSH tunnel start is check-then-act. [code-verified]**
`tunnel.open_tunnel` (`tunnel.py:44-68`) checks `_tunnels` under the lock, releases it, spawns `ssh`, waits up to
15 s, then stores the entry. Concurrent first requests for the same target (the web UI fires several on connect;
`ThreadingHTTPServer` runs them in parallel) each spawn an `ssh`; the last one wins the dict slot and the others are
never tracked — `close_all` cannot kill them, and they were started with `start_new_session=True`, so they outlive
the server. Swift has the same shape: `TunnelManager.port` is an actor method but suspends at `Task.sleep` inside
the wait loop (`Tunnel.swift:19-48`), so re-entrant callers also spawn duplicates (those are at least terminated on
app shutdown via `Self.all`). Fix: single-flight per key (in-flight event/future in Python, stored `Task` in Swift);
test with 5 parallel first queries against `fake_ssh.py` asserting one spawn.

**C4 — Stored password reuse with attacker-chosen host.**
`conn_test` → `engine.resolve` (`engine.py:99-110`): a request body `{conn: {id: <existing>, host: <other>}}` with no
password loads the stored password for that id and connects to the new host. Servers can request cleartext auth.
Reachable through C2, and also by a user editing the host of a saved connection and pressing *Test*. Fix: reuse the
stored password only when host, port, user and socket equal the saved values; otherwise require re-entry.

**C5 — TLS.**
Python MySQL driver never passes TLS options (`drivers.py:21-32`; acknowledged in SPEC §2.6). The Swift MySQL session
honours `ssl-mode`/`sslmode` (`MySQLSession.swift:21`). So the same saved connection can work in the app and fail in
CLI/MCP — a silent contract divergence, and cloud MySQL that enforces TLS is unusable from the agent side.
PostgreSQL defaults to `disable` in both tracks (libpq's default is `prefer`); `require` disables certificate
verification (same as libpq, fine). Net: by default, credentials exchange and all data travel in clear text to remote
hosts unless the user knows to add `?sslmode=` — and there is no form control for it in either UI (§2.2 #5).
Fix: implement MySQL TLS in Python with the same option names; default to `prefer` for non-local hosts; add vectors
for option parsing; then expose a mode picker in both connection forms.

**C6 — No streaming anywhere.**
PyMySQL's default cursor and pg8000 `ps.run()` materialise the full result before `fetchmany` (`engine.py:162`);
MySQLNIO `simpleQuery(...).get()` and PostgresNIO `conn.query(...).get()` do the same in Swift
(`MySQLSession.swift:49`, `PostgresSession.swift:63`). `FETCH_CAP = 50 000` only trims *after* the driver has buffered
everything, so `SELECT * FROM big LIMIT 5000000` can exhaust memory in every front end. Export
(`server.py:run_export`) holds up to 1 M rows as Python lists, then one string, then one bytes object.
Fix: MySQL `SSCursor`; PostgreSQL server-side cursor (`DECLARE … CURSOR` inside the existing transaction) or a
wrapped `SELECT * FROM (<stmt>) LIMIT cap+1`; chunked HTTP response for export. Swift: iterate the PostgresNIO row
sequence / MySQLNIO `onRow` callback and stop at the cap instead of collecting.

**C7 — Python edit re-check. [shape verified]**
`edit.py:93`: `sql.split(" WHERE ", 1)[1]` takes the text after the *first* `" WHERE "`. A SET value containing
that substring (e.g. a note `a WHERE 1=1 -- `) yields a wrong `SELECT COUNT(*)` — a syntax error, or a count over
the whole table. Only reached on MySQL when an UPDATE reports 0 rows (values unchanged). Result is a failed save
with a confusing message (transaction rolled back, no data damage). The Swift port carries a separate `verify`
statement (`Edit.swift:56`) and does not have the bug. Fix: return the WHERE clause from `build()` alongside the SQL.

**C8 — Auto-LIMIT. [verified]** `engine.py:135-138` / `Engine.swift:74-76` append `LIMIT n+1` unless the statement
ends in `LIMIT <digits>`. `SELECT 1 FETCH FIRST 1 ROWS ONLY` and `SELECT 1 LIMIT ALL` on PostgreSQL then fail with
"syntax error at or near LIMIT". Also affects `SELECT … FOR UPDATE` on MySQL RW connections. Fix: extend the regex
(`FETCH\s+(FIRST|NEXT)`, `LIMIT\s+ALL`, trailing locking clause) and add engine tests.

**C9 — `sql_mode` assumptions.** The MySQL scanner always treats `\` as an escape (`guard.py:49`) and
`drivers.lit(..., backslash=True)` always doubles backslashes. With `NO_BACKSLASH_ESCAPES` the server disagrees: a
forbidden call can hide after `'a\'` (guard-only bypass, same class as C1), and edited values containing `\` are
stored doubled (silent data corruption on save). With `ANSI_QUOTES`, `"…"` is an identifier. Rare modes; cheap fix:
read `@@sql_mode` once per session and refuse or adapt. Related: PostgreSQL `pg_stat_reset*()` and `pg_notify()` are
callable in a read-only transaction and are not in `FORBIDDEN` (`pg_stat_reset_shared` passed the guard here).

**C10 — Dead retry in Swift.** `Engine.swift:83` retries only when the error message does not start with
`"SQL error"`, but `MySQLSession.exec` and `PostgresSession.exec` wrap *every* failure with that prefix. A pooled
session dropped by the server (idle timeout, VPN) therefore surfaces as an error on the first query instead of a
transparent reconnect, unless NIO has already marked the connection closed. Needs a test with a killed backend.
When fixing, retry only if the failure happened before the user statement was sent (Python does this correctly:
`engine.py:141-154` retries only around open/begin) — otherwise a write could run twice.

**C11 — Supply chain.** `self_update` verifies SHA-256 against `SHA256SUMS` from the same release — protects against
corruption, not against a compromised release. `docs/UPDATES.md` already plans an EdDSA signature. README's
`curl … main/packaging/install.sh | sh` executes whatever is on `main`, and the script itself downloads the binary
and runs `rowbase.new --version` with no checksum at all — weaker than `rowbase update`. Fix: sign `SHA256SUMS` with
the Sparkle key and embed the public key; pin the install script URL to a tag; verify `SHA256SUMS` in `install.sh`
before the first execution.

### 5.3 Tech debt and smells
- **Track drift already present:** MySQL TLS (C5); edit re-check (C7); history — Python trims at 2 MB
  (`server.py:61`) and writes a `db` field, Swift never trims and its `Entry` has no `db` (`Engine.swift:139`), and
  it reads the whole file on every open; IPv6 literals in connection URLs parse in Python (`urlparse`) but not in
  `Store.swift:171` (splits on the first `:`). None of these is covered by a shared vector.
- **Timeouts that cannot be reached:** pg8000 socket `timeout=60` (`drivers.py:211`) and PyMySQL `read_timeout`
  fixed at connect (`drivers.py:24`) while pooled sessions are reused for export with `timeout=120`
  (`server.py:147`) — a long export dies on the socket at ~60–65 s and the session is lost.
- **Non-atomic secrets write:** `store.py:_write_file_secrets` truncates in place; a crash mid-write loses every
  file-stored password. `connections.json` is read-modify-write with no lock while two processes (app + CLI/UI)
  share it — last writer wins.
- **History holds data, not just SQL:** `run_edit` writes each generated statement with literal values to
  `history.jsonl` (`server.py:161`). The file sits in a 0700 directory but is itself created with the default umask.
  The 2 MB trim rewrites the file in place (`server.py:61-65`; in-process lock only) — a crash mid-rewrite, or the
  native app appending at the same moment, loses entries. Use temp file + `os.replace`.
- **SQL quoting re-implemented in the browser:** `quoteId`/`sqlLit` (`app.js:32-35`) duplicate `drivers.py` quoting
  without type or dialect-escape knowledge — the root cause of C13.
- **Single-slot static SQL cache** in `BuilderTabView.sqlCache` (`BuilderTabView.swift:93-104`): shared by all
  builder tabs, so two visible/alternating builders recompute and re-highlight on every render. Key it by tab.
- **Write confirmation is client-side only** (`app.js:551`, `AppState.swift:455`) and keyword-based:
  `SELECT … INTO new_table` (PostgreSQL) and `SELECT my_writing_function()` run on RW connections unprompted.
  `rowbase q` on an RW connection never prompts (by design for agents — worth a `--yes` requirement for non-reads).
- **Private-API reach-ins:** `ps._context.row_count` (`drivers.py:239`) depends on pg8000 internals; the dependency
  is unpinned (`pg8000>=1.31`). `edit.py` calls `engine._open` / `engine._close`.
- **Duplicated "PG column quote" lambda** in `edit.py:25`, `export.py:34`, `refs.py:113` — the pitfall recorded in
  `AGENTS.md` (ident vs column) was worked around three times instead of adding `Postgres.column()`.
- **Large single files:** `app.js` (1 758 lines, 44 `innerHTML` assignments, no tests), `ResultGrid.swift` (1 095),
  `AppState.swift` (886). `AppState` also contains ~36 `ROWBASE_SNAPSHOT_*` hooks spread over 6 UI files — test
  scaffolding compiled into the shipped app.
- **Version in five places** bumped by hand (`rowbase/__init__.py`, `pyproject.toml`, `native/VERSION`,
  `server.json` ×2); only pyproject-vs-tag is checked in CI.
- **Stale docs** (details in §7.2): SPEC §2.6, §3.1, §6; a CI step label says "glibc 2.31" (`release.yml`) while the
  docs and build image say 2.28.
- **Repo hygiene:** `BRIEF.md` (33 KB) is excluded via `.git/info/exclude`, not `.gitignore` — invisible to other
  clones/agents; `.scratch-home.db`, `dist-build.log`, two `*.egg-info` dirs linger in the working tree (ignored).
- **Unclosed sockets** reported as `ResourceWarning` at the end of the Python test run.

---

## 6. Performance optimization

**Backend**
- **Streaming (C6)** is the main item. Target: peak RSS for a 1 M-row CSV export under 200 MB (today it scales with
  the full result ×3). Measure with `/usr/bin/time -l` around a scripted export of a generated table.
- **Catalog round trips.** `engine.table_info` issues 4 statements per table (`engine.py:232-243`); the web server
  caches the result, MCP does not, so every `describe` is 4 round trips + transaction begin/rollback each
  (≈ 12 statements). Over a VPN at 50 ms that is ~0.6 s per `describe`. Fix: a small TTL cache in `mcp.py` keyed like
  `server.cached`, or one combined catalog query per dialect. Target: `describe` ≤ 2 round trips warm.
- **Implicit reference scan.** `refs.resolve` walks all ref tables in batches of 40 `UNION ALL` branches,
  sequentially, and does not cache misses (`refs.py:175-185`). On a 1C database with thousands of tables one
  unresolved UUID means dozens of queries, repeated for each click. Fix: cache negative results per (connection,
  value) for the session; stop after a time budget and report "searched N of M".
- **Filter value lists.** `query.values_sql` runs `GROUP BY col ORDER BY 2 DESC` over the whole (filtered) table with
  a 15 s timeout every time a funnel popover opens (`server.py:183-191`). On large unindexed columns this is a full
  scan per click. Fix: 2–3 s timeout, then fall back to values from loaded rows (the native app already has that
  fallback) and label the list "from loaded rows".
- **MCP loop is strictly sequential** (`mcp.py:serve`): a slow query blocks `ping`, `tools/list` and every other
  call, and `notifications/cancelled` is ignored. Fix: run `tools/call` on a worker thread and implement cancel
  (KILL QUERY / `pg_cancel_backend`, as the Swift engine does).
- **Config re-reads.** `store.get` parses `connections.json` on every call and `engine.execute` → `resolve` →
  `dialect` reach it 2–3 times per statement; `store.settings()` is re-read 2–3 times per MCP tool. Negligible
  locally, but trivially cacheable by mtime.
- N+1: no ORM, no N+1 patterns found. Queues: N/A — no background jobs.

**Frontend (web)**
- **Grid is not virtualized** (SPEC §2.6): `renderGrid` builds one `innerHTML` string for all rows; the API allows
  5 000 rows × wide tables (70+ columns in the user's real data ⇒ 350 k cells). Fix: windowed rendering (fixed row
  height, render ~60 rows) — no dependency needed. Target: 5 000 × 70 result paints in < 150 ms, scroll stays 60 fps.
- **Client-side sort only sorts the current page** — a correctness trap, not just performance; switch table tabs to
  server-side `ORDER BY` (the native app keeps WHERE/ORDER inputs already).
- The console editor re-tokenizes and replaces the whole highlight layer on every keystroke (`app.js:515-516`);
  fine for short queries, laggy on long scripts. Coalesce with `requestAnimationFrame`.
- Bundle: `app.js` 103 KB + CSS 21 KB + HTML 14 KB, unminified, served from localhost with `Cache-Control: no-store`.
  Not worth optimising; do not add a build step.

**Native**
- Already profiled and tuned for wide tables (`native-app` skill: frame layout cells, lazy pills, `PopUpPicker`).
  Remaining: `History.read` loads and decodes the entire unbounded file on each open; MySQL results fully buffered.

**Infrastructure**
- One-file first start ≈ 5 s (unpack), then 0.1 s — documented. MCP clients that spawn per session pay it once per
  version; acceptable.
- Release workflow builds Nuitka binaries without a compiler cache (~6 min each); `ccache`/`actions/cache` would cut
  the 20–30 min release to roughly half. Low priority.

---

## 7. Testing process

### 7.1 What is described
- `AGENTS.md`: run `python -m unittest discover -s tests -t .` after backend changes, keep it green; PG/MySQL tests
  auto-skip when unreachable; any guard change needs vectors; shared JSON vectors pin cross-track behaviour;
  "always browser-test delegated UI".
- `native-app` skill: `swift test`; visual checks through `ROWBASE_SNAPSHOT*` self-rendering; a review checklist for
  delegated UI work.
- `run-ui` skill: manual click-through in the built-in browser.
- CI (`ci.yml`): Python 3.12 on Ubuntu with PostgreSQL 16 + MariaDB 11 services; `swift test` on macos-15.

### 7.2 Gaps between the description and the code
1. **Wrong file named for guard vectors.** `AGENTS.md` ("Rules → Safety first") and the `add-driver` skill (step 4)
   say vectors go in `tests/test_guard.py`. They live in `tests/guard_vectors.json`; `test_guard.py` itself says
   "add new cases to the JSON, not here". `CONTRIBUTING.md` has it right.
2. **Swift driver code is never tested in CI.** The `swift` job has no database services, so every PostgreSQL/MySQL
   case in `EngineTests.swift` skips (the workflow comment says so). `PostgresSession.swift`, `MySQLSession.swift`
   and PG binary decoding are covered only on the developer's Mac.
3. **No test for the web frontend at all** (1 758 lines of JS) — only the manual `run-ui` procedure. The two
   functional bugs recorded on 2026-10-03 are exactly what this allows.
4. **No test for `cli.py`** apart from `update` and `mcp --print-config`.
5. **Test isolation relies on import order.** `store.HOME` is read at import; modules must `import tests.test_engine`
   first (AGENTS note 2026-10-05, after tests wrote into the real `~/.config/rowbase`). `tests/__init__.py` is empty.
6. **Guard vectors are thin for the product's central claim:** 28 OK / 25 BAD cases in total; none for `/*! */`,
   `sql_mode` variants, or the PostgreSQL functions in C9. No fuzzing/property test for `scan()`.
7. **Engine tests miss** the auto-LIMIT edge cases (C8), export beyond a few rows, a dropped pooled session
   (Python retry path and C10), timeout > socket timeout, concurrent first use of an SSH tunnel (C14 — both suites
   run one sequential query through `fake_ssh.py`), the filter built when *following* a resolved reference (C13 —
   `resolve` on `BINARY(16)` is tested, the follow-up is not), and MCP `sample`/`count`/`explain` with
   `allowWrites` on (C3).
8. **Matrix:** `requires-python = ">=3.10"` but CI runs 3.12 only; Windows is exercised only by `doctor` at release
   time; MySQL (Oracle) is never tested — only MariaDB, although `EXPLAIN ANALYZE` and timeouts differ.
9. **Release is not gated on tests.** `release.yml` has no dependency on CI; the `pypi` job runs independently of
   `onefile`/`dmg`, so an irreversible PyPI upload can happen while binaries fail.
10. **No lint/type step** (ruff, mypy, SwiftLint, even `node --check`) in CI.
11. **SPEC is stale relative to the code**, which matters because agents treat it as truth: §2.6 still lists
    "no SSH tunnel" and "no editing grid" (both shipped); §3.1 says "MCP server later"; §6 roadmap marks phase 1b
    (SSH, export) as "next" and MCP as phase 5; §2 header lists `cli.py` commands without `doctor|mcp|update`.

### 7.3 Proposed process changes
- Make isolation structural: set the scratch environment in `tests/__init__.py` so no test can touch the real store.
- Add a **guard-change gate**: any diff touching `guard.py` or `Guard.swift` must touch `tests/guard_vectors.json`
  (one-line CI check).
- Add **API-level smoke tests for the web UI** instead of browser tests: the server contract (`/api/build`,
  `/api/edit` dry-run, `/api/export`) is already testable in `ServerTest`; add `node --check rowbase/static/app.js`
  to CI as the cheapest syntax gate.
- Add DB services to the Swift job (Homebrew `postgresql@16` + `mariadb` on the macOS runner) or accept and
  *document* that Swift drivers are local-only and require a local `swift test` before every tag.
- Gate `release.yml` on the test jobs (`needs:`), and make `pypi` need `onefile` and `dmg`.
- Add a version-consistency check script used by both CI and the `release` skill.

### 7.4 Exact text changes to knowledge files

**`AGENTS.md` → Rules → "Safety first"** — replace
> any guard change needs vectors in `tests/test_guard.py`.

with
> any guard change needs vectors in `tests/guard_vectors.json` (read by both the Python and Swift suites);
> MySQL cases must include executable comments (`/*! … */`, `/*M! … */`).

**`AGENTS.md` → Rules → "Tests"** — replace the bullet with
> - **Tests**: run `python -m unittest discover -s tests -t .` after any Python change and `cd native && swift test`
>   after any change in `native/` or in a shared `tests/*_vectors.json`; keep both green. CI does not run the Swift
>   PostgreSQL/MySQL cases (no servers on the macOS runner) — run them locally before tagging a release.
>   Fixture DB `rowbase_test` is dropped/recreated by tests. Frontend changes: `node --check rowbase/static/app.js`
>   plus the `run-ui` click-through.

**`AGENTS.md` → Rules → "Contracts"** — append
> A behaviour that exists in both tracks and has no shared vector is a bug waiting to happen: add the vector first
> (history entry shape, connection-URL parsing, TLS option names are currently unpinned).

**`.claude/skills/add-driver/SKILL.md` step 4** — replace
> **Tests**: vectors in `tests/test_guard.py` (OK + BAD incl. comment/literal tricks);

with
> **Tests**: vectors in `tests/guard_vectors.json` under the new dialect key (OK + BAD incl. comment/literal tricks
> and any dialect-specific "executable comment" or escape mode);

**`.claude/skills/release/SKILL.md` → "GitHub release"** — add as the first bullet
> - Before tagging: CI green on `main`; `cd native && swift test` locally with PostgreSQL and MariaDB running
>   (CI skips those cases); all five version strings equal (`rowbase/__init__.py`, `pyproject.toml`,
>   `native/VERSION`, `server.json` ×2).

**`.claude/skills/run-ui/SKILL.md` step 5** — append
> Minimum regression path after any `app.js` change: open a table → apply a column filter → open the row inspector →
> follow an FK → run a console query → export CSV → on an RW scratch connection edit one cell, **sort by a column
> header**, and check that the SQL preview still targets the edited row's primary key. When touching FK/ref
> navigation also follow a numeric-looking string key (`'00123'`). Record which of these were actually exercised
> in the final report.

**`.claude/skills/mcp/SKILL.md` → Safety bullet** — append
> `query`, `sample`, `count` and `explain` are NOT restricted to reads when `allowWrites` is on and the connection
> is write-enabled; do not describe `apply_changes` as the only write path until that is changed.

**`SPEC.md` §2.6 "Known gaps"** — replace the first bullet with
> - Web UI and MCP have no query cancel; MySQL has no TLS options in the Python track (the native app supports
>   `ssl-mode`); SSH is key/agent only. Results are fully buffered by the drivers (no streaming).

and update §3.1 item 4 ("MCP server later" → "MCP server (done)") and the §6 roadmap rows for phases 1b, 3 and 5.

---

## 8. Production readiness

Rowbase is a locally-run desktop/CLI tool; there is no hosted service. Sections are read in that light.

- **Error handling.** Consistent and good in the core: `QueryError` for expected failures, HTTP 400 vs 500 split
  (`server.py:handle_api`), MCP never crashes its loop (`mcp.py:442`), edits roll back on any deviation.
  Gaps: unexpected exceptions become a 500 with `Type: message` and the traceback is discarded
  (`server.py:234-235`), so a user bug report carries no stack; a hand-broken `connections.json` surfaces as a raw
  `JSONDecodeError` text (`store.load`) instead of naming the file; `/api/export` catches only three exception types — anything else drops the connection without a response;
  `MySQL.begin` swallows every error from the timeout `SET` statements (`drivers.py:39-42`), so a missing timeout is
  silent; broad `except Exception: pass` in the keyring path hides backend failures and silently falls back to the
  plaintext file.
- **Logging.** Effectively none. HTTP access logging is disabled (`log_message` is a no-op), MCP prints one timing
  line per tool to stderr, the native app has no log file. There is no way to answer "what did the agent run
  yesterday" or to attach a log to a bug report. Minimum: MCP calls into `history.jsonl`; a `--verbose`/`ROWBASE_LOG`
  file for the server; `os.Logger` in the app.
- **Monitoring / crash reporting.** None, by design (no telemetry). The `native-app` skill literally says "ask the
  user for crash reports". Two production crashes are recorded there (v0.2.2 NSCell copy, macOS 15 text selection).
  Recommendation: a "Copy diagnostics" action (version, OS, last error, `doctor` output) and an opt-in crash report —
  opt-in keeps the privacy promise.
- **Backups / state.** User state is `connections.json`, `settings.json`, `history.jsonl`, keychain items. No backup
  on write, no schema migration path (`"version": 1` is written and never read). Non-atomic `secrets.json` write
  (§5.3). The Sparkle private key is a single point of failure — `docs/RELEASING.md` says to back it up; make sure
  it actually exists in two places.
- **Deployment / release.** Automated and well documented (tag → binaries, DMG, appcast, PyPI, MCP Registry).
  Weak points: unsigned artifacts on macOS and Windows; release not gated on tests; PyPI job independent of the
  others; release notes pasted by hand; no rollback story for a bad Sparkle release other than shipping a new one;
  `mcp-registry.yml` downloads `mcp-publisher` from `releases/latest` (unpinned tool in a publishing job).
- **Security posture.** `SECURITY.md` exists; private reporting is described. Open items are C1–C5, C11 and, for
  data integrity on read-write connections, C12.
  Until C1 and C2 are closed, the README's four-layer claim should be worded carefully (§4.3).
- **Verdict.** Fine as a beta for individual developers on their own machines (the classifier in `pyproject.toml`
  says "4 - Beta", which is accurate). Not ready to be recommended for shared hosts or for unattended agents with
  write access.

---

## 9. Prioritized action plan

Each task is sized for one agent session. Run the Python suite after every task; run `swift test` for tasks that
touch `native/` or shared vectors.

| # | Task | § | Files | Acceptance criteria | Prio | Effort | Status |
|---|---|---|---|---|---|---|---|
| 1 | Close the MySQL executable-comment bypass | 5.2 C1 | `rowbase/guard.py`, `native/Sources/RowbaseCore/Guard.swift`, `tests/guard_vectors.json` | New BAD mysql vectors: `SELECT /*! SLEEP(1) */`, `SELECT 1 /*!50000 INTO OUTFILE '/tmp/x' */`, `SELECT /*M! SLEEP(1) */ 1`, `SELECT 1 /*! FOR UPDATE */`; an OK vector with a plain `/* note */` comment still passes; both suites green | P0 | S | ✅ done 2026-11-21 |
| 2 | Token-protect the local web API | 5.2 C2 | `rowbase/server.py`, `rowbase/static/app.js`, `tests/test_engine.py` (`ServerTest.test_security`) | Requests without the per-launch token get 403 even with correct Host and `X-Rowbase`; UI works after opening the printed URL; "already running" reuse still works | P0 | M | ✅ done 2026-11-27 |
| 3 | Keep MCP `query`/`sample`/`count`/`explain` read-only; writes only via `apply_changes` | 5.2 C3 | `rowbase/mcp.py` (`_conn(name, write=False)`), `tests/test_mcp.py`, `docs/MCP.md`, `.claude/skills/mcp/SKILL.md` | With `allowWrites` on an RW connection: `query` with `DELETE …` returns `isError`; `explain` with `analyze: true` + `DELETE …` returns `isError` and the row still exists; `sample`/`count` run inside a READ ONLY transaction with the guard; `apply_changes` still works; all four annotations stay `readOnlyHint: true` | P0 | S | ✅ done 2026-11-21 |
| 4 | Do not reuse a stored password when the target changed | 5.2 C4 | `rowbase/engine.py` (`resolve`), `tests/test_engine.py` | `conn_test` with `{id, host: other}` and no password connects without a password (or errors) and never calls `store.password`; unchanged host still reuses it | P1 | S | ✅ done 2026-11-27 |
| 5 | Fix the edit re-check | 5.2 C7 | `rowbase/edit.py`, `tests/test_engine.py` (`EditTest`) | MySQL: updating a row to its current values where one value contains `" WHERE "` saves successfully; no `split(" WHERE ")` left | P1 | S | ✅ done 2026-11-27 |
| 6 | Fix auto-LIMIT edge cases | 5.2 C8 | `rowbase/engine.py`, `native/Sources/RowbaseCore/Engine.swift`, engine tests in both suites | `… FETCH FIRST 1 ROWS ONLY` and `… LIMIT ALL` run on PostgreSQL; `… FOR UPDATE` runs on a MySQL RW connection; existing truncation tests unchanged | P1 | S | ✅ done 2026-11-27 |
| 7 | MySQL TLS in the Python track | 5.2 C5 | `rowbase/drivers.py`, `rowbase/store.py`, `SPEC.md` §2.3/§5 | `?sslmode=require` / `ssl-mode=REQUIRED` produce an `ssl` argument for PyMySQL; `verify-*` enables verification; option names identical to `MySQLSession.swift`; unit test on the built kwargs | P1 | M | ✅ done 2026-11-27 (shared `tls_vectors.json`; PG default still `disable`) |
| 8 | Record MCP calls in history | 2.2, 8 | `rowbase/mcp.py`, `rowbase/server.py` (move `history_add` to a shared module), `tests/test_mcp.py` | Every `query`/`sample`/`count`/`explain`/`apply_changes` call appends a JSONL entry with `source: "mcp:<tool>"`; nothing is written to stdout | P1 | S | ✅ done 2026-11-27 (history moved to `store.py`) |
| 9 | Structural test isolation | 7.2 #5 | `tests/__init__.py`, `tests/test_*.py` | `tests/__init__.py` sets `ROWBASE_HOME` to a temp dir and `ROWBASE_SECRETS=file` before any `rowbase` import; running a single module (`python -m unittest tests.test_refs`) leaves `~/.config/rowbase` untouched | P1 | S | ✅ done 2026-11-27 |
| 10 | Gate releases on tests | 7.2 #9 | `.github/workflows/release.yml` | Release reuses the CI jobs (`workflow_call` or duplicated job) and `onefile`, `dmg`, `pypi` all `need` them; `pypi` also needs `onefile` and `dmg` | P1 | S | ✅ done 2026-11-27 (YAML validated; first real run on next tag) |
| 11 | Apply the knowledge-file text changes | 7.4 | `AGENTS.md`, `SPEC.md`, `.claude/skills/{add-driver,release,run-ui,mcp}/SKILL.md` | Text matches §7.4; SPEC §2.6, §3.1, §6 no longer contradict shipped features | P1 | S | ✅ done 2026-11-27 (AGENTS.md now imports CLAUDE.md → edits went there; mcp-skill caveat obsolete after task 3) |
| 12 | Stream large results (Python; Swift sessions as a follow-up task with the same criterion) | 5.2 C6, 6 | `rowbase/drivers.py`, `rowbase/engine.py`, `rowbase/server.py` (`run_export`); follow-up: `PostgresSession.swift`, `MySQLSession.swift` | MySQL uses an unbuffered cursor; PostgreSQL fetches through a server-side cursor; export responds chunked; exporting 1 M generated rows keeps peak RSS < 200 MB (measured, number recorded in the PR) | P1 | L | Python ✅ 2026-12-04: 1 M-row CSV export peak RSS 735→50 MB (PG), 565→46 MB (MySQL); export spooled to a temp file instead of chunked (see decisions.md). Swift ✅ 2026-12-04: 2 M-row query capped at 50 k, peak RSS 377→28 MB (PG), 559→44 MB (MySQL) |
| 13 | Make the Swift reconnect real and safe | 5.2 C10 | `native/Sources/RowbaseCore/Engine.swift`, session files, `EngineTests.swift` | Test: kill the backend of a pooled session, next read succeeds transparently; a failure *after* the statement was sent is never retried | P2 | M | ✅ done 2026-12-04 (`RowbaseError.retryable` set only by the BEGIN/SET preamble; stub-session test + killed-backend test) |
| 14 | Unify history across tracks | 5.3 | `native/Sources/RowbaseCore/Engine.swift` (`History`), new `tests/history_vectors.json`, `SPEC.md` §5 | Swift `Entry` round-trips `db`; Swift trims at the same threshold as Python; shared vector parsed by both suites | P2 | S | ✅ done 2026-12-05 (`tests/history_vectors.json`; Swift writes 0600 + atomic trim, history reopens in `db`) |
| 15 | Atomic secrets + history files, sane timeouts | 5.3 | `rowbase/store.py`, `rowbase/server.py` (`history_add`), `rowbase/drivers.py` | `secrets.json` written via temp file + `os.replace` with mode 0600; `history.jsonl` created 0600 and trimmed via temp file + `os.replace`; socket timeouts ≥ statement timeout + margin for every pooled reuse | P2 | S | ✅ done 2026-12-04 (history with task 8; `drivers.sock_timeout` re-applied in `begin` on pooled reuse) |
| 16 | `sql_mode` awareness + extra PG forbidden functions | 5.2 C9 | `rowbase/drivers.py`, `rowbase/guard.py`, Swift ports, `tests/guard_vectors.json` | Session with `NO_BACKSLASH_ESCAPES` or `ANSI_QUOTES` is refused on RO (clear message) or scanned correctly; `pg_stat_reset*`, `pg_notify` vectors are BAD | P2 | M | ✅ done 2026-12-05 (NO_BACKSLASH_ESCAPES stripped per session, ANSI_QUOTES re-scan; also fixed backslash-in-backtick bypass) |
| 17 | Sign `SHA256SUMS`; pin and harden `install.sh` | 5.2 C11 | `rowbase/update.py`, `packaging/install.sh`, `.github/workflows/release.yml`, `README.md`, `tests/test_update.py` | `self_update` rejects a release whose `SHA256SUMS` signature does not verify against the embedded public key; README install command references a tag; `install.sh` aborts on a checksum mismatch before executing the downloaded binary | P2 | M | ✅ done 2026-12-05 (Sparkle key signs `SHA256SUMS`; stdlib `rowbase/ed25519.py`; `install.sh` is a tag-pinned release asset; README link works from the next release) |
| 18 | CI hygiene | 7.2 #8, #10 | `.github/workflows/ci.yml`, new `packaging/check_versions.py` | Python matrix 3.10 + 3.12 (+ 3.14); `node --check rowbase/static/app.js`; version-consistency script fails on mismatch; guard-change-needs-vectors check | P2 | S | ✅ done 2026-12-05 (new `checks` job; `[no-vectors]` commit marker for neutral refactors; suite green locally on 3.10/3.12/3.14) |
| 19 | Virtualize the web grid; server-side sort | 6 | `rowbase/static/app.js`, `rowbase/static/app.css` | 5 000 × 70 result renders < 150 ms and scrolls smoothly (measured via `performance.now()` in the browser pane); header sort on table tabs issues `ORDER BY` | P2 | M | ✅ done 2026-12-05 (5 000 × 70 console result renders in 25–35 ms, repaint on scroll ≤ 36 ms; windowed above 200 rows with ch-sized fixed columns; header sort on table tabs rewrites ORDER BY and returns to page 1) |
| 20 | Public content pack | 4.4 | `llms.txt`, `README.md` (FAQ), `docs/SECURITY-MODEL.md`, `docs/COMPARISON.md`, `CHANGELOG.md` | Files exist; every claim traceable to SPEC/code; safety wording consistent with the state of tasks 1–3 | P2 | M | ✅ done 2026-12-05 (+ SECURITY.md links the model; release skill rolls CHANGELOG `[Unreleased]`; guides §4.4 #4 and landing page not done) |
| 21 | Cap MCP catalog cost | 6 | `rowbase/mcp.py`, `rowbase/refs.py` | `describe` warm path ≤ 2 statements (TTL cache); `find_ref` caches misses per session; `rowbase://schema/<conn>` capped with a `truncated` marker | P2 | S | ✅ done 2026-12-05 (60 s TTL cache in `mcp.py` → warm `describe` = 0 statements; misses cached 10 min in `refs.py`, cleared by refresh; schema cap 2 000 rows) |
| 22 | Developer ID + Windows signing | 1, 8 | `native/scripts/release.sh` (ready), `.github/workflows/release.yml` | Needs the owner's Apple Developer account and a Windows certificate — not executable by an agent alone; pipeline already supports `ROWBASE_SIGN_IDENTITY` / `ROWBASE_NOTARY_PROFILE` | P1 | owner | |
| 23 | Stop web sort from retargeting staged edits | 5.2 C12 | `rowbase/static/app.js` (`sortBy`, `renderGrid`, `editCell`, `changesOf`), `.claude/skills/run-ui/SKILL.md` | Stage an edit and a delete on row 0, sort by any header both ways, open the SQL preview: `WHERE <pk>` is the originally edited row's key (verified in the browser pane on the scratch `shop` RW connection); `r.rows` is never reordered in place (permutation array) | P0 | S | ✅ done 2026-11-21 |
| 24 | Type-aware literals when following FK / implicit refs | 5.2 C13 | `rowbase/refs.py` (return `pkType`), `rowbase/static/app.js` (`followFk`, `followRef`, row drawer, `sqlLit`), `native/Sources/Rowbase/AppState.swift`, `RowInspector.swift`, new cases in `tests/ref_vectors.json` | Following a resolved ref into a MySQL `BINARY(16)` PK table shows the row (filter uses `UNHEX`); following a `varchar` key `00123` emits a quoted literal on all three engines; shared vector for the follow filter passes in both suites | P1 | M | ✅ done 2026-11-27 (follow goes through the column-filter builder; vectors in `query_vectors.json`, `refs.resolve` unchanged) |
| 25 | Single-flight SSH tunnel start | 5.2 C14 | `rowbase/tunnel.py`, `native/Sources/RowbaseCore/Tunnel.swift`, `tests/test_engine.py` (`SSHTunnelTest`), `EngineTests.swift` | 5 concurrent first queries through `fake_ssh.py` spawn exactly one `ssh` in both suites; no `ssh` child survives `close_all` / app shutdown | P1 | S | ✅ done 2026-11-27 |
| 26 | TLS mode picker in both connection forms | 2.2 #5, 5.2 C5 | `rowbase/static/index.html`, `rowbase/static/app.js`, `native/Sources/Rowbase/ConnectionsSheet.swift` | After task 7. Picker (Default / Prefer / Require / Verify CA / Verify full) reads and writes the same `options` keys the drivers use; value survives save → reopen and a URL round trip; hidden for SQLite | P2 | S-M | ✅ done 2026-12-05 (forms write `sslmode`/`sslrootcert`, read every alias; core helpers `TLS.explicitMode/setting`; checked in the browser pane and a sheet snapshot) |

**Suggested order:** 1 → 23 → 3 → 2 → 4 → 5 → 6 → 25 → 9 → 10 → 11 (two days of agent work, closes every P0 and
the cheap P1s), then 24, 8, 7, 12, and 22 in parallel on the owner's side. Task 23 moved to second place: it is the
only finding that damages user data without any attacker, and the stopgap is a few lines.

---

## 10. Merge log (2026-11-14, vs `ANALYSIS_ARGON.md`)

Verification = targeted read of the referenced code; nothing was executed.

**Accepted**
- Web sort retargets staged edits/deletes → §5.2 C12, §2.1, §8, task 23 (new, P0).
- MCP `sample`/`count`/`explain` also run unguarded RW with `allowWrites` → §5.2 C3 widened, §7.2 #7, §7.4, task 3.
- FK / implicit-ref follow literals (`BINARY(16)`, numeric-looking strings, backslashes) → §5.2 C13, §2.1, task 24.
- SSH tunnel duplicate-spawn race (Python and Swift) → §5.2 C14, §2.1, §7.2 #7, task 25. Ranked P1, not P0.
- No TLS control in either connection form → §2.2 #5, §2.4 8a, §5.2 C5, task 26.
- `install.sh` runs the download without a checksum → §5.2 C11, task 17.
- History trim is a non-atomic in-place rewrite → §5.3, task 15.
- Browser-side SQL quoting duplication; single-slot `BuilderTabView.sqlCache` → §5.3.
- Swift PostgreSQL session also buffers full results; streaming approach for NIO → §5.2 C6, task 12.
- 500 responses drop the traceback; unreadable error on a broken `connections.json` → §8.
- Per-keystroke full re-highlight in the web console → §6.
- "No secrets in the MCP client config" as the lead differentiator vs headless MCP servers → §1.
- Parameterized saved queries as typed MCP tools; live agent-activity feed; PII-column-name upsell hint;
  views/triggers/routines inspector → §2.2, §2.4, §3.
- Sort-then-preview and `'00123'` steps for the `run-ui` regression path → §7.4.

**Rejected**
- "History writes have no lock" — wrong: `history_add` holds `_lock` (`server.py:53`).
- "No Next/Prev pagination" — wrong: `.prev`/`.next` with `OFFSET` exist (`app.js:410-411, 447`).
- "Query builder has HAVING" — wrong: `HAVING` appears only in the reserved-word list of `query.py`.
- "`limited()` wraps SELECT in a subquery" — wrong: the engine appends `LIMIT n+1` (`engine.py:135-138`); C8 stands.
- "`mcp.py` writes nothing to stderr" — wrong: one timing line per tool call (`mcp.py:426`).
- "Dates 2026-10-* are fictional/typos" — wrong: they are the real project dates.
- `server.json` description critique — quoted text does not match the file; the real one already names TOON and
  the registry caps the length.
- Native grid "editStamp → `uuidCols` + `sizeColumns` on every edit" — does not match `ResultGrid.swift` (keyed on
  version/pending; columns rebuilt only when the column key changes).
- "Make `minimal` the MCP default; docs benchmark it as more accurate" — `docs/MCP.md` only says "for small
  contexts"; no evidence for the claim.
- "`sslmode=require` without verification is a vulnerability" — libpq semantics, already assessed in C5; the real
  gaps are the default and the missing UI.
- Paywalling the signed/notarized app, 3-connection trial — conflicts with §3 (signing is the trust prerequisite;
  Apache-2.0 source makes it unenforceable; no quantity limits).
- `reftables` "transfers megabytes on connect" — overstated: the browser receives a count; the catalog read is
  server-side and cached. Covered by the refs items in §6.
- `noindex` meta for the localhost UI, Redis driver, visual EXPLAIN tree, `\N` NULL-editing shortcut, NIO error
  text, macos-14 vs macos-15 runners — generic, unverified or no impact.
- Proposed `AGENTS.md` text referencing `tests/test_web_ui.py` — the file does not exist.
- Everything else (edit re-check, Swift CI without DBs, release not gated, import-order isolation, grid
  virtualization, server-side sort, `table_info` round trips, `llms.txt`, FAQ, comparison page, DDL view, saved
  queries, unsigned builds, two-track cost) — duplicate of existing content.

**Corrections to the previous version of this analysis**
- C3 named only `query` as the write path and said the annotation was "flipped truthfully"; three more tools are
  affected and keep `readOnlyHint: true`.
- §2.1 listed row editing and FK/ref navigation as "done"; both have defects (C12, C13).
- C6 mentioned only MySQLNIO on the Swift side; PostgresNIO results are collected too.
- C11 missed that `install.sh` performs no checksum verification.
- No contradiction from the second analysis showed an existing claim here to be wrong.

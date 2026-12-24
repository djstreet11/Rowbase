# Rowbase security model

Rowbase connections are read-only unless you switch a connection to read-write, and read-only is enforced by four
independent layers, so a statement has to get past every one of them to change data. This page lists what each layer
stops, what it does not, and how to check it yourself. Applies to the Python track (CLI, web UI, MCP server, one-file
binaries) and the native macOS app; both implement the same rules and are tested against the same vectors.
Shorter version for users: <https://rowbase.pp.ua/docs/read-only/>.

## The four layers (read-only connections)

| # | Layer | What it does | What it stops |
|---|---|---|---|
| 1 | **Driver: one statement per call** | MySQL without `MULTI_STATEMENTS`, PostgreSQL through the extended protocol (pg8000 `prepare()`, PostgresNIO), SQLite `execute` | Stacked statements: `SELECT 1; DROP TABLE t` never reaches the server as two statements. Tested with the guard switched off |
| 2 | **SQL guard** | Dialect-aware scanner (comments, quoted strings, `E''`, `$$`, MySQL executable comments `/*! … */` and `/*M! … */`); first keyword must be on an allow-list; forbidden patterns | Anything that does not start with `SELECT`/`WITH`/`SHOW`/`EXPLAIN`/`VALUES`/`TABLE` (+ `DESC` on MySQL, `PRAGMA` on SQLite); locks (`FOR UPDATE`, `GET_LOCK`, advisory locks); `SLEEP`/`BENCHMARK`/`pg_sleep`; file access (`INTO OUTFILE`, `LOAD_FILE`, `pg_read_file`, `lo_*`, SQLite `load_extension`/`writefile`); PG `SELECT … INTO`, `set_config`, `dblink`, backend cancel/terminate; PG functions that have side effects even inside a READ ONLY transaction (`pg_stat_reset*`, `pg_notify`, WAL, xid and replication-slot functions) |
| 3 | **READ ONLY transaction** | MySQL `START TRANSACTION READ ONLY`, PostgreSQL `BEGIN READ ONLY`, SQLite file opened with `mode=ro`; every statement is rolled back | Writes the guard lets through by design, e.g. a data-modifying `WITH … DELETE` on PostgreSQL: the database itself refuses them |
| 4 | **Timeouts** | MySQL `max_execution_time`, MariaDB `max_statement_time`, PostgreSQL `statement_timeout`, SQLite progress-handler deadline (default 30 s) | Runaway queries holding resources on a production server |

On top of that, `SELECT`s without their own `LIMIT` get one appended (default 100 rows in the CLI and MCP; the result
says `truncated: true` when more exist), and other results stop at 50 000 rows.

MySQL details: sessions strip `NO_BACKSLASH_ESCAPES` from `sql_mode` so the guard reads string literals exactly like the
server; with `ANSI_QUOTES` the guard re-scans with `"…"` as an identifier. Backslashes never escape inside quoted
identifiers.

## AI assistants (MCP server)
- **Forced read-only.** Unless *Allow writes* is on in *AI / MCP* settings, every connection is read-only for MCP,
  including connections that are read-write in the app.
- **Read tools stay read-only even when writes are allowed.** `query`, `sample`, `count` and `explain` always run
  through all four layers. Writes go only through `apply_changes`: structured row changes keyed by primary key, a dry
  run that shows the SQL first, then one transaction in which every `UPDATE`/`DELETE` must hit exactly one row or
  everything is rolled back. It exists only when writes are allowed, and only works on read-write connections.
- **Exposure list.** You choose which connections the MCP server can see; others return an error.
- **No credentials in the client config.** The assistant's MCP config is just `rowbase mcp`; passwords stay in the OS
  keychain and are never sent to the model.
- **Audit trail.** Every statement run by `query`, `sample`, `count`, `explain` and an applied `apply_changes` is written
  to the shared history with source `mcp:<tool>`, visible in the app's History panel.

## Credentials and local surfaces
- **Passwords** live in the OS keychain (service `rowbase`, account = connection id). Fallback when no keychain exists:
  `secrets.json` with mode 0600, written atomically. Never in `connections.json`, history or logs.
- **A stored password is reused only for the saved target.** Testing a connection with a changed driver, host, port, socket,
  user or SSH tunnel does not send the saved password to the new target.
- **Local web UI** listens on `127.0.0.1` only, rejects foreign `Host` headers and requests without the `X-Rowbase`
  header, and requires a per-user token (in the URL Rowbase opens, exchanged for an HttpOnly cookie), so other local
  users and web pages cannot call the API.
- **History** (`history.jsonl`) is created with mode 0600 and trimmed atomically.
- **TLS**: MySQL defaults to `PREFERRED`, PostgreSQL to `disable`; `require`, `verify-ca` and `verify-full` (MySQL
  `REQUIRED`/`VERIFY_CA`/`VERIFY_IDENTITY`) are set per connection in the URL or `options`. The native app checks that a
  MySQL session really is encrypted when TLS is required.
- **SSH tunnels** use your system `ssh` (honours `~/.ssh/config`, key or agent auth, `BatchMode`), bound to `127.0.0.1`.
- **Updates**: one anonymous check of GitHub Releases at most once a day, no telemetry (`ROWBASE_NO_UPDATE_CHECK=1`
  turns it off). The Mac app uses Sparkle with EdDSA signatures; one-file binaries verify a signed `SHA256SUMS` and run
  the new binary's `--version` before replacing themselves; `install.sh` checks the signed checksum before executing
  anything.

## Known limits
- **Read-write connections** skip the guard and commit. They still run one statement per call and ask for confirmation
  in the UI before a write (including `WITH … DELETE` and `EXPLAIN ANALYZE <write>`). Mark production connections
  `prod` to get the red accent.
- **The guard is not a SQL parser.** It is a conservative filter; layer 3 is what guarantees the database refuses
  writes. The guard exists for what a READ ONLY transaction allows: locks, sleeps, file access, MySQL temporary tables,
  PostgreSQL side-effect functions.
- **Reads are reads.** A read-only connection can still read every row the database user can read and can run
  expensive queries up to the timeout. Use a database user with only the grants you want, and the MCP exposure list,
  for data you must not show an assistant.
- **Builds are not code-signed** yet (macOS Gatekeeper and Windows SmartScreen warn on first launch). The native DMG is
  ad-hoc signed.
- PostgreSQL defaults to `sslmode=disable`, unlike libpq's `prefer`; set `sslmode` for remote servers.
- SSH supports key and agent authentication only.

## Verify it yourself
- The guard vectors (`tests/guard_vectors.json`) are the conformance suite: both the Python and the Swift test suites
  run every vector, and CI fails a guard change without new vectors.
- `tests/test_engine.py` runs the driver layer with the guard bypassed to prove stacked statements fail on all three
  engines.
- Try it: `rowbase q "DELETE FROM t" -c <conn>` on a read-only connection is refused by the guard;
  `rowbase q "WITH d AS (DELETE FROM t RETURNING *) SELECT * FROM d" -c <pg-conn>` passes the guard and is refused by
  PostgreSQL (`cannot execute … in a read-only transaction`).

Report vulnerabilities privately: see [SECURITY.md](../SECURITY.md).

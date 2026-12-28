<p align="center">
  <img src="https://raw.githubusercontent.com/djstreet11/Rowbase/main/native/Resources/AppIcon-1024.png" width="120" alt="Rowbase icon">
</p>
<h1 align="center">Rowbase</h1>
<!-- mcp-name: io.github.djstreet11/rowbase -->
<p align="center"><b>A fast, good-looking, read-only-by-default database client — for humans and for AI agents.</b><br>
MySQL / MariaDB · PostgreSQL · SQLite · native macOS app · one-file app for macOS, Linux &amp; Windows · built-in MCP server</p>

<p align="center"><b><a href="https://rowbasedb.com/">rowbasedb.com</a></b> ·
  <a href="https://rowbasedb.com/download/">Download</a> ·
  <a href="https://rowbasedb.com/docs/connect-ai-assistant/">Connect an AI assistant</a> ·
  <a href="https://rowbasedb.com/docs/read-only/">How read-only works</a></p>

<p align="center">
  <a href="https://github.com/djstreet11/Rowbase/releases/latest"><img src="https://img.shields.io/github/v/release/djstreet11/Rowbase?label=download" alt="Latest release"></a>
  <a href="https://github.com/djstreet11/Rowbase/actions/workflows/ci.yml"><img src="https://github.com/djstreet11/Rowbase/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/djstreet11/Rowbase/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue.svg" alt="License: Apache-2.0"></a>
  <a href="https://glama.ai/mcp/servers/djstreet11/Rowbase"><img src="https://glama.ai/mcp/servers/djstreet11/Rowbase/badges/score.svg" alt="Rowbase MCP server on Glama"></a>
  <a href="https://pypi.org/project/rowbase-db/"><img src="https://img.shields.io/pypi/v/rowbase-db?label=PyPI" alt="PyPI"></a>
  <img src="https://img.shields.io/badge/MCP%20Registry-io.github.djstreet11%2Frowbase-8A2BE2" alt="MCP Registry">
</p>

<p align="center"><img src="https://raw.githubusercontent.com/djstreet11/Rowbase/main/docs/assets/table-inspector.png" width="860" alt="Rowbase: table browser with row inspector"></p>

## Why Rowbase?
- **Safe by default.** Every connection is read-only until you say otherwise — enforced at four independent layers
  (driver-level single statement, SQL guard, `READ ONLY` transaction, timeouts). Production connections get a red accent.
- **Made for AI assistants too.** A built-in [MCP](https://modelcontextprotocol.io) server lets Claude, Cursor, Codex & co.
  explore your schema and query data — read-only unless you allow writes, with a token-efficient output format (TOON)
  and a built-in guide so the assistant knows how to use it. One copy-paste prompt sets everything up.
- **One file, no installer.** Download a single binary for macOS, Linux or Windows and run it — no admin rights, no Python,
  no drivers to install. Or use the native macOS app.
- **No SQL required.** Filter any column from its header like in DataGrip — pick values from a list with counts, or use
  contains / starts with / between / LIKE / regex / NULL — and build whole queries visually (joins, counts and sums,
  conditions, sorting) in the query builder, with the generated SQL shown live.
- **Nice to use.** Foreign-key navigation (also for UUID references without FKs, e.g. 1C-style schemas), "referenced by", transpose, column picker, schema-aware autocomplete,
  EXPLAIN highlighting, query cancel, inline editing with SQL preview, export to CSV/JSON/Markdown/SQL, SSH tunnels.
- **Open source** under Apache-2.0. Passwords live in your OS keychain, never in config files.

| | |
|---|---|
| <img src="https://raw.githubusercontent.com/djstreet11/Rowbase/main/docs/assets/sql-editor.png" alt="SQL editor with autocomplete and results"> | <img src="https://raw.githubusercontent.com/djstreet11/Rowbase/main/docs/assets/editing.png" alt="Inline editing with pending changes"> |
| SQL editor: autocomplete, ⌘↩ runs the statement under the caret, EXPLAIN, cancel | Edit rows safely: pending changes, SQL preview, one atomic save |

## Download
Grab the latest from **[Releases](https://github.com/djstreet11/Rowbase/releases/latest)**:

| Platform | File | How to run |
|---|---|---|
| macOS (native app) | `Rowbase-x.y.z.dmg` | open, drag to Applications |
| macOS (one file) | `rowbase-macos-arm64` | `chmod +x rowbase-macos-arm64 && ./rowbase-macos-arm64` |
| Ubuntu / Debian | `rowbase_x.y.z_amd64.deb` / `_arm64.deb` | double-click → *Install* (or `sudo apt install ./rowbase_*.deb`), then start **Rowbase** from the apps menu |
| Linux, no root | one command | `curl -fsSL https://github.com/djstreet11/Rowbase/releases/latest/download/install.sh \| sh` — installs to `~/.local/bin` + apps menu; the script is pinned to its release and verifies the signed checksum before running anything |
| Linux x64 / arm64 (one file) | `rowbase-linux-x64` / `-arm64` | `chmod +x rowbase-linux-* && ./rowbase-linux-x64` (Ubuntu 20.04+, Debian 10+, RHEL 8+) |
| Windows 10 / 11 | `rowbase-windows-x64.exe` | double-click |

Started without arguments (or from the apps menu), Rowbase opens the web UI in your browser; starting it again just
reopens the page. A downloaded Linux one-file binary has no "executable" flag, so a double-click does nothing — use the
`.deb` or the install command above, or `chmod +x` it. Builds are not code-signed yet:
macOS → *System Settings → Privacy & Security → Open Anyway*; Windows → *More info → Run anyway*.

**Updates.** The Mac app: *Rowbase → Check for Updates…* (from 0.3.0). One-file binaries: `rowbase update`, or the
*Update* button in the web UI. PyPI installs: `pipx upgrade rowbase-db`. The only request is an anonymous check of
GitHub Releases, at most once a day — no telemetry; turn it off with `ROWBASE_NO_UPDATE_CHECK=1`.

## Connect your AI assistant (MCP)
Open **AI / MCP** in the app, click **Copy prompt**, paste it into your assistant — it registers the server, reads the
built-in guide and creates a reusable skill. Or register manually:
```bash
claude mcp add rowbase -- /path/to/rowbase mcp          # one-file binary or app
claude mcp add rowbase -- uvx --from rowbase-db rowbase mcp   # straight from PyPI, nothing to download
```
Or install the Claude Code plugin: the same server plus a skill for querying your databases (needs
[uv](https://docs.astral.sh/uv/) and Python 3.10+; use it instead of `claude mcp add`, not together with it):
```bash
claude plugin marketplace add djstreet11/Rowbase
claude plugin install rowbase@rowbase
```
Listed in the official [MCP Registry](https://registry.modelcontextprotocol.io) as `io.github.djstreet11/rowbase`.

Results come back as compact [TOON](https://toonformat.dev) tables (~40% fewer tokens than JSON):
```
rows[2]{id,customer,total}:
  1,"Smith, Bob",9.50
  2,ann,null
truncated: false
```
Tools: `guide`, `connections`, `databases`, `tables`, `describe`, `search_schema`, `sample`, `count`, `query`, `explain`, `find_ref`
(+ `apply_changes` only when you allow writes). Details: [docs/MCP.md](https://github.com/djstreet11/Rowbase/blob/main/docs/MCP.md).
Step-by-step setup for Claude Code, Claude Desktop, Cursor, Codex and VS Code: [rowbasedb.com/docs/connect-ai-assistant](https://rowbasedb.com/docs/connect-ai-assistant/).

## CLI
Install from PyPI (`pipx install rowbase-db` / `uv tool install rowbase-db`) or use a one-file download.
```bash
rowbase add shop 'postgres://me@db.example.com/shop?ssh=deploy@bastion'   # read-only unless --rw
rowbase tables -c shop
rowbase q "SELECT * FROM orders WHERE status = 'new'" -c shop --format json
rowbase ui        # web UI on http://127.0.0.1:8765
rowbase mcp       # MCP server (stdio)
rowbase doctor    # environment report
rowbase update    # update a one-file binary in place (--check: only check)
```

<details><summary>Dark mode</summary><img src="https://raw.githubusercontent.com/djstreet11/Rowbase/main/docs/assets/dark.png" alt="Dark mode"></details>

## Guides and comparisons
On the website, [rowbasedb.com](https://rowbasedb.com/):
- **Set up:** [connect an AI assistant](https://rowbasedb.com/docs/connect-ai-assistant/) · [check that read-only holds](https://rowbasedb.com/docs/read-only/) ·
  create a read-only user in [PostgreSQL](https://rowbasedb.com/docs/postgres-read-only-user/) or [MySQL](https://rowbasedb.com/docs/mysql-read-only-user/)
- **By database:** [MySQL client](https://rowbasedb.com/mysql-client/) · [Postgres client](https://rowbasedb.com/postgres-client/) · [SQLite viewer](https://rowbasedb.com/sqlite-viewer/) ·
  MCP server for [MySQL](https://rowbasedb.com/mcp/mysql/) and [Postgres](https://rowbasedb.com/mcp/postgres/)
- **Compared with:** [TablePlus](https://rowbasedb.com/compare/tableplus/) · [DBeaver](https://rowbasedb.com/compare/dbeaver/) · [DataGrip](https://rowbasedb.com/compare/datagrip/) ·
  [MySQL Workbench](https://rowbasedb.com/compare/mysql-workbench/) · [DBHub](https://rowbasedb.com/compare/dbhub/)
- **Articles:** [MCP vs CLI for database access, measured](https://rowbasedb.com/blog/mcp-vs-cli-database/) ·
  [AI agent deleted a database: 6 cases](https://rowbasedb.com/blog/ai-agent-deleted-database/)

## FAQ
**Can an AI agent modify my database through Rowbase?**
Not unless you allow it. For MCP every connection is forced read-only until you enable *Allow writes* in *AI / MCP*
settings. Even then `query`, `sample`, `count` and `explain` stay read-only; writes go only through `apply_changes` —
row changes by primary key, shown as SQL in a dry run first, applied in one transaction — and only on connections you
made read-write. Every statement the agent runs appears in the History panel.

**How is this different from a read-only database user?**
A read-only user is enforced by the server and is the best option when you can create one — use it with Rowbase.
Rowbase also works on logins you cannot change, adds timeouts, row limits and a block on locks, sleeps and file
functions, and keeps the credentials out of the agent's config. See [docs/COMPARISON.md](https://github.com/djstreet11/Rowbase/blob/main/docs/COMPARISON.md).

**What exactly makes a connection read-only?**
Four layers: one statement per driver call, a SQL guard (allow-listed first keyword, forbidden functions), a
`READ ONLY` transaction that is always rolled back (SQLite file opened read-only), and statement timeouts. The
database itself refuses writes, not only Rowbase's filter. Details and known limits: [docs/SECURITY-MODEL.md](https://github.com/djstreet11/Rowbase/blob/main/docs/SECURITY-MODEL.md).

**Where are passwords stored?**
In the OS keychain (macOS Keychain, Windows Credential Manager, Secret Service on Linux); where none exists, in a
`secrets.json` readable only by you. Never in `connections.json`, history, logs or the AI assistant's config.

**Does Rowbase send any data anywhere?**
No. Queries go only to your databases. The only other request is an anonymous update check against GitHub Releases at
most once a day (`ROWBASE_NO_UPDATE_CHECK=1` turns it off). No telemetry. The web UI listens on `127.0.0.1` only.

**Which databases are supported?**
MySQL and MariaDB, PostgreSQL, SQLite — directly, over a unix socket, with TLS, or through an SSH tunnel.

**How do I connect Claude Code or Cursor to MySQL or PostgreSQL?**
Add the database in Rowbase (app, web UI or `rowbase add shop 'mysql://me@db.example.com/shop'`), then register the
server: `claude mcp add rowbase -- uvx --from rowbase-db rowbase mcp` for Claude Code, or
`{"mcpServers": {"rowbase": {"command": "/path/to/rowbase", "args": ["mcp"]}}}` in Cursor / Claude Desktop. The
*AI / MCP* panel's **Copy prompt** does the whole setup for you.

## Build from source
- Python track: `python3 -m venv .venv && .venv/bin/pip install -e . && .venv/bin/rowbase ui`
- One-file binaries: [docs/BUILDING.md](https://github.com/djstreet11/Rowbase/blob/main/docs/BUILDING.md) · Native macOS app: `cd native && swift build` · releases: [docs/RELEASING.md](https://github.com/djstreet11/Rowbase/blob/main/docs/RELEASING.md)
- Architecture & roadmap: [SPEC.md](https://github.com/djstreet11/Rowbase/blob/main/SPEC.md)

## Contributing
Issues, ideas and pull requests are welcome — see [CONTRIBUTING.md](https://github.com/djstreet11/Rowbase/blob/main/CONTRIBUTING.md) and the
[Code of Conduct](https://github.com/djstreet11/Rowbase/blob/main/CODE_OF_CONDUCT.md). If Rowbase is useful to you, a ⭐ helps others find it.

## License
[Apache-2.0](https://github.com/djstreet11/Rowbase/blob/main/LICENSE) — see [NOTICE](https://github.com/djstreet11/Rowbase/blob/main/NOTICE) and [THIRD_PARTY_LICENSES.md](https://github.com/djstreet11/Rowbase/blob/main/THIRD_PARTY_LICENSES.md).

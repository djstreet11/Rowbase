# Rowbase compared with the alternatives

Rowbase is a read-only-by-default database client for MySQL/MariaDB, PostgreSQL and SQLite with a built-in MCP server,
so a person and an AI assistant use the same saved connections under the same safety rules. This page compares it,
honestly, with what people usually use instead. Statements about other tools are general and dated December 2026;
check their own documentation for the current state.

One tool at a time, with sources: [TablePlus](https://rowbasedb.com/compare/tableplus/), [DBeaver](https://rowbasedb.com/compare/dbeaver/),
[DataGrip](https://rowbasedb.com/compare/datagrip/), [MySQL Workbench](https://rowbasedb.com/compare/mysql-workbench/), [DBHub](https://rowbasedb.com/compare/dbhub/).

## Rowbase vs a read-only database user
The read-only role is the real alternative, and where you can create one, you should: it is enforced by the server
and covers every client. Rowbase adds to it rather than replacing it.

| | Read-only DB user | Rowbase read-only connection |
|---|---|---|
| Who sets it up | A DBA or anyone with `GRANT` rights | You, per saved connection, no server change |
| Writes blocked by | Missing grants | Four layers: one statement per call, SQL guard, `READ ONLY` transaction, timeouts ([details](SECURITY-MODEL.md)) |
| Works on a shared login you cannot change | No | Yes |
| Locks, `SLEEP`, file functions, PG side-effect functions | Depends on grants and server settings | Refused by the guard |
| Statement timeout and row cap | Only if configured for the role | Always (default 30 s, auto `LIMIT`) |
| Limits what can be **read** | Yes, by grants | No: reads whatever the login can read. Use the MCP exposure list and a restricted user for sensitive data |

Best of both: connect Rowbase with a read-only user.

## Rowbase vs other MCP database servers
DBHub (Bytebase), Google's MCP Toolbox for Databases and vendor servers (Supabase, Neon and others) are headless MCP
servers. Typical setup: a connection string per database in the assistant's MCP config or a server config file.

| | Typical headless DB MCP server | Rowbase |
|---|---|---|
| Credentials | DSN in a config file or environment variable, usually including the password | Assistant config is only `rowbase mcp`; passwords stay in the OS keychain |
| Many databases | One entry or source per database | One server routes to every connection you expose |
| Read-only | Option or convention, varies by server | Forced for MCP unless you allow writes; read tools stay read-only even then |
| Writes when allowed | Usually arbitrary SQL | Only `apply_changes`: row changes by primary key, dry run first, one transaction, each change must hit exactly one row |
| What the agent ran | Server logs, if any | Shared history with source `mcp:<tool>`, visible in the app |
| A GUI for the human | Separate tool | Same connections in the web UI and the native Mac app |
| Output format | Usually JSON | TOON tables (~40% fewer tokens), plus csv/json/md |
| Engines | Often more (SQL Server, Oracle, cloud warehouses) | MySQL/MariaDB, PostgreSQL, SQLite only |
| Custom curated tools (predefined SQL as tools) | Some offer it (e.g. Toolbox) | No |

## Rowbase vs GUI clients (TablePlus, DBeaver, DataGrip, Beekeeper Studio, DbGate)

| | Established GUI clients | Rowbase |
|---|---|---|
| Maturity, engines, plugins | Years of development, many engines | Young project, three engines |
| Default mode | Read-write; safe or read-only mode is an option | Read-only by default, per connection |
| Price | From free/OSS to paid licences | Free, Apache-2.0 |
| AI assistant access to the same connections | Varies; usually a separate setup | Built in (MCP), same store and rules |
| Install | Installer or app bundle | Native Mac app, or one file for macOS/Linux/Windows with no admin rights and no Python |
| Structure editing, ER diagrams, data compare, dump/restore | Common | Not available |
| Code signing | Signed | Not yet signed (first-launch warning) |
| Schemas without foreign keys (UUID references, 1C-style) | Manual joins | Implicit references followed by value |

## When not to use Rowbase
- You need SQL Server, Oracle, ClickHouse or a cloud warehouse.
- You need schema design tools, ER diagrams, migrations or data compare.
- Your organisation requires signed binaries.
- You need team features: shared connections, roles, audit across users.

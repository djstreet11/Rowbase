# Rowbase for Claude

Ask Claude about your own databases. This plugin starts [Rowbase](https://rowbasedb.com) on your computer and lets Claude explore the schema and run queries on the connections you saved. It supports MySQL, MariaDB, PostgreSQL and SQLite, and it is read-only by default.

## Requirements

- Claude Code, or Cowork running on your computer. The plugin runs a local server, so its database tools are not available in Claude on the web.
- [uv](https://docs.astral.sh/uv/) and Python 3.10 or newer.
- At least one saved connection. Install Rowbase from [rowbasedb.com](https://rowbasedb.com), add the connection there, and the plugin will see it. Passwords stay in your system keychain; macOS may ask you once to let Python read them.

## Install in Claude Code

```
/plugin marketplace add djstreet11/Rowbase
/plugin install rowbase@rowbase
```

If you already added Rowbase with `claude mcp add`, remove that entry so its tools don't appear twice.

## Try it

- "What tables are in my shop database, and how are they related?"
- "Which ten customers placed the most orders last month? Show me the SQL."
- "This query is slow. Explain the plan and tell me which index is missing."

## What Claude can do

Claude can list connections, databases and tables, describe columns, indexes and foreign keys, search the schema, sample and count rows, run one SQL statement at a time, and read execution plans.

Every connection is read-only for Claude, even one you made writable in Rowbase, until you turn on **Allow writes** in the AI / MCP settings. Read-only means a statement check, a single statement per call, and a read-only transaction that is rolled back. For the strongest protection, also use a database account that only has read permissions. With writes on, Claude gets one extra tool that changes rows by primary key, with a preview first. You can also choose which connections Claude sees.

## What it runs, sends and stores

- **Runs:** `server.py` through `uv`. It starts the open-source `rowbase-db` package. The first start downloads that package and its dependencies from PyPI, at the versions and hashes in `uv.lock`. An SSH-tunnelled connection also starts your system's `ssh`.
- **Connects to:** only the databases and SSH hosts in your saved connections. The plugin's server sends no telemetry and does not check for updates.
- **Shares with Claude:** the schema and rows that Claude's tool calls return become part of your conversation, under the terms of your Claude plan.
- **Stores:** a local history of the statements that ran, in your Rowbase configuration folder. Query results are not stored there.

The Rowbase authors receive none of this data.

## Help

Report a problem or ask a question in [GitHub issues](https://github.com/djstreet11/Rowbase/issues). For a vulnerability, follow the [security policy](https://github.com/djstreet11/Rowbase/blob/main/SECURITY.md). The code is licensed under Apache-2.0.

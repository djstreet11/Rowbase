---
name: run-ui
description: Launch and verify the Rowbase local web UI (rowbase/server.py + rowbase/static/). Use when asked to run/open/screenshot the web UI or to verify a frontend or API change.
---

# run-ui — start the Python web UI

1. Deps: `[ -x .venv/bin/rowbase ] || (python3 -m venv .venv && .venv/bin/pip -q install -e .)`
2. Use the scratch store unless the user wants their real connections:
   `ROWBASE_HOME=$PWD/.scratch-home ROWBASE_SECRETS=file .venv/bin/rowbase ui --port 8765 --no-open` (run_in_background).
   Scratch store may need connections: see `db-query` (`rowbase add`); local MariaDB/Postgres DB `rowbase_test` is created by tests.
3. Open the printed `http://127.0.0.1:8765/?t=<token>` in the built-in browser (`preview_start` with url); the token
   (`$ROWBASE_HOME/ui-token`, 0600) becomes a cookie. Only `127.0.0.1`/`localhost` Host is accepted; API needs
   `X-Rowbase: 1` + the cookie or `X-Rowbase-Token` (`curl -H 'X-Rowbase: 1' -H "X-Rowbase-Token: $(cat .scratch-home/ui-token)" 127.0.0.1:8765/api/conns`).
4. Static files are read per request → `static/*` edits need only a reload; Python edits need a restart.
5. Verify: `get_page_text`/`read_page`, `read_console_messages` (onlyErrors), click through: connection manager, table tab,
   FK link, row drawer, console run, history. Check dark mode via `resize_window colorScheme`.
   Regression path after any `app.js` change: table → column filter → row inspector → follow an FK → console query → export
   CSV → on an RW scratch connection (`shop rw`) edit a cell, sort a console result by a header, check the SQL preview still
   targets the edited row's PK (table-tab header sort is server-side: it asks to discard staged edits and reruns with ORDER BY).
   Grid changes: results > 200 rows are windowed (`t.virt`, `virtPaint`) — check scroll position, row numbers after a deep
   scroll and render time on a wide result (`wide` scratch conn, 10 k × 70 SQLite) via `javascript_tool` + `performance.now()`;
   stub `window.confirm` in JS (the pane cannot answer dialogs). FK/ref changes: also follow a numeric-looking string key (`'00123'`). Report which steps were exercised.
6. Stop the server when done (`kill $(lsof -ti :8765)`).

Browser state: localStorage `tabs`, `activeTab`, `conn` (id), `hide:<connId>:<table>`. History: `$ROWBASE_HOME/history.jsonl`.

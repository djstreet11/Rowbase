"""Query execution: sessions + pool, read-only enforcement, auto LIMIT, value formatting, catalog helpers.

Read-only connections (the default): guard() + READ ONLY transaction + rollback, one statement per call.
Write-enabled connections skip the guard and commit, still one statement per call.
"""
import datetime
import decimal
import json
import re
import threading
import time
import uuid as uuidlib

from . import drivers, store, tunnel
from .guard import QueryError, analyze, guard

# A statement ending in its own row limit or a locking clause gets no auto LIMIT (appending one is a syntax error).
# Same pattern in native Engine.swift (ownLimit).
OWN_LIMIT = re.compile(r"(\bLIMIT\s+(\d+(\s*,\s*\d+)?|ALL)(\s+OFFSET\s+\d+(\s+ROWS?)?)?"
                       r"|\bFETCH\s+(FIRST|NEXT)\s+(\S+\s+)?ROWS?\s+(ONLY|WITH\s+TIES)"
                       r"|\bFOR\s+(NO\s+KEY\s+UPDATE|UPDATE|KEY\s+SHARE|SHARE)(\s+OF\s+[\w\s,.']+?)?(\s+(NOWAIT|SKIP\s+LOCKED))?"
                       r"|\bLOCK\s+IN\s+SHARE\s+MODE)\s*$", re.I)
BATCH = 2000  # rows per fetch from a streaming cursor
FETCH_CAP = 50_000  # rows kept for statements that already carry their own LIMIT (or SHOW/EXPLAIN/…)

# Long-running callers (web UI) reuse sessions: a new connection over VPN costs ~0.5 s, a statement ~0.05 s.
_pool, _pool_lock = {}, threading.Lock()


def _key(c):
    return c["id"], json.dumps(c, sort_keys=True)  # edited connection => new key, stale sessions never reused


def _take(key):
    with _pool_lock:
        free = _pool.get(key) or []
        return free.pop() if free else None


def _give(key, db):
    with _pool_lock:
        free = _pool.setdefault(key, [])
        if len(free) < 4:
            free.append(db)
            return
    _close(db)


def _close(db):
    try:
        db.close()
    except Exception:
        pass


def reset_pool(conn_id=None):
    with _pool_lock:
        keys = [k for k in _pool if conn_id is None or k[0] == conn_id]
        dbs = [db for k in keys for db in _pool.pop(k)]
    for db in dbs:
        _close(db)


# ---------------------------------------------------------------- formatting

def fmt_value(v, ref_style="uuid"):
    if v is None or isinstance(v, (bool, int, float, str)):
        return v
    if isinstance(v, memoryview):
        v = v.tobytes()
    if isinstance(v, (bytes, bytearray)):
        b = bytes(v)
        if len(b) == 16 and ref_style == "uuid":
            return str(uuidlib.UUID(bytes=b))
        try:
            return b.decode("utf-8")
        except UnicodeDecodeError:
            return "0x" + b.hex().upper()
    if isinstance(v, decimal.Decimal):
        return str(v)
    if isinstance(v, (dict, list)):
        return json.dumps(v, ensure_ascii=False, default=str)
    return str(v)  # dates, times, intervals, UUID, inet, …


def render(cols, rows, fmt, width=60):
    if fmt == "json":
        return json.dumps([dict(zip(cols, r)) for r in rows], ensure_ascii=False, indent=2)
    if fmt == "tsv":
        out = ["\t".join(cols)]
        out += ["\t".join("" if v is None else str(v).replace("\t", " ").replace("\n", " ") for v in r) for r in rows]
        return "\n".join(out)
    if fmt == "vertical":
        w = max((len(c) for c in cols), default=0)
        return "\n".join(f"*** row {i} ***\n" + "\n".join(f"{c.rjust(w)}: {'NULL' if v is None else v}" for c, v in zip(cols, r))
                         for i, r in enumerate(rows, 1))
    cells = [[("NULL" if v is None else str(v)).replace("\n", "\\n")[:width] for v in r] for r in rows]
    widths = [max([len(c)] + [len(r[i]) for r in cells]) for i, c in enumerate(cols)]
    line = lambda vals: "| " + " | ".join(v.ljust(widths[i]) for i, v in enumerate(vals)) + " |"
    sep = "|-" + "-|-".join("-" * w for w in widths) + "-|"
    return "\n".join([line(cols), sep] + [line(r) for r in cells])


# ---------------------------------------------------------------- execution

_TARGET = ("driver", "host", "port", "socket", "user", "ssh")


def resolve(conn):
    """conn: id/name (looked up in the store) or a dict (unsaved connection, may carry 'password')."""
    if isinstance(conn, dict):
        c = store.normalize(conn)
        c["id"] = conn.get("id") or "unsaved"
        pw = conn.get("password")
        if pw is None and conn.get("id"):
            try:
                saved = store.get(conn["id"])
                # reuse the stored password only for the same target: never send it to a host the caller picked
                if all(saved.get(k) == c.get(k) for k in _TARGET):
                    pw = store.password(saved)
            except QueryError:
                pass
        return c, pw
    c = store.get(conn)
    return c, None


def _open(c, pw, timeout):
    drv = drivers.get(c["driver"])
    if c.get("ssh") and drv.name != "sqlite":
        # connect through a local forward; the driver sees plain 127.0.0.1:<port>
        port = tunnel.open_tunnel(c["ssh"], tunnel.target_of(c, drv.port))
        c = {**{k: v for k, v in c.items() if k not in ("socket", "ssh")}, "host": "127.0.0.1", "port": port}
    try:
        return drv.connect(c, pw if pw is not None else store.password(c), timeout)
    except Exception as e:
        raise QueryError(f"Connection error: {e}")


def execute(conn, sql, limit=100, timeout=30, ref_style="uuid", pooled=False, trusted=False, fetch_cap=None, sink=None):
    """Run one statement; returns {cols, rows, truncated, elapsed, affected, count}. Raises QueryError.
    sink(cols, rows): receives formatted rows in batches instead of collecting them (export); `rows` stays empty."""
    c, pw = resolve(conn)
    drv = drivers.get(c["driver"])
    ro = c.get("readOnly", True)
    clean, first, bare = guard(sql, drv.dialect) if ro and not trusted else analyze(sql, drv.dialect)
    if not clean:
        raise QueryError("Empty query.")
    key = _key(c)
    db = _take(key) if pooled else None
    for attempt in (0, 1):
        try:
            if db is None:
                db = _open(c, pw, timeout)
            drv.begin(db, ro, timeout)
            break
        except QueryError:
            raise
        except Exception as e:  # a pooled session may have been dropped by the server: retry once with a new one
            if db is not None:
                _close(db)
            db = None
            if attempt:
                raise QueryError(f"Connection error: {e}")
    if getattr(db, "rb_ansi", False):  # MySQL session with ANSI_QUOTES: "…" is an identifier, re-scan accordingly
        try:
            clean, first, bare = guard(sql, drv.dialect, ansi=True) if ro and not trusted else analyze(sql, drv.dialect, ansi=True)
        except QueryError:
            db.rollback()
            _give(key, db) if pooled else _close(db)
            raise
    limited = (first == "SELECT" or (first == "WITH" and ro)) and not OWN_LIMIT.search(bare)
    if limited:
        clean = f"{clean}\nLIMIT {int(limit) + 1}"
    cap = int(limit) if limited else int(fetch_cap or FETCH_CAP)
    stream = first == "SELECT" and not re.search(r"\bINTO\b", bare, re.I)  # PG cannot DECLARE a SELECT … INTO
    healthy, ok, cur, rows, truncated = True, False, None, [], False
    try:
        started = time.monotonic()
        try:
            cur = drv.run(db, clean, stream=stream)
            desc = cur.description
            affected = None if desc else cur.rowcount
            n = 0
            while desc and not truncated:  # read in batches, format as we go: memory ~ cap formatted rows, not the result
                batch = cur.fetchmany(min(BATCH, cap + 1 - n))
                if not batch:
                    break
                truncated = n + len(batch) > cap
                batch = [[fmt_value(v, ref_style) for v in r] for r in batch[:cap - n]]
                n += len(batch)
                if sink:
                    sink(cols_of(desc), batch)
                else:
                    rows.extend(batch)
            if truncated and getattr(cur, "rb_stream", False) and ro and hasattr(drv, "abandon"):
                drv.abandon(cur)  # unbuffered rest of a huge result (MySQL): drop the connection instead of draining it
                healthy = False
        except Exception as e:  # SQL errors are expected while exploring; report them plainly
            healthy = drv.alive(db)
            msg = str(e).strip()
            if "interrupted" in msg.lower() or "timeout" in msg.lower() or "max_execution_time" in msg.lower():
                msg += f" (timeout {timeout}s)"
            raise QueryError(f"SQL error: {msg}")
        elapsed = time.monotonic() - started
        cols = cols_of(desc) if desc else []
        ok = True
    finally:
        try:
            if healthy:
                if hasattr(cur, "close"):
                    cur.close()  # MySQL SSCursor drains its rest here; the PG stream frees its FETCH statements
                db.commit() if ok and not ro else db.rollback()
        except Exception:
            healthy = False
        if pooled and healthy and drv.alive(db):
            _give(key, db)
        else:
            _close(db)
    return {"cols": cols, "rows": rows, "truncated": truncated, "elapsed": elapsed, "affected": affected,
            "count": n if desc else 0}


def cols_of(desc):
    return [d[0] for d in desc]


def _meta(conn, sql, pooled=True):
    return execute(conn, sql, limit=FETCH_CAP, timeout=60, pooled=pooled, trusted=True)["rows"]


# ---------------------------------------------------------------- catalog

def dialect(conn):
    return drivers.get(resolve(conn)[0]["driver"])


def ping(conn):
    drv = dialect(conn)
    r = execute(conn, drv.version_sql(), limit=1, timeout=10, trusted=True)
    return {"version": r["rows"][0][0], "elapsed": r["elapsed"]}


SYSTEM_DATABASES = {"information_schema", "mysql", "performance_schema", "sys", "postgres"}


def databases(conn, pooled=True):
    """{databases: [...user dbs, ...system dbs], current: name|None} — empty list for SQLite."""
    drv = dialect(conn)
    sql = drv.databases_sql()
    names = [r[0] for r in _meta(conn, sql, pooled)] if sql else []
    names.sort(key=lambda n: (n in SYSTEM_DATABASES, n))
    cur = execute(conn, drv.current_db_sql(), limit=1, timeout=10, pooled=pooled, trusted=True)["rows"]
    return {"databases": names, "current": cur[0][0] if cur else None, "system": sorted(SYSTEM_DATABASES & set(names))}


def with_database(conn, db):
    """Connection dict with a database override (pool key changes, stored password still used via id)."""
    if not db:
        return conn
    c, _ = resolve(conn)
    return {**c, "database": db}


def tables(conn, pooled=True):
    return [{"name": r[0], "rows": int(r[1]) if r[1] is not None else None, "kind": r[2]} for r in _meta(conn, dialect(conn).tables_sql(), pooled)]


def table_info(conn, table, pooled=True):
    drv = dialect(conn)
    fks = {r[0]: {"table": r[1], "column": r[2]} for r in _meta(conn, drv.fks_sql(table), pooled)}
    # MariaDB reports a NULL default as the string 'NULL' (string defaults are quoted: "'NULL'")
    nul_default = lambda v: None if drv.name == "mysql" and v == "NULL" else fmt_value(v)
    cols = [{"name": r[0], "type": r[1], "nullable": bool(r[2]), "key": r[3] or "", "default": nul_default(r[4]),
             "comment": r[5] or "", "fk": fks.get(r[0])} for r in _meta(conn, drv.columns_sql(table), pooled)]
    if not cols:
        raise QueryError(f"Table '{table}' not found.")
    return {"name": table, "quoted": drv.ident(table), "driver": drv.name, "columns": cols,
            "indexes": [{"name": r[0], "unique": bool(r[1]), "cols": r[2]} for r in _meta(conn, drv.indexes_sql(table), pooled)],
            "referencedBy": [{"table": r[0], "column": r[1], "refColumn": r[2]} for r in _meta(conn, drv.refby_sql(table), pooled)]}

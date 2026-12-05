"""Engine/store/server tests against real databases.

SQLite always runs. Postgres/MySQL run when reachable; override with ROWBASE_TEST_PG / ROWBASE_TEST_MYSQL URLs
(default: local unix sockets, current user, database rowbase_test which is dropped and recreated).
"""
import json
import os
import sqlite3
import threading
import unittest
import urllib.request

from tests import TMP  # tests/__init__.py points ROWBASE_HOME / secrets at a temp dir before any rowbase import
from rowbase import drivers, engine, server, store
from rowbase.guard import QueryError

PG_URL = os.environ.get("ROWBASE_TEST_PG", "postgres://@/rowbase_test?socket=/tmp")
MY_URL = os.environ.get("ROWBASE_TEST_MYSQL", "mysql://@/rowbase_test?socket=/tmp/mysql.sock")

SCHEMA = {
    "sqlite": ["CREATE TABLE users(id INTEGER PRIMARY KEY, name TEXT NOT NULL)",
               "CREATE TABLE orders(id INTEGER PRIMARY KEY, user_id INTEGER REFERENCES users, total REAL, note TEXT)",
               "CREATE INDEX o_u ON orders(user_id)"],
    "postgres": ["CREATE TABLE users(id serial PRIMARY KEY, name text NOT NULL)",
                 "CREATE SCHEMA crm",
                 "CREATE TABLE crm.orders(id serial PRIMARY KEY, user_id int REFERENCES users(id), total numeric(10,2), note text)",
                 "CREATE INDEX o_u ON crm.orders(user_id)"],
    "mysql": ["CREATE TABLE users(id int AUTO_INCREMENT PRIMARY KEY, name varchar(50) NOT NULL)",
              "CREATE TABLE orders(id int AUTO_INCREMENT PRIMARY KEY, user_id int, total decimal(10,2), note text, "
              "INDEX o_u (user_id), FOREIGN KEY (user_id) REFERENCES users(id))"],
}
DATA = ["INSERT INTO users(name) VALUES ('ann'), ('bob')",
        "INSERT INTO {orders}(user_id, total, note) VALUES (1, 9.5, '50% off'), (1, 3, NULL), (2, 7, 'it''s')"]


def _user():
    import getpass
    return getpass.getuser()


def recreate(driver, url):
    fields, pw = store.parse_url(url)
    fields.setdefault("user", _user())
    if driver == "postgres":
        import pg8000.native
        sock = fields.get("socket")
        kw = {"unix_sock": os.path.join(sock, ".s.PGSQL.5432") if sock and os.path.isdir(sock) else sock} if sock else \
            {"host": fields.get("host"), "port": fields.get("port") or 5432}
        admin = pg8000.native.Connection(user=fields["user"], password=pw, database="postgres", timeout=3, **kw)
        admin.run("DROP DATABASE IF EXISTS rowbase_test")
        admin.run("CREATE DATABASE rowbase_test")
        admin.close()
    elif driver == "mysql":
        import pymysql
        kw = {"unix_socket": fields["socket"]} if fields.get("socket") else {"host": fields.get("host"), "port": fields.get("port") or 3306}
        admin = pymysql.connect(user=fields["user"], password=pw or "", connect_timeout=3, **kw)
        admin.cursor().execute("DROP DATABASE IF EXISTS rowbase_test")
        admin.cursor().execute("CREATE DATABASE rowbase_test")
        admin.close()
    return fields, pw


class Base:
    """Mixin; subclasses set driver and setUpClass creates 'rw' and 'ro' connections to a fresh fixture DB."""
    driver = orders = None

    @classmethod
    def make(cls, fields, pw):
        rw = store.upsert({**fields, "name": f"{cls.driver}-rw", "readOnly": False}, pw or "")
        for sql in SCHEMA[cls.driver] + DATA:
            engine.execute(rw["id"], sql.format(orders=cls.orders))
        cls.rw = rw["id"]
        cls.ro = store.upsert({**fields, "name": f"{cls.driver}-ro"}, pw or "")["id"]

    @classmethod
    def tearDownClass(cls):
        engine.reset_pool()

    def socket_db(self):
        """Open with the default timeout, then begin with a longer one, as a pooled connection reused by MCP would."""
        c = store.get(self.ro)
        drv = drivers.DRIVERS[c["driver"]]
        db = drv.connect(c, store.password(c), 30)
        self.addCleanup(db.close)
        drv.begin(db, True, 300)
        return db

    def test_select_and_types(self):
        r = engine.execute(self.ro, f"SELECT id, total, note FROM {self.orders} ORDER BY id")
        self.assertEqual(r["cols"], ["id", "total", "note"])
        self.assertEqual(len(r["rows"]), 3)
        self.assertEqual(r["rows"][0][2], "50% off")
        self.assertIsNone(r["rows"][1][2])
        self.assertIsNone(r["affected"])

    def test_auto_limit_and_truncation(self):
        r = engine.execute(self.ro, f"SELECT * FROM {self.orders}", limit=2)
        self.assertEqual(len(r["rows"]), 2)
        self.assertTrue(r["truncated"])
        r = engine.execute(self.ro, f"SELECT * FROM {self.orders} LIMIT 1", limit=2)
        self.assertEqual(len(r["rows"]), 1)
        self.assertFalse(r["truncated"])

    def test_streaming_batches_and_pool_reuse(self):
        o = self.orders
        sql = f"SELECT a.id, b.id, c.id, d.id FROM {o} a, {o} b, {o} c, {o} d LIMIT 100"  # 81 rows, own LIMIT → fetch_cap
        saved, engine.BATCH = engine.BATCH, 7
        try:
            for _ in range(2):  # truncated stream, then the pooled connection must still work
                r = engine.execute(self.ro, sql, pooled=True, fetch_cap=20)
                self.assertEqual((len(r["rows"]), r["truncated"], r["count"]), (20, True, 20))
                self.assertEqual(engine.execute(self.ro, "SELECT COUNT(*) FROM users", pooled=True)["rows"], [[2]])
            got = []
            r = engine.execute(self.rw, sql, pooled=True, fetch_cap=1000, sink=lambda cols, rows: got.append((cols, len(rows))))
            self.assertEqual((r["rows"], r["truncated"], r["count"]), ([], False, 81))
            self.assertEqual([n for _, n in got], [7] * 11 + [4])
            self.assertEqual(len(got[0][0]), 4)
        finally:
            engine.BATCH = saved
        r = engine.execute(self.ro, f"SELECT id, note FROM {o} WHERE 1 = 0", pooled=True)
        self.assertEqual((r["cols"], r["rows"]), (["id", "note"], []))
        with self.assertRaises(QueryError):  # the streaming path keeps the driver's single-statement rule on RW too
            engine.execute(self.rw, "SELECT 1; DELETE FROM users")
        self.assertEqual(engine.execute(self.ro, "SELECT COUNT(*) FROM users")["rows"][0][0], 2)

    def test_own_limit_clauses(self):
        o = self.orders
        if self.driver == "postgres":
            for sql in (f"SELECT * FROM {o} ORDER BY id FETCH FIRST 1 ROWS ONLY", f"SELECT * FROM {o} LIMIT ALL",
                        f"SELECT * FROM {o} ORDER BY id OFFSET 1 ROWS FETCH NEXT 1 ROW ONLY"):
                self.assertFalse(engine.execute(self.ro, sql, limit=2)["truncated"], sql)
        if self.driver in ("postgres", "mysql"):
            r = engine.execute(self.rw, f"SELECT * FROM {o} WHERE id = 1 FOR UPDATE", limit=2)
            self.assertEqual(len(r["rows"]), 1)

    def test_read_only_refuses_writes(self):
        for sql in ("DELETE FROM users", "SELECT 1; DELETE FROM users", "UPDATE users SET name = 'x'"):
            with self.assertRaises(QueryError):
                engine.execute(self.ro, sql)
        self.assertEqual(engine.execute(self.ro, "SELECT COUNT(*) FROM users")["rows"][0][0], 2)

    def test_driver_single_statement_even_when_trusted(self):
        with self.assertRaises(QueryError):
            engine.execute(self.ro, "SELECT 1; SELECT 2", trusted=True)

    def test_read_write_commits(self):
        r = engine.execute(self.rw, "UPDATE users SET name = 'bobby' WHERE id = 2")
        self.assertEqual(r["affected"], 1)
        self.assertEqual(engine.execute(self.ro, "SELECT name FROM users WHERE id = 2")["rows"][0][0], "bobby")
        engine.execute(self.rw, "UPDATE users SET name = 'bob' WHERE id = 2")

    def test_pool_reuse(self):
        for _ in range(3):
            engine.execute(self.ro, "SELECT 1", pooled=True)
        self.assertTrue(any(k[0] == self.ro and v for k, v in engine._pool.items()))

    def test_catalog(self):
        names = {t["name"]: t for t in engine.tables(self.ro)}
        self.assertIn("users", names)
        self.assertIn(self.orders, names)
        info = engine.table_info(self.ro, self.orders)
        cols = {c["name"]: c for c in info["columns"]}
        self.assertEqual(cols["id"]["key"], "PRI")
        self.assertEqual(cols["user_id"]["fk"], {"table": "users", "column": "id"})
        self.assertIsNone(cols["note"]["default"])  # MariaDB reports the string 'NULL'; must be a real null
        self.assertTrue(any(i["cols"] == "user_id" for i in info["indexes"]))
        refby = engine.table_info(self.ro, "users")["referencedBy"]
        self.assertEqual(refby, [{"table": self.orders, "column": "user_id", "refColumn": "id"}])
        with self.assertRaises(QueryError):
            engine.table_info(self.ro, "nope")

    def test_query_builder_runs(self):  # rowbase/query.py output is valid SQL on every dialect and passes the RO guard
        from rowbase import query
        drv, info = engine.dialect(self.ro), engine.table_info(self.ro, self.orders)
        types = {c["name"]: c["type"] for c in info["columns"]}
        count = lambda conds, match="all": len(engine.execute(self.ro, f"SELECT id FROM {drv.ident(self.orders)} WHERE "
                                                              + query.filter_where(drv, {"match": match, "conds": conds}, types))["rows"])
        self.assertEqual(count([{"col": "note", "op": "contains", "value": "50%"}]), 1)
        self.assertEqual(count([{"col": "note", "op": "contains", "value": "IT'S"}]), 1)  # case-insensitive
        self.assertEqual(count([{"col": "note", "op": "not_contains", "value": "50%"}]), 2)  # keeps NULL
        self.assertEqual(count([{"col": "note", "op": "in", "values": ["it's", None]}]), 2)
        self.assertEqual(count([{"col": "total", "op": "between", "value": "3", "value2": "8"}]), 2)
        self.assertEqual(count([{"col": "user_id", "op": "ne", "value": "1"}, {"col": "id", "op": "contains", "value": "1"}], "any"), 2)
        self.assertEqual(count([{"col": "total", "op": "gt", "value": "5"}, {"col": "note", "op": "empty"}]), 0)
        if self.driver != "sqlite":
            self.assertEqual(count([{"col": "note", "op": "regex", "value": "^[0-9]+%"}]), 1)
        r = engine.execute(self.ro, query.values_sql(drv, self.orders, "user_id", "total > 1", "", types["user_id"]))
        self.assertEqual([list(x) for x in r["rows"]], [[1, 2], [2, 1]])
        spec = {"from": {"table": "users", "as": "u"},
                "joins": [{"type": "left", "table": self.orders, "as": "o", "on": [{"left": {"src": "o", "col": "user_id"}, "right": {"src": "u", "col": "id"}}]}],
                "columns": [{"src": "u", "col": "name"}, {"src": "o", "col": "*", "agg": "count", "as": "n"}, {"src": "o", "col": "total", "agg": "sum", "as": "s"}],
                "where": {"conds": [{"src": "u", "col": "name", "op": "starts", "value": "A"}]}, "orderBy": [{"src": "u", "col": "name"}], "limit": 10}
        r = engine.execute(self.ro, query.select_sql(drv, spec, {"o": types}))
        self.assertEqual(r["cols"], ["name", "n", "s"])
        self.assertEqual((r["rows"][0][0], int(r["rows"][0][1]), float(r["rows"][0][2])), ("ann", 2, 12.5))

    def test_ping(self):
        self.assertTrue(engine.ping(self.ro)["version"])

    def test_databases_and_switch(self):
        d = engine.databases(self.ro)
        if self.driver == "sqlite":
            self.assertEqual(d["databases"], [])
            return
        self.assertIn("rowbase_test", d["databases"])
        self.assertEqual(d["current"], "rowbase_test")
        sys_dbs = [n for n in d["databases"] if n in engine.SYSTEM_DATABASES]
        self.assertEqual(d["databases"][-len(sys_dbs):] if sys_dbs else [], sys_dbs)  # system dbs listed last
        other = "information_schema" if self.driver == "mysql" else "postgres"
        self.assertEqual(engine.databases(engine.with_database(self.ro, other))["current"], other)


class SQLiteTest(Base, unittest.TestCase):
    driver, orders = "sqlite", "orders"

    @classmethod
    def setUpClass(cls):
        path = os.path.join(TMP, "t.db")
        sqlite3.connect(path).close()
        cls.make({"driver": "sqlite", "path": path}, None)

    def test_ro_file_mode(self):
        with self.assertRaises(QueryError):  # even trusted writes fail: file opened with mode=ro
            engine.execute(self.ro, "DELETE FROM users", trusted=True)


class PostgresTest(Base, unittest.TestCase):
    driver, orders = "postgres", "crm.orders"

    @classmethod
    def setUpClass(cls):
        try:
            cls.make(*recreate("postgres", PG_URL))
        except Exception as e:
            raise unittest.SkipTest(f"Postgres not available: {e}")

    def test_ro_transaction_blocks_cte_write(self):
        with self.assertRaises(QueryError):
            engine.execute(self.ro, "WITH x AS (DELETE FROM users RETURNING *) SELECT * FROM x")

    def test_timeout(self):
        with self.assertRaises(QueryError):
            engine.execute(self.ro, "SELECT count(*) FROM generate_series(1, 100000000) a", timeout=1, trusted=True)

    def test_socket_outlives_statement_timeout(self):
        db = self.socket_db()
        self.assertGreater(db.conn._usock.gettimeout(), 300)


class MySQLTest(Base, unittest.TestCase):
    driver, orders = "mysql", "orders"

    def test_explain_analyze(self):  # MySQL 8 syntax; rewritten to ANALYZE <stmt> on MariaDB
        r = engine.execute(self.ro, "EXPLAIN ANALYZE SELECT * FROM orders WHERE id = 2")
        self.assertTrue(r["rows"])

    @classmethod
    def setUpClass(cls):
        try:
            cls.make(*recreate("mysql", MY_URL))
        except Exception as e:
            raise unittest.SkipTest(f"MySQL not available: {e}")

    def test_sql_mode(self):
        # NO_BACKSLASH_ESCAPES is stripped (guard and lit() assume escapes), also after a SET on a write connection
        engine.execute(self.rw, "SET SESSION sql_mode = 'NO_BACKSLASH_ESCAPES,ANSI_QUOTES'", pooled=True)
        mode = engine.execute(self.rw, "SELECT @@SESSION.sql_mode", pooled=True)["rows"][0][0]
        self.assertIn("ANSI_QUOTES", mode)
        self.assertNotIn("NO_BACKSLASH_ESCAPES", mode)
        self.assertEqual(engine.execute(self.rw, r"SELECT 'a\\b'", pooled=True)["rows"][0][0], "a\\b")
        # ANSI_QUOTES: "a\" is an identifier, so SLEEP is outside any literal — refused after the session reports its mode
        c = store.get(self.ro)
        db = drivers.MySQL().connect(c, store.password(c), 30)
        db.cursor().execute("SET SESSION sql_mode = 'ANSI_QUOTES'")
        engine._give(engine._key(engine.resolve(self.ro)[0]), db)
        with self.assertRaisesRegex(QueryError, "SLEEP"):
            engine.execute(self.ro, 'SELECT 1 AS "a\\", SLEEP(5) AS "b"', pooled=True)
        self.assertEqual(engine.execute(self.ro, 'SELECT "id" FROM orders ORDER BY 1', pooled=True)["rows"][0][0], 1)

    def test_socket_outlives_statement_timeout(self):
        db = self.socket_db()
        self.assertGreater(db._read_timeout, 300)
        db._sock.settimeout(db._read_timeout)  # what PyMySQL does before its next read
        self.assertGreater(db._sock.gettimeout(), 300)


class StoreTest(unittest.TestCase):
    def test_parse_url(self):
        f, pw = store.parse_url("postgresql://u%40x:p%3Ass@db.local:6432/app?sslmode=require")
        self.assertEqual(f, {"driver": "postgres", "host": "db.local", "port": 6432, "user": "u@x", "database": "app",
                             "options": {"sslmode": "require"}})
        self.assertEqual(pw, "p:ss")
        self.assertEqual(store.parse_url("sqlite:////abs/x.db")[0], {"driver": "sqlite", "path": "/abs/x.db"})
        self.assertEqual(store.parse_url("mariadb://u@h/db")[1], None)

    def test_crud_and_secrets(self):
        c = store.upsert({"name": "Tmp", "driver": "pg", "host": "h"}, "s3cret")
        self.assertTrue(c["readOnly"])
        self.assertEqual(c["driver"], "postgres")
        with open(store.CONNECTIONS) as f:
            self.assertNotIn("s3cret", f.read())
        self.assertEqual(store.password(store.get("tmp")), "s3cret")
        self.assertEqual(oct(os.stat(store.SECRETS).st_mode & 0o777), "0o600")
        self.assertFalse(os.path.exists(store.SECRETS + ".tmp"))  # written via temp file + os.replace
        store.upsert({**c, "host": "h2"})  # password None keeps it
        self.assertEqual(store.password(store.get(c["id"])), "s3cret")
        with self.assertRaises(QueryError):
            store.upsert({"name": "tmp", "driver": "mysql"})  # duplicate name
        store.delete("Tmp")
        with open(store.SECRETS) as f:
            self.assertNotIn(c["id"], json.load(f))
        with self.assertRaises(QueryError):
            store.get("Tmp")

    def test_history_trim(self):
        saved = store.HISTORY, store.HISTORY_MAX_BYTES, store.HISTORY_KEEP
        store.HISTORY, store.HISTORY_MAX_BYTES, store.HISTORY_KEEP = os.path.join(TMP, "hist-trim.jsonl"), 600, 3
        try:
            for i in range(20):
                store.history_add({"conn": "a" if i % 2 else "b", "sql": f"SELECT {i}"})
            self.assertEqual(os.stat(store.HISTORY).st_mode & 0o777, 0o600)
            self.assertLessEqual(os.path.getsize(store.HISTORY), 600)
            self.assertEqual(store.history_read(10)[0]["sql"], "SELECT 19")
            self.assertEqual([h["sql"] for h in store.history_read(10, "a")][0], "SELECT 19")
            self.assertFalse([f for f in os.listdir(TMP) if f.startswith("hist-trim") and f.endswith(".tmp")])
        finally:
            store.HISTORY, store.HISTORY_MAX_BYTES, store.HISTORY_KEEP = saved

    def test_history_vectors(self):  # same file as HistoryTests.swift
        with open(os.path.join(os.path.dirname(__file__), "history_vectors.json"), encoding="utf-8") as f:
            v = json.load(f)
        self.assertEqual((store.HISTORY_MAX_BYTES, store.HISTORY_KEEP), (v["maxBytes"], v["keep"]))
        saved, store.HISTORY = store.HISTORY, os.path.join(TMP, "hist-vectors.jsonl")
        try:
            with open(store.HISTORY, "w", encoding="utf-8") as f:
                f.write("\n".join(v["lines"]) + "\n")
            for r in v["reads"]:
                got = store.history_read(r["limit"], r["conn"])
                self.assertEqual([{k: h.get(k) for k in e} for h, e in zip(got, r["expect"])], r["expect"])
                self.assertEqual(len(got), len(r["expect"]))
        finally:
            store.HISTORY = saved


class ServerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        path = os.path.join(TMP, "s.db")
        db = sqlite3.connect(path)
        db.execute("CREATE TABLE t(id INTEGER PRIMARY KEY, v TEXT)")
        db.execute("INSERT INTO t(v) VALUES ('a')")
        db.commit()
        cls.cid = store.upsert({"name": "srv", "driver": "sqlite", "path": path})["id"]
        cls.srv = server.make_server(0)
        cls.url = f"http://127.0.0.1:{cls.srv.server_address[1]}"
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()

    def call(self, path, body=None, headers=None):
        h = {"X-Rowbase": "1", "X-Rowbase-Token": server.ui_token(), **(headers or {})}
        req = urllib.request.Request(self.url + path, data=json.dumps(body).encode() if body is not None else None, headers=h)
        try:
            with urllib.request.urlopen(req) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    def test_flow(self):
        self.assertIn("srv", [c["name"] for c in self.call("/api/conns")[1]])
        self.assertEqual(self.call(f"/api/tables?conn={self.cid}")[1][0]["name"], "t")
        code, r = self.call("/api/query", {"conn": self.cid, "sql": "SELECT * FROM t"})
        self.assertEqual((code, r["rows"]), (200, [[1, "a"]]))
        code, r = self.call("/api/query", {"conn": self.cid, "sql": "DELETE FROM t"})
        self.assertEqual(code, 400)
        hist = self.call(f"/api/history?conn={self.cid}")[1]
        self.assertEqual(hist[0]["connName"], "srv")
        self.assertIn("error", hist[0])

    def test_build_and_values(self):
        code, r = self.call("/api/build", {"conn": self.cid, "table": "t", "filters": {"conds": [{"col": "v", "op": "in", "values": ["a", None]}]}})
        self.assertEqual((code, r["where"]), (200, '("v" = \'a\' OR "v" IS NULL)'))
        code, r = self.call("/api/build", {"conn": self.cid, "query": {"from": {"table": "t"}, "columns": [{"col": "id", "agg": "max"}]}})
        self.assertEqual(r["sql"], 'SELECT MAX("id")\nFROM "t"')
        code, r = self.call("/api/values", {"conn": self.cid, "table": "t", "column": "v", "search": "A"})
        self.assertEqual((code, r["values"], r["truncated"]), (200, [["a", 1]], False))
        self.assertEqual(self.call("/api/build", {"conn": self.cid, "query": {"from": {}}})[0], 400)

    def export(self, sql, fmt="csv", **kw):
        req = urllib.request.Request(self.url + "/api/export", headers={"X-Rowbase": "1", "X-Rowbase-Token": server.ui_token()},
                                     data=json.dumps({"conn": self.cid, "sql": sql, "format": fmt, "table": "t", **kw}).encode())
        with urllib.request.urlopen(req) as r:
            return r.headers, r.read().decode()

    def test_export(self):
        h, body = self.export("SELECT * FROM t")
        self.assertEqual(h["Content-Disposition"], 'attachment; filename="t.csv"')
        self.assertEqual((body, h["X-Rowbase-Rows-Truncated"], h["Content-Length"]), ("id,v\r\n1,a\r\n", "0", str(len(body))))
        self.assertEqual(self.export("SELECT * FROM t WHERE 0", "json")[1], "[]\n")
        self.assertEqual(self.export("SELECT * FROM t WHERE 0")[1], "id,v\r\n")  # header row even without rows
        h, body = self.export("SELECT 1 AS n UNION ALL SELECT 2 UNION ALL SELECT 3", limit=2)
        self.assertEqual((body, h["X-Rowbase-Rows-Truncated"]), ("n\r\n1\r\n2\r\n", "1"))
        code, err = self.call("/api/export", {"conn": self.cid, "sql": "DELETE FROM t", "format": "csv"})
        self.assertEqual(code, 400)  # read-only guard applies to exports too

    def test_security(self):
        self.assertEqual(self.call("/api/conns", headers={"X-Rowbase": "0"})[0], 403)
        self.assertEqual(self.call("/api/conns", headers={"Host": "evil.example"})[0], 403)
        self.assertEqual(self.call("/api/conns", headers={"X-Rowbase-Token": "wrong"})[0], 403)
        self.assertEqual(self.call("/api/conns/save", {"conn": {"name": "z", "driver": "sqlite", "path": "/x.db"}},
                                   headers={"X-Rowbase-Token": ""})[0], 403)
        opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor())  # URL token → cookie → API works
        with opener.open(f"{self.url}/?t={server.ui_token()}") as r:
            self.assertEqual(r.status, 200)
        with opener.open(urllib.request.Request(self.url + "/api/conns", headers={"X-Rowbase": "1"})) as r:
            self.assertEqual(r.status, 200)
        with self.assertRaises(urllib.error.HTTPError) as e:
            urllib.request.urlopen(self.url + "/?t=wrong")
        self.assertEqual(e.exception.code, 403)
        self.assertEqual(oct(os.stat(os.path.join(store.HOME, "ui-token")).st_mode & 0o777), "0o600")

    def test_password_not_reused_for_other_host(self):
        c = store.upsert({"name": "pwreuse", "driver": "mysql", "host": "db.example", "user": "u", "database": "d"}, "s3cret")
        same = {k: c[k] for k in ("id", "name", "driver", "host", "user", "database")}
        self.assertEqual(engine.resolve(same)[1], "s3cret")
        for change in ({"host": "evil.example"}, {"port": 3307}, {"user": "root"}, {"socket": "/tmp/x.sock"},
                       {"ssh": {"host": "jump"}}):
            self.assertIsNone(engine.resolve({**same, **change})[1], change)
        self.assertEqual(engine.resolve({**same, "host": "evil.example", "password": "typed"})[1], "typed")
        store.delete(c["id"])

    def test_conn_save_test_delete(self):
        code, c = self.call("/api/conns/save", {"conn": {"name": "x", "driver": "sqlite", "path": os.path.join(TMP, "s.db")}, "password": None})
        self.assertEqual(code, 200)
        self.assertIn("SQLite", self.call("/api/conns/test", {"id": c["id"]})[1]["version"])
        self.assertEqual(self.call("/api/conns/test", {"conn": {"name": "y", "driver": "sqlite", "path": "/nope.db"}})[0], 400)
        self.assertEqual(self.call("/api/conns/delete", {"id": c["id"]})[0], 200)


if __name__ == "__main__":
    unittest.main()


class SSHTunnelTest(unittest.TestCase):
    """Tunnel plumbing end-to-end with tests/fixtures/fake_ssh.py standing in for ssh (no sshd needed)."""

    @classmethod
    def setUpClass(cls):
        cls.log = os.path.join(TMP, "ssh.log")
        os.environ["ROWBASE_SSH"] = os.path.join(os.path.dirname(__file__), "fixtures", "fake_ssh.py")
        os.environ["FAKE_SSH_LOG"] = cls.log
        try:
            import pg8000.native
            pg8000.native.Connection(user=_user(), host="127.0.0.1", database="postgres", timeout=2).close()
        except Exception as e:
            raise unittest.SkipTest(f"Postgres TCP not available: {e}")

    @classmethod
    def tearDownClass(cls):
        from rowbase import tunnel
        tunnel.close_all()
        os.environ.pop("ROWBASE_SSH", None)

    def test_query_through_tunnel(self):
        c = store.upsert({"name": "via-ssh", "driver": "postgres", "host": "127.0.0.1", "port": 5432, "database": "postgres",
                          "ssh": {"host": "bastion.example", "user": "deploy", "port": "2222", "identityFile": "~/.ssh/k"}})
        self.assertEqual(c["ssh"], {"host": "bastion.example", "user": "deploy", "port": 2222, "identityFile": "~/.ssh/k"})
        r = engine.execute(c["id"], "SELECT inet_server_port()")
        self.assertEqual(r["rows"][0][0], 5432)
        with open(self.log) as f:
            argv = f.read()
        self.assertIn("-p 2222", argv)
        self.assertIn("deploy@bastion.example", argv)
        self.assertIn(":127.0.0.1:5432", argv)
        self.assertIn(os.path.expanduser("~/.ssh/k"), argv)
        self.assertIn("BatchMode=yes", argv)

    def test_concurrent_first_use_spawns_one_ssh(self):
        from concurrent.futures import ThreadPoolExecutor
        from rowbase import tunnel
        ssh = {"host": "race.example"}
        with ThreadPoolExecutor(5) as ex:
            ports = set(ex.map(lambda _: tunnel.open_tunnel(ssh, "127.0.0.1:5432"), range(5)))
        with open(self.log) as f:
            spawned = sum("race.example" in line for line in f)
        self.assertEqual((len(ports), spawned), (1, 1))

    def test_tunnel_failure_is_reported(self):
        c = store.upsert({"name": "bad-ssh", "driver": "postgres", "host": "db", "ssh": {"host": "fail.example"}})
        with self.assertRaises(QueryError) as e:
            engine.execute(c["id"], "SELECT 1")
        self.assertIn("Could not resolve hostname", str(e.exception))

    def test_url_and_validation(self):
        f, _ = store.parse_url("mysql://u@db.internal/app?ssh=deploy@bastion:2222")
        self.assertEqual(f["ssh"], {"host": "bastion", "port": 2222, "user": "deploy"})
        with self.assertRaises(QueryError):
            store.normalize({"name": "x", "driver": "mysql", "ssh": {"user": "a"}})
        self.assertNotIn("ssh", store.normalize({"name": "x", "driver": "sqlite", "path": "/a", "ssh": {"host": "h"}}))


class EditTest(unittest.TestCase):
    """Row editing contract (rowbase/edit.py) on SQLite, Postgres and MySQL with their own fresh fixtures."""

    def fixture(self, driver, orders):
        if driver == "sqlite":
            path = os.path.join(TMP, "edit.db")
            if os.path.exists(path):
                os.remove(path)
            sqlite3.connect(path).close()
            fields, pw = {"driver": "sqlite", "path": path}, None
        else:
            try:
                fields, pw = recreate(driver, PG_URL if driver == "postgres" else MY_URL)
            except Exception as e:
                self.skipTest(f"{driver} not available: {e}")
        rw = store.upsert({**fields, "name": f"edit-{driver}-rw", "readOnly": False}, pw or "")["id"]
        for sql in SCHEMA[driver] + DATA:
            engine.execute(rw, sql.format(orders=orders))
        ro = store.upsert({**fields, "name": f"edit-{driver}-ro"}, pw or "")["id"]
        return rw, ro

    def run_on(self, driver, t):
        from rowbase import edit
        rw, ro = self.fixture(driver, t)
        q = engine.dialect(ro).ident(t)
        # dry run returns SQL without touching data
        r = edit.apply(rw, t, [{"op": "update", "key": {"id": "1"}, "set": {"note": "edited", "total": None}}], dry_run=True)
        self.assertEqual(len(r["statements"]), 1)
        self.assertIn("UPDATE", r["statements"][0])
        self.assertEqual(engine.execute(ro, f"SELECT note FROM {q} WHERE id = 1")["rows"][0][0], "50% off")
        # atomic batch: insert + update + update-to-same-value + delete
        r = edit.apply(rw, t, [{"op": "insert", "values": {"user_id": "2", "total": "1.5", "note": "new"}},
                               {"op": "update", "key": {"id": "1"}, "set": {"note": "it's \\ edited"}},
                               {"op": "update", "key": {"id": "2"}, "set": {"total": "3"}},
                               {"op": "delete", "key": {"id": "3"}}])
        self.assertEqual(r["affected"], [1, 1, 1, 1])
        rows = {int(row[0]): row[1] for row in engine.execute(ro, f"SELECT id, note FROM {q} ORDER BY id")["rows"]}
        self.assertEqual(rows[1], "it's \\ edited")
        self.assertNotIn(3, rows)
        self.assertIn("new", rows.values())
        # update to the current value (MySQL reports 0 rows → re-check) where the value contains " WHERE "
        tricky = {"op": "update", "key": {"id": "2"}, "set": {"note": "a WHERE 1=1 -- "}}
        self.assertEqual(edit.apply(rw, t, [tricky])["affected"], [1])
        self.assertEqual(edit.apply(rw, t, [tricky])["affected"], [1])
        # a missing row rolls back the whole batch
        with self.assertRaises(QueryError):
            edit.apply(rw, t, [{"op": "update", "key": {"id": "1"}, "set": {"note": "rolled back"}},
                               {"op": "delete", "key": {"id": "999"}}])
        self.assertEqual(engine.execute(ro, f"SELECT note FROM {q} WHERE id = 1")["rows"][0][0], "it's \\ edited")
        # validation
        for bad in ([{"op": "update", "key": {"user_id": "1"}, "set": {"note": "x"}}],      # not the PK
                    [{"op": "update", "key": {"id": "1"}, "set": {"nope": "x"}}],          # unknown column
                    [{"op": "update", "key": {"id": "1"}, "set": {"note; DROP": "x"}}],    # injection via name
                    [{"op": "drop"}]):
            with self.assertRaises(QueryError):
                edit.apply(rw, t, bad)
        with self.assertRaises(QueryError):
            edit.apply(ro, t, [{"op": "delete", "key": {"id": "1"}}])                     # read-only connection
        engine.reset_pool()

    def test_sqlite(self):
        self.run_on("sqlite", "orders")

    def test_postgres(self):
        self.run_on("postgres", "crm.orders")

    def test_mysql(self):
        self.run_on("mysql", "orders")


class TLSTest(unittest.TestCase):
    """TLS option parsing (shared vectors) and the PostgreSQL TLS paths against the local server over TCP (TLS off)."""

    def test_vectors(self):
        from rowbase import drivers
        with open(os.path.join(os.path.dirname(__file__), "tls_vectors.json")) as f:
            for v in json.load(f)["cases"]:
                c = {"driver": v["driver"], "options": v["options"], "socket": v.get("socket")}
                if v["expect"] is None:
                    with self.assertRaises(QueryError, msg=v):
                        drivers.tls(c)
                else:
                    self.assertEqual(list(drivers.tls(c)), v["expect"], v)

    def test_mysql_kwargs(self):
        import ssl
        from rowbase.drivers import MySQL
        self.assertEqual(MySQL.tls_kwargs("disable", None), {"ssl_disabled": True})
        self.assertEqual(MySQL.tls_kwargs("prefer", None), {})          # PyMySQL: TLS when the server offers it
        req, ca, full = (MySQL.tls_kwargs(m, None)["ssl"] for m in ("require", "verify-ca", "verify-full"))
        self.assertEqual((req.verify_mode, req.check_hostname), (ssl.CERT_NONE, False))
        self.assertEqual((ca.verify_mode, ca.check_hostname), (ssl.CERT_REQUIRED, False))
        self.assertEqual((full.verify_mode, full.check_hostname), (ssl.CERT_REQUIRED, True))

    def test_postgres_tcp(self):
        from rowbase import drivers
        pg = drivers.get("postgres")
        c = lambda mode: {"driver": "postgres", "host": "127.0.0.1", "port": 5432, "database": "postgres", "user": _user(),
                          "options": {"sslmode": mode}}
        try:
            pg.connect(c("disable"), None, 10).conn.close()
        except Exception as e:
            raise unittest.SkipTest(f"Postgres over TCP not available: {e}")
        pg.connect(c("prefer"), None, 10).conn.close()      # server without TLS → plain fallback
        with self.assertRaises(Exception) as e:
            pg.connect(c("require"), None, 10)
        self.assertIn("ssl", str(e.exception).lower())

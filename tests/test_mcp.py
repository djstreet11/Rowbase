"""MCP server end to end: a real `python -m rowbase mcp` subprocess speaking JSON-RPC over stdio."""
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class MCPTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.home = tempfile.mkdtemp(prefix="rowbase-mcp-")
        cls.env = {**os.environ, "ROWBASE_HOME": cls.home, "ROWBASE_SECRETS": "file", "PYTHONPATH": ROOT}
        db = os.path.join(cls.home, "shop.db")
        con = sqlite3.connect(db)
        con.executescript("""CREATE TABLE customers(id INTEGER PRIMARY KEY, name TEXT);
            CREATE TABLE invoices(id INTEGER PRIMARY KEY, customer_id INTEGER REFERENCES customers, total REAL, note TEXT);
            INSERT INTO customers VALUES (1, 'Smith, Bob'), (2, 'ann');
            INSERT INTO invoices VALUES (1, 1, 9.5, 'paid'), (2, 2, 3, NULL);""")
        con.close()
        run = lambda *a: subprocess.run([sys.executable, "-m", "rowbase", *a], env=cls.env, capture_output=True, text=True, check=True)
        run("add", "shop", f"sqlite:///{db}", "--rw")      # write-enabled connection…
        run("add", "hidden", f"sqlite:///{db}")

    def session(self, msgs, settings=None):
        if settings is not None:
            with open(os.path.join(self.home, "settings.json"), "w") as f:
                json.dump({"mcp": settings}, f)
        init = [{"jsonrpc": "2.0", "id": 0, "method": "initialize", "params": {"protocolVersion": "2025-06-18", "capabilities": {},
                 "clientInfo": {"name": "test", "version": "1"}}}, {"jsonrpc": "2.0", "method": "notifications/initialized"}]
        reqs = init + [{"jsonrpc": "2.0", "id": i + 1, **m} for i, m in enumerate(msgs)]
        p = subprocess.run([sys.executable, "-m", "rowbase", "mcp"], env=self.env, capture_output=True, text=True,
                           input="\n".join(json.dumps(r) for r in reqs) + "\n", timeout=60)
        out = [json.loads(l) for l in p.stdout.splitlines()]  # stdout must contain ONLY protocol messages
        self.assertEqual(out[0]["result"]["serverInfo"]["name"], "rowbase")
        return out[1:]

    def call(self, name, **args):
        return {"method": "tools/call", "params": {"name": name, "arguments": args}}

    def text(self, r):
        return r["result"]["content"][0]["text"]

    def test_read_only_by_default(self):
        tools, conns, q, bad, desc, search = self.session([
            {"method": "tools/list"}, self.call("connections"),
            self.call("query", connection="shop", sql="SELECT c.name, i.total FROM invoices i JOIN customers c ON c.id = i.customer_id ORDER BY i.id"),
            self.call("query", connection="shop", sql="DELETE FROM invoices"),
            self.call("describe", connection="shop", table="invoices"),
            self.call("search_schema", connection="shop", text="custom")], settings={"connections": ["shop"]})
        names = [t["name"] for t in tools["result"]["tools"]]
        self.assertIn("guide", names)
        self.assertNotIn("apply_changes", names)                       # writes disabled → no write tool
        self.assertIn("shop,sqlite,null,read-only", self.text(conns))       # RW connection forced read-only for MCP
        self.assertNotIn("hidden", self.text(conns))                    # not exposed
        self.assertTrue(self.text(q).startswith('rows[2]{name,total}:\n  "Smith, Bob",9.5\n  ann,3'))
        self.assertTrue(bad["result"]["isError"])
        self.assertIn("customer_id,INTEGER,yes,null,null,customers.id", self.text(desc))
        self.assertIn("customers,name,TEXT", self.text(search))

    def test_tool_definitions_quality(self):
        """Guards the TDQS-driven definitions: title, return shape, routing hints, documented params, truthful hints."""
        (ro,) = self.session([{"method": "tools/list"}], settings={"allowWrites": False})
        (rw,) = self.session([{"method": "tools/list"}], settings={"allowWrites": True})
        for t in rw["result"]["tools"]:
            with self.subTest(tool=t["name"]):
                self.assertTrue(t.get("title"))
                self.assertIn("Returns", t["description"])
                for name, prop in t["inputSchema"]["properties"].items():
                    self.assertTrue(prop.get("description"), f"{t['name']}.{name} lacks a description")
        by = lambda r: {t["name"]: t for t in r["result"]["tools"]}
        self.assertTrue(by(ro)["query"]["annotations"]["readOnlyHint"])
        for name in ("query", "sample", "count", "explain"):  # read tools stay read-only even with writes allowed
            self.assertTrue(by(rw)[name]["annotations"]["readOnlyHint"])
        for name in ("sample", "count", "search_schema", "tables", "explain"):
            self.assertIn("instead", by(ro)[name]["description"], f"{name} should route to its alternative")

    def test_writes_when_allowed(self):
        tools, dry, real, check = self.session([
            {"method": "tools/list"},
            self.call("apply_changes", connection="shop", table="invoices", changes=[{"op": "update", "key": {"id": "2"}, "set": {"note": "due"}}]),
            self.call("apply_changes", connection="shop", table="invoices", dry_run=False,
                      changes=[{"op": "update", "key": {"id": "2"}, "set": {"note": "due"}}]),
            self.call("query", connection="shop", sql="SELECT note FROM invoices WHERE id = 2", format="json")],
            settings={"allowWrites": True})
        self.assertIn("apply_changes", [t["name"] for t in tools["result"]["tools"]])
        self.assertIn("dry_run: true", self.text(dry))
        self.assertIn("affected[1]: 1", self.text(real))
        self.assertIn('"note": "due"', self.text(check))

    def test_read_tools_stay_read_only_when_writes_allowed(self):
        q, ex, sm, cnt, check = self.session([
            self.call("query", connection="shop", sql="DELETE FROM invoices"),
            self.call("explain", connection="shop", sql="DELETE FROM invoices", analyze=True),
            self.call("sample", connection="shop", table="invoices", where="1=1; DELETE FROM invoices"),
            self.call("count", connection="shop", table="invoices", where="id IN (SELECT load_extension('x'))"),
            self.call("count", connection="shop", table="invoices")], settings={"allowWrites": True})
        for r in (q, sm, cnt):
            self.assertTrue(r["result"].get("isError"), r)
        self.assertEqual(self.text(check), "count: 2")  # explain on SQLite only plans; nothing was deleted

    def test_calls_recorded_in_history(self):
        path = os.path.join(self.home, "history.jsonl")
        if os.path.exists(path):
            os.remove(path)
        ch = [{"op": "update", "key": {"id": "1"}, "set": {"note": "paid"}}]
        self.session([
            self.call("query", connection="shop", sql="SELECT 1"),
            self.call("query", connection="shop", sql="DELETE FROM invoices"),
            self.call("sample", connection="shop", table="invoices"),
            self.call("count", connection="shop", table="invoices"),
            self.call("explain", connection="shop", sql="SELECT * FROM invoices"),
            self.call("describe", connection="shop", table="invoices"),          # catalog read: not a user statement
            self.call("apply_changes", connection="shop", table="invoices", changes=ch),  # dry run: nothing executed
            self.call("apply_changes", connection="shop", table="invoices", changes=ch, dry_run=False)],
            settings={"allowWrites": True})
        self.assertEqual(os.stat(path).st_mode & 0o777, 0o600)
        with open(path) as f:
            h = [json.loads(l) for l in f]
        self.assertEqual([e["source"] for e in h], ["mcp:query", "mcp:query", "mcp:sample", "mcp:count", "mcp:explain", "mcp:apply_changes"])
        self.assertEqual({e["connName"] for e in h}, {"shop"})
        self.assertEqual(h[0]["rows"], 1)
        self.assertIn("error", h[1])
        self.assertTrue(h[4]["sql"].startswith("EXPLAIN QUERY PLAN "))
        self.assertTrue(h[5]["sql"].startswith("UPDATE ") and h[5]["affected"] == 1)

    def test_guide_resources_prompts_minimal(self):
        tools, guide, res, prompt = self.session([
            {"method": "tools/list"}, {"method": "resources/read", "params": {"uri": "rowbase://guide"}},
            {"method": "resources/list"}, {"method": "prompts/get", "params": {"name": "setup"}}], settings={"toolset": "minimal"})
        self.assertEqual(sorted(t["name"] for t in tools["result"]["tools"]), ["connections", "describe", "guide", "query", "tables"])
        self.assertIn("Safety model", guide["result"]["contents"][0]["text"])
        self.assertIn("rowbase://schema/shop", [r["uri"] for r in res["result"]["resources"]])
        self.assertIn("rowbase-db", prompt["result"]["messages"][0]["content"]["text"])

    def test_print_config(self):
        out = subprocess.run([sys.executable, "-m", "rowbase", "mcp", "--print-config"], env=self.env, capture_output=True, text=True).stdout
        self.assertIn("claude mcp add rowbase --", out)
        self.assertIn('"mcpServers"', out)
        js = subprocess.run([sys.executable, "-m", "rowbase", "mcp", "--print-config", "--json"], env=self.env, capture_output=True, text=True).stdout
        self.assertIn("rowbase-db", json.loads(js)["prompt"])


class MCPCacheTest(unittest.TestCase):
    """In-process: catalog reads are cached, the schema resource is capped."""

    def test_describe_cache_and_schema_cap(self):
        from tests import TMP
        from rowbase import engine, mcp, store
        db = os.path.join(TMP, "mcp-cache.db")
        con = sqlite3.connect(db)
        con.executescript("CREATE TABLE IF NOT EXISTS a(id INTEGER PRIMARY KEY, x TEXT, y TEXT);")
        con.close()
        store.upsert({"name": "mcp-cache", "driver": "sqlite", "path": db}, "")
        store.save_settings({"mcp": {"connections": "*"}})
        calls, real = [], engine.execute
        engine.execute = lambda *a, **k: calls.append(a[1]) or real(*a, **k)
        try:
            first = mcp.t_describe({"connection": "mcp-cache", "table": "a"})
            cold = len(calls)
            self.assertEqual(mcp.t_describe({"connection": "mcp-cache", "table": "a"}), first)
            self.assertGreater(cold, 0)
            self.assertLessEqual(len(calls) - cold, 2)               # warm path: ≤ 2 statements (here 0)
            old, mcp.SCHEMA_CAP = mcp.SCHEMA_CAP, 2
            try:
                text, _ = mcp.read_resource("rowbase://schema/mcp-cache")
            finally:
                mcp.SCHEMA_CAP = old
        finally:
            engine.execute = real
            mcp._cache.clear()
            engine.reset_pool()
        self.assertIn("columns[2]", text)
        self.assertIn("truncated: true", text)


if __name__ == "__main__":
    unittest.main()

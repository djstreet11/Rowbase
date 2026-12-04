"""Result export formats — byte-identical with the native app (vectors: tests/export_vectors.json).

csv (RFC 4180, CRLF, NULL = empty), tsv (tabs/newlines in values -> space), json (array of objects),
md (GitHub table, | escaped, newlines -> space), sql (one INSERT per row, values as quoted literals, NULL).
"""
import json

FORMATS = {"csv": "text/csv", "tsv": "text/tab-separated-values", "json": "application/json", "md": "text/markdown",
           "sql": "application/sql"}


def _s(v):
    return "" if v is None else str(v)


def render(cols, rows, fmt, table=None, drv=None):
    w = Writer(cols, fmt, table, drv)
    return w.head() + w.rows(rows) + w.tail()


class Writer:
    """Streaming form of render(): head() + rows(batch)… + tail() is byte-identical to render() over all rows."""

    def __init__(self, cols, fmt, table=None, drv=None):
        if fmt not in FORMATS:
            raise ValueError(f"Unknown export format '{fmt}' (use {', '.join(FORMATS)})")
        if fmt == "sql" and (not table or not drv):
            raise ValueError("SQL export needs a table name")
        self.cols, self.fmt, self.table, self.drv, self.n = cols, fmt, table, drv, 0

    def head(self):
        f, cols = self.fmt, self.cols
        if f == "csv":
            return self.rows([cols], count=False)
        if f == "tsv":
            return self.rows([cols], count=False)
        if f == "md":
            return "| " + " | ".join(self._md(c) for c in cols) + " |\n|" + "|".join("---" for _ in cols) + "|\n"
        if f == "json":
            return "["
        return ""

    def rows(self, rows, count=True):
        f, out = self.fmt, ""
        if f == "csv":
            out = "".join(",".join(_csv(v) for v in r) + "\r\n" for r in rows)
        elif f == "tsv":
            out = "".join("\t".join(_s(v).replace("\t", " ").replace("\r", " ").replace("\n", " ") for v in r) + "\n" for r in rows)
        elif f == "md":
            out = "".join("| " + " | ".join(self._md(v) for v in r) + " |\n" for r in rows)
        elif f == "json":
            parts = []
            for i, r in enumerate(rows):
                obj = json.dumps(dict(zip(self.cols, r)), ensure_ascii=False, indent=2).replace("\n", "\n  ")
                parts.append(("," if self.n + i else "") + "\n  " + obj)
            out = "".join(parts)
        elif f == "sql":
            drv = self.drv
            col = drv.ident if drv.name != "postgres" else (lambda n: '"' + n.replace('"', '""') + '"')
            head = f"INSERT INTO {drv.ident(self.table)} (" + ", ".join(col(c) for c in self.cols) + ") VALUES ("
            out = "".join(head + ", ".join("NULL" if v is None else drv.lit(str(v)) for v in r) + ");\n" for r in rows)
        if count:
            self.n += len(rows)
        return out

    def tail(self):
        return ("\n]\n" if self.n else "]\n") if self.fmt == "json" else ""

    @staticmethod
    def _md(v):
        return "NULL" if v is None else str(v).replace("|", "\\|").replace("\r", " ").replace("\n", " ")


def _csv(v):
    s = _s(v)
    return '"' + s.replace('"', '""') + '"' if any(ch in s for ch in ',"\r\n') else s

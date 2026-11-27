"""Test isolation: runs before any test module (and so before any `rowbase` import, since store.HOME is read at
import time) — every test, even a single module run alone, uses a throwaway store and file-based secrets."""
import os
import tempfile

TMP = tempfile.mkdtemp(prefix="rowbase-test-")
os.environ["ROWBASE_HOME"] = TMP
os.environ["ROWBASE_SECRETS"] = "file"

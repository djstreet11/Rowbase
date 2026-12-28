"""Start the Rowbase MCP server (stdio) from the rowbase-db version pinned in uv.lock."""
from rowbase.cli import main

if __name__ == "__main__":
    main(["mcp"])

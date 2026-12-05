"""Fail when the release version strings disagree (CI + release skill). Usage: python packaging/check_versions.py [--tag vX.Y.Z]"""
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def read(rel):
    with open(os.path.join(ROOT, rel), encoding="utf-8") as f:
        return f.read()


def versions():
    server = json.loads(read("server.json"))
    return {
        "rowbase/__init__.py": re.search(r'__version__\s*=\s*"([^"]+)"', read("rowbase/__init__.py"))[1],
        "pyproject.toml": re.search(r'(?m)^version\s*=\s*"([^"]+)"', read("pyproject.toml"))[1],
        "native/VERSION": read("native/VERSION").strip(),
        "server.json version": server["version"],
        **{f"server.json packages[{i}].version": p["version"] for i, p in enumerate(server.get("packages", []))},
    }


def main(argv):
    found = versions()
    if "--tag" in argv:
        found["git tag"] = argv[argv.index("--tag") + 1].lstrip("v")
    if len(set(found.values())) != 1:
        print("Version mismatch:\n" + "\n".join(f"  {v:<10} {k}" for k, v in found.items()), file=sys.stderr)
        return 1
    print(f"versions consistent: {next(iter(found.values()))} ({len(found)} places)")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

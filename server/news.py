"""Compatibility entry point for running the PHP backend with the local PHP CLI."""

import argparse
import os
import shutil
import sys
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8090)
    args = parser.parse_args()
    php = shutil.which("php")
    if php is None:
        parser.error("PHP CLI 8.2+ is required. See server-php/README.md.")
    public = Path(__file__).resolve().parents[1] / "server-php/public"
    host = f"[{args.host}]" if ":" in args.host and not args.host.startswith("[") else args.host
    os.execv(php, [php, "-S", f"{host}:{args.port}", "-t", str(public), str(public / "api.php")])


if __name__ == "__main__":
    sys.exit(main())

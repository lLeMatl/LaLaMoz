import json
import os
import re
import sys
import tempfile
import urllib.request

from github_api import open_https
from sanitize_log import sanitize_text

run_url, sha = sys.argv[1], sys.argv[2]
# Publish only the explicitly sanitized file.  Never fall back to the raw log:
# if sanitization did not run, the safe result is "no local log", not raw input.
log_path = os.environ.get(
    "SERVER_UPDATE_LOG", os.path.join(tempfile.gettempdir(), "server-update.redacted.log")
)
try:
    text = open(log_path, encoding="utf-8", errors="replace").read()
except OSError:
    text = "(no local log)"
text = sanitize_text(text)[-12000:].replace("```", "'''")
fence = "`" * 3
body = "run: %s\ncommit: %s\n\n%s\n%s\n%s\n" % (
    run_url,
    "`" + sha + "`",
    fence,
    text,
    fence,
)

repo = os.environ.get("GITHUB_REPOSITORY", "lLeMatl/LaLaMoz")
if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repo):
    raise ValueError("invalid GitHub repository")
tok = os.environ["GH_TOKEN"]
api = "https://api.github.com/repos/" + repo


def call(method, path, payload=None):
    data = json.dumps(payload).encode() if payload is not None else None
    req = urllib.request.Request(api + path, data=data, method=method)
    req.add_header("Authorization", "Bearer " + tok)
    req.add_header("Accept", "application/vnd.github+json")
    req.add_header("Content-Type", "application/json")
    with open_https(req, timeout=20) as r:
        return json.load(r)


try:
    found = call("GET", "/issues?state=open&labels=deploy-failure&per_page=1")
    if found:
        call("POST", "/issues/%d/comments" % found[0]["number"], {"body": body})
    else:
        call(
            "POST",
            "/issues",
            {
                "title": "VPS deploy failed - server update log",
                "body": body,
                "labels": ["deploy-failure"],
            },
        )
    print("server log published as an issue")
except Exception as exc:  # noqa: BLE001 - reporting must never fail the job twice
    # urllib exceptions can contain response/request details; publish only a type.
    print("could not publish issue:", type(exc).__name__)

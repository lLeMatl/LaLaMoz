import json
import os
import sys
import urllib.request

run_url, sha = sys.argv[1], sys.argv[2]
try:
    text = open("/tmp/server-update.log", encoding="utf-8", errors="replace").read()
except OSError:
    text = "(no local log)"
text = text[-12000:].replace("```", "'''")
fence = "`" * 3
body = "run: %s\ncommit: %s\n\n%s\n%s\n%s\n" % (
    run_url,
    "`" + sha + "`",
    fence,
    text,
    fence,
)

repo = os.environ.get("GITHUB_REPOSITORY", "MrOsram/LaLaMoz")
tok = os.environ["GH_TOKEN"]
api = "https://api.github.com/repos/" + repo


def call(method, path, payload=None):
    data = json.dumps(payload).encode() if payload is not None else None
    req = urllib.request.Request(api + path, data=data, method=method)
    req.add_header("Authorization", "Bearer " + tok)
    req.add_header("Accept", "application/vnd.github+json")
    req.add_header("Content-Type", "application/json")
    with urllib.request.urlopen(req, timeout=20) as r:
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
    print("could not publish issue:", exc)

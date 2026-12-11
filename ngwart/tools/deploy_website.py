"""Put website/ online as a new version of the ngwart lambda.

    py tools/deploy_website.py "what this version changes"            saves and deploys
    py tools/deploy_website.py "what this version changes" --save     saves only

The lambda's editor key is read from GENHTTP_EDITOR_KEY -- never from a file in
this repository, which is pushed to GitHub, and anybody holding the key can
change the site. The files are zipped as the lambda names them (lambda.cs,
resources/web/...) and sent to the platform's REST API, which compiles them:
a version that does not compile is saved but never goes online, and the
answer says why.

Anything bigger than a text fix is better tried at a feature's preview first
-- see website/docs/decisions.md.
"""

from __future__ import annotations

import io
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
import zipfile

WEBSITE = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "website")
API = "https://genhttp.dev/api/v1/lambdas/{key}/versions/zip"


def pack(root: str) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for folder, dirs, files in os.walk(root):
            dirs[:] = sorted(d for d in dirs if d not in ("__pycache__", ".git"))
            for name in sorted(files):
                path = os.path.join(folder, name)
                archive.write(path, os.path.relpath(path, root).replace(os.sep, "/"))
    return buffer.getvalue()


def main(argv: list[str]) -> int:
    key = os.environ.get("GENHTTP_EDITOR_KEY", "").strip()
    if len(argv) < 2 or not key:
        print(__doc__)
        return 2
    change, deploy = argv[1], "--save" not in argv[2:]

    body = pack(WEBSITE)
    query = urllib.parse.urlencode({"deploy": str(deploy).lower(), "change": change})
    request = urllib.request.Request(API.format(key=key) + "?" + query, data=body, method="POST",
                                     headers={"Content-Type": "application/zip"})
    try:
        with urllib.request.urlopen(request, timeout=180) as response:
            answer = json.loads(response.read())
    except urllib.error.HTTPError as error:
        print(f"refused: {error.code} {error.read().decode('utf-8', 'replace')[:2000]}")
        return 1

    deployment = answer.get("deployment") or {}
    problems = [d for d in deployment.get("diagnostics", []) if d.get("severity") != "Hidden"]
    print(f"version {answer.get('version')} saved ({len(body)} bytes)"
          + (", online" if deployment.get("success") else ", NOT online" if deploy else ""))
    for d in problems:
        print(f"  {d.get('severity')} {d.get('id')}: {d.get('message')}")
    return 0 if deployment.get("success") or not deploy else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))

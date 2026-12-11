"""Put website/ online as a new version of the ngwart lambda.

    py tools/deploy_website.py "what this version changes"            saves and deploys
    py tools/deploy_website.py "what this version changes" --save     saves only
    py tools/deploy_website.py "what it changes" --feature <id>       into a feature, online at its preview

products.json is written from the product tables first (tools/website_data.py),
so the product pages always say what the tables do.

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
FEATURE_API = "https://genhttp.dev/api/v1/lambdas/{key}/features/{feature}/zip"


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
    feature = argv[argv.index("--feature") + 1] if "--feature" in argv[2:-1] else None

    # the product pages are only as current as products.json: write it from the
    # tables first, every time, so a deploy can never ship a stale one
    import website_data
    website_data.main()

    body = pack(WEBSITE)
    query = urllib.parse.urlencode({"deploy": str(deploy).lower(), "change": change})
    if feature:
        url, method = FEATURE_API.format(key=key, feature=feature), "PUT"
    else:
        url, method = API.format(key=key), "POST"
    request = urllib.request.Request(url + "?" + query, data=body, method=method,
                                     headers={"Content-Type": "application/zip"})
    try:
        with urllib.request.urlopen(request, timeout=180) as response:
            answer = json.loads(response.read())
    except urllib.error.HTTPError as error:
        print(f"refused: {error.code} {error.read().decode('utf-8', 'replace')[:2000]}")
        return 1

    if feature:
        # a feature answers with itself and how its preview went
        outcome = answer.get("preview") or {}
        saved = f"feature revision {(answer.get('feature') or {}).get('revision')}"
        where = "online at its preview"
    else:
        outcome = answer.get("deployment") or {}
        saved = f"version {answer.get('version')}"
        where = "online"
    print(f"{saved} saved ({len(body)} bytes)"
          + (f", {where}" if outcome.get("success") else ", NOT online" if deploy else ""))
    for d in outcome.get("diagnostics", []):
        print(f"  {d.get('severity')} {d.get('id')}: {d.get('message')}")
    return 0 if outcome.get("success") or not deploy else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))

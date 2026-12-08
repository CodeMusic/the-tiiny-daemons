#!/usr/bin/env python3
"""Make the wiki's pages in the folder named: Home and _Sidebar from wiki/, the rest from the documents themselves, so
each is written once. Links between them become links between pages; links to other files go to GitHub."""
import posixpath, re, shutil, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PAGES = {"docs/setup/guide.md": "Setting-up", "docs/setup/tunnels.md": "Reaching-it-from-anywhere",
         "docs/setup/commands.md": "Commands", "docs/setup/troubleshooting.md": "Troubleshooting",
         "PRIVACY.md": "Privacy", "docs/tiiny-api.md": "The-Tiiny-API"}
GITHUB = "https://github.com/CodeMusic/the-tiiny-daemons/"

out = Path(sys.argv[1])
for src, page in PAGES.items():
    def link(m):
        bang, text, target = m.groups()
        if re.match(r"[a-z]+:|#", target):
            return m.group(0)
        path, _, anchor = target.partition("#")
        path = posixpath.normpath(posixpath.join(posixpath.dirname(src), path))
        assert (ROOT / path).exists(), f"{src}: no {path}"
        if path in PAGES and not bang:
            to = PAGES[path]
        else:
            to = GITHUB + ("raw" if bang else "blob") + "/main/" + path
        return f"{bang}[{text}]({to}{'#' + anchor if anchor else ''})"
    text = (ROOT / src).read_text()
    (out / f"{page}.md").write_text(re.sub(r"(!?)\[([^\]]*)\]\(([^)\s]+)\)", link, text))
for f in ("Home.md", "_Sidebar.md"):
    shutil.copy(ROOT / "wiki" / f, out / f)

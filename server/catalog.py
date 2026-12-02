import json
from pathlib import Path
ROOT = Path(__file__).resolve().parent
feeds = {}
for line in (ROOT / "feeds.txt").read_text().splitlines():
    category, name, domain, feed = line.split("|")
    feeds[category, domain] = (name, feed)
CATALOG = {}
rows = (ROOT / "sources.txt").read_text().splitlines()
for group, domains in zip(rows[::2], rows[1::2]):
    key, label = group.split("|")
    domain_list = domains.split()
    assert len(domain_list) == len(set(domain_list)) == 50
    CATALOG[key] = {"label": label, "sources": [
        {"domain": d, "name": feeds.get((key,d), (d,""))[0], "feed": feeds.get((key,d), (d,""))[1]} for d in domain_list]}
if __name__ == "__main__":
    (ROOT.parent / "app/assets/catalog.js").write_text("const catalog="+json.dumps(CATALOG,ensure_ascii=False)+";\n")

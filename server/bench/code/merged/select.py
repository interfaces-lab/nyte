#!/usr/bin/env python3
"""Applies points 1 to 6 of the rule, with 2a, in ../MERGED.md and prints, for each repository
and kind, the pull requests in the order they are to be tried, latest merged first,
with why each one before the end was passed over.

  python3 select.py <folder for what GitHub answered> [candidates to keep a place]

It reads public data with the gh command and writes nothing but that folder.
"""
import json, os, re, subprocess, sys

REPOS = ["kubernetes/kubernetes", "go-gitea/gitea", "hashicorp/terraform"]
SINCE = "2026-11-01"
# When the list was first taken. What is merged later is not a candidate.
UNTIL = "2026-12-24T23:28:00Z"
BUG = {"kind/bug", "type/bug", "bug"}
FEATURE = {"kind/feature", "type/feature", "type/enhancement", "enhancement"}
SKIP = re.compile(r"cherry.?pick|backport|^revert\b|automated cherry|\bbump\b|update dependenc|^chore\(deps\)|\[release-|\(#\d+\).*\(#\d+\)$", re.I)
TESTS = re.compile(r"_test\.go$|(^|/)(test|tests|testing|testdata|fixtures|e2e|integration|testutil|testutils)/")
APART = re.compile(r"(^|/)(e2e|integration|e2e_node|e2e_kubeadm)/|^test/|^tests/|/equivalence-tests/")
GENERATED = re.compile(r"(^|/)(zz_generated[^/]*|generated\.[^/]+|[^/]*\.pb\.go|[^/]*_generated\.go|bindata[^/]*\.go)$|(^|/)vendor/|(^|/)go\.(mod|sum|work|work\.sum)$|(^|/)api/openapi-spec/|(^|/)api/discovery/|(^|/)templates/swagger/|(^|/)client-go/(applyconfigurations|kubernetes|informers|listers)/|pnpm-lock|package-lock|/mock_[^/]*\.go$|_string\.go$")
WORD = re.compile(r"[A-Za-z_]\w*")


def gh(*args):
    return subprocess.run(["gh", "api", *args], check=True, capture_output=True, text=True).stdout


def kept(folder, name, make):
    path = os.path.join(folder, name)
    if not os.path.exists(path):
        with open(path, "w") as f:
            json.dump(make(), f)
    with open(path) as f:
        return json.load(f)


def listed(repo):
    query = """query($q:String!,$after:String){search(type:ISSUE,first:50,query:$q,after:$after){pageInfo{hasNextPage endCursor}
      nodes{... on PullRequest{number title createdAt mergedAt baseRefName author{__typename login} labels(first:40){nodes{name}} changedFiles additions deletions mergeCommit{oid}}}}}"""
    found = {}
    # A search answers a thousand at most, so it is asked for a week at a time.
    weeks = ["2026-11-01..2026-11-07", "2026-11-08..2026-11-14", "2026-11-15..2026-11-21", "2026-11-22..2026-11-28",
             "2026-11-29..2026-12-05", "2026-12-06..2026-12-12", "2026-12-13..2026-12-19", "2026-12-20..2026-12-24"]
    for week in weeks:
        after = None
        while True:
            args = ["graphql", "-f", "query=" + query, "-f", f"q=repo:{repo} is:pr is:merged merged:{week}"]
            if after:
                args += ["-f", "after=" + after]
            page = json.loads(gh(*args))["data"]["search"]
            for node in page["nodes"]:
                found[node["number"]] = node
            if not page["pageInfo"]["hasNextPage"]:
                break
            after = page["pageInfo"]["endCursor"]
    return sorted((p for p in found.values() if p["mergedAt"] <= UNTIL), key=lambda p: p["mergedAt"], reverse=True)


def files_of(repo, number):
    pages = gh("--paginate", "--slurp", f"repos/{repo}/pulls/{number}/files?per_page=100")
    return [{k: f.get(k) for k in ("filename", "previous_filename", "status", "additions", "deletions", "patch")}
            for page in json.loads(pages) for f in page]


def more_than_names(patch):
    """Whether a file's removed and added lines differ with every identifier masked."""
    def side(sign):
        return [WORD.sub("x", line[1:]).strip() for line in (patch or "").split("\n")
                if line.startswith(sign) and not line.startswith(sign * 3) and line[1:].strip()]
    return sorted(side("-")) != sorted(side("+"))


def why_not(pull, files, main):
    if pull["baseRefName"] != main:
        return "not into " + main, None
    if (pull["author"] or {}).get("__typename") == "Bot" or re.search(r"bot$|renovate", (pull["author"] or {}).get("login", ""), re.I):
        return "by a bot", None
    if SKIP.search(pull["title"]):
        return "a backport, a revert or an update of a dependency", None
    if pull["createdAt"][:10] < SINCE:
        return "public since " + pull["createdAt"][:10], None
    labels = {l["name"] for l in pull["labels"]["nodes"]}
    if files is None:
        return None, labels
    source = [f for f in files if f["filename"].endswith(".go") and not TESTS.search(f["filename"]) and not GENERATED.search(f["filename"])]
    if len(source) < 3:
        return f"{len(source)} source files", None
    lines = sum(f["additions"] + f["deletions"] for f in source)
    if not 40 <= lines <= 1000:
        return f"{lines} changed lines of source", None
    generated = [f["filename"] for f in files if GENERATED.search(f["filename"]) or re.search(r"^[+-].*Code generated .* DO NOT EDIT", f["patch"] or "", re.M)]
    if generated:
        return "generated: " + generated[0], None
    if not any(f["filename"].endswith("_test.go") and not APART.search(f["filename"]) and f["status"] != "removed" for f in files):
        return "no unit test", None
    if sum(more_than_names(f["patch"]) for f in source) < 3:
        return "one mechanical change", None
    return None, {"labels": sorted(labels), "source": len(source), "lines": lines}


def main():
    folder, keep = sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 6
    os.makedirs(folder, exist_ok=True)
    for repo in REPOS:
        short = repo.split("/")[1]
        default = {"go-gitea/gitea": "main", "hashicorp/terraform": "main"}.get(repo, "master")
        pulls = kept(folder, short + ".json", lambda: listed(repo))
        print(f"\n# {repo}: {len(pulls)} merged from {SINCE} to {UNTIL}")
        places = {"fix": [], "feature": [], "wide": []}
        for pull in pulls:
            if all(len(p) >= keep for p in places.values()):
                break
            head = f"#{pull['number']} {pull['mergedAt'][:10]} {pull['title'][:90]}"
            reason, labels = why_not(pull, None, default)
            if reason is None and pull["changedFiles"] < 4:
                reason = "under four files in all"
            if reason is None:
                files = kept(folder, f"{short}-{pull['number']}.json", lambda: files_of(repo, pull["number"]))
                reason, about = why_not(pull, files, default)
            if reason:
                print(f"  no   {head}: {reason}")
                continue
            kind = "wide" if about["source"] >= 10 else "fix" if labels & BUG else "feature" if labels & FEATURE else None
            if kind is None:
                print(f"  no   {head}: 3 to 9 source files, and no label of a bug or a feature: {', '.join(about['labels'][:6])}")
                continue
            if len(places[kind]) < keep:
                places[kind].append(pull["number"])
                print(f"  {kind:<8} {len(places[kind])} {head}: {about['source']} source files, {about['lines']} lines, merged as {pull['mergeCommit']['oid'][:12]}")
        print("  in order:", json.dumps(places))


main()

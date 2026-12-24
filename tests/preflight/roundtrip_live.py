"""Write, reload, read back: what databaseobject-tree-apply says it wrote against what the project keeps.

For every class the palette offers under the usual parents, one object is created with a value other than the default on
each of its properties, the project is reloaded from its files, and each property is read again. A property is:
  kept      read back as it was given
  refused   named by an error or a warning of the answer, with a status that is not ok
  lost      the answer said ok, the value is not there after the reload
  altered   the answer said ok, another value is there after the reload
  false alarm   the answer said it was not written, and it is there
All but the first two fail the check: the agent was told one thing and the project says another. A property the engine computes
is listed in EXPECTED with its reason.

Run on a disposable engine: it creates and deletes the scratch projects PfRound<Family>.
  python3 tests/preflight/roundtrip_live.py [--port N] [--family steps] [--text hard] [--json out.json]
"""

import argparse
import json
import re
import sys
import time

from mcp_live import DEFAULT_PORT, Mcp

# Parents of each family: (suffix of the parent's QName, the nodes to create first). Old terminal and screen-scraping
# connectors, SAP and the Ionic 3 builder are left out.
SKIPPED = re.compile(r"^mobile\.|Cics|Javelin|SapJco|SiteClipper|^core\.(MobileApplication|UrlMapper)$|ApplicationComponent")
SEQ = {"className": "sequences.GenericSequence", "name": "Host", "children": [
    {"className": "steps.SequenceStep", "name": "Call"}, {"className": "steps.IfThenElseStep", "name": "If"},
    {"className": "steps.XMLComplexStep", "name": "Cplx"}, {"className": "core.TestCase", "name": "TC"}]}
HTTP = {"className": "connectors.HttpConnector", "name": "Http", "children": [
    {"className": "transactions.JsonHttpTransaction", "name": "Json", "children": [{"className": "core.TestCase", "name": "TC"}]}]}
SQL = {"className": "connectors.SqlConnector", "name": "Sql", "children": [{"className": "transactions.SqlTransaction", "name": "Query"}]}
COUCH = {"className": "connectors.CouchDbConnector", "name": "couch"}
SYNC = {"className": "connectors.FullSyncConnector", "name": "sync", "children": [
    {"className": "transactions.couchdb.GetViewTransaction", "name": "View"}]}
REST = {"className": "core.UrlMapper", "name": "Mapper", "children": [{"className": "rest.PathMapping", "name": "Path", "properties": {"path": "/a/{id}"},
        "children": [{"className": "rest.PostOperation", "name": "Post", "children": [{"className": "rest.QueryParameter", "name": "q"}]}]}]}
FAMILIES = {
    "connectors": ([HTTP, SQL, COUCH, SYNC], ["", ".cn:Http", ".cn:Sql"], r"connectors\.|core\.Pool|references\.|sequences\."),
    "transactions": ([HTTP, SQL, COUCH, SYNC], [".cn:Http", ".cn:Sql", ".cn:sync"], r"transactions\.|couchdb\."),
    "steps": ([SEQ], [".sq:Host"], r"steps\.|core\."),
    "variables": ([SEQ, HTTP, SQL, SYNC], [".sq:Host", ".sq:Host.st:Call", ".sq:Host.tc:TC", ".cn:Http.tr:Json", ".cn:Http.tr:Json.tc:TC", ".cn:Sql.tr:Query",
                                    ".cn:sync.tr:View"], r"variables\."),
    "rest": ([REST], [".Mapper", ".Mapper.mp:Path", ".Mapper.mp:Path.op:Post"], r"rest\."),
    "ngxapp": ([], [".Application", ".Application.NgxApp"], r"ngx\.components\.|mobileplatforms\."),
    "ngxpage": ([], [".Application.NgxApp.pg:Page"], r"ngx\.components\.(?!UIDynamicAction|UIDynamicElement#[N-Z])"),
    "ngxpage2": ([], [".Application.NgxApp.pg:Page"], r"ngx\.components\.UIDynamicElement#[N-Z]"),
    "ngxcontent": ([], [".Application.NgxApp.pg:Page.Content"], r"ngx\.components\.(UIControl|UIDynamicAttr|UIAnim|UIAttr)"),
    "ngxactions": ([], [".Application.NgxApp.ev:AppEvent"], r"ngx\.components\."),
}
# Values that must have a form of their own; None: left out.
SAMPLES = {
    "sourcesDefinition": [["rt", [], "none"]],
    "connectionStringDefinition": ["1", "./a"], "startDefinition": ["1", "./a"], "stopDefinition": ["1", "./a"], "daysDefinition": ["1", "./a"],"crudQuery": None, "actionValue": "resolve('rt');", "statusCode": "404"}
# Properties whose value belongs to the engine or to the object's place, with the reason.
EXPECTED = {}
XMLNS = "string{http://www.w3.org/2001/XMLSchema}"
NULL = "__null__"
HARD = "l'été <b>&amp;</b> \"q\" \\d+ {{x}} 100% 日本\n\tligne 2 ]]> $x"


def body(answer):
    """The structured answer, its pages joined when the endpoint cut it."""
    return answer.structured if answer.structured is not None else answer.data


class Round:
    def __init__(self, port, family, text):
        self.m, self.family, self.text = Mcp(port), family, text
        self.project = "PfRound" + family.capitalize() + ("" if text == "plain" else text.capitalize())
        self.rows = []

    def call(self, tool, **args):
        data = body(self.m.call(tool, args))
        page = (data or {}).get("partialAnswer") if isinstance(data, dict) else None
        if not page:
            return data
        text, head = page["text"], page
        for number in range(2, head["pages"] + 1):
            text += body(self.m.call("answer-page", {"answerId": head["answerId"], "page": number}))["partialAnswer"]["text"]
        return json.loads(text)

    def apply(self, parent, node):
        return self.call("databaseobject-tree-apply", target=self.project + parent, at="inside", tree=node, responseDetail="full",
                         changeExisting=[self.project + p for p in (".sq:Host", ".cn:Http.tr:Json", ".cn:Sql.tr:Query", ".cn:sync.tr:View")]) or {}

    def build(self):
        self.call("project-delete", project=self.project, confirm=True)
        self.call("marketplace-import", project="template_ngxBuilderIonic", importedProjectName=self.project)
        for node in FAMILIES[self.family][0]:
            answer = self.apply("", node)
            if answer.get("status") != "ok":
                print("  scaffold", node["name"], json.dumps(answer.get("warnings") or answer.get("errors") or answer)[:300])

    def palette(self, parent, name=None):
        found = self.call("palette-list", target=self.project + parent, **({"filter": name} if name else {})) or {}
        items = [i["className"] for c in found.get("categories") or [] for i in c["items"]]
        left_out = (found.get("hints") or {}).get("omitted") or ""
        for other in [] if name else re.findall(r"([A-Z][^,:(]+?) \(\d+\)", left_out):
            items += self.palette(parent, other.strip())
        return items

    def value(self, prop):
        """A value other than the default, in the shape palette-describe documents; None when there is none to give."""
        name, kind, default = prop["name"], prop.get("type", "").split(".")[-1], prop.get("defaultValue")
        # allowedValues is one text: "GET"; "POST"  or  0 = Clear; 1 = Masked
        allowed = [json.loads(a) for a in re.findall(r'(?:^|; )("(?:[^"\\]|\\.)*"|-?\d+)(?= = |; |$)', prop.get("allowedValues") or "")]
        text = HARD if self.text == "hard" else "rt_" + name
        if name in ("name", "priority") or prop.get("readOnly"):
            return None
        if self.text == "null":
            return NULL
        if name in SAMPLES:
            return SAMPLES[name]
        if kind == "MobileSmartSourceType":
            return {"mode": "PLAIN", "value": text} if self.text == "hard" else {"mode": "SCRIPT", "value": "'" + text + "'"}
        if allowed:
            others = [a for a in allowed if str(a) != str(default) and a not in ("", None)]
            return others[0] if others else None
        if kind.lower() == "boolean":
            return str(default).lower() != "true"
        if kind in ("int", "long"):
            return int(default or 0) + 3
        if kind == "SmartType":
            return {"mode": "PLAIN", "expression": text} if self.text == "hard" else {"mode": "JS", "expression": "'" + text + "'"}
        if kind == "XMLVector":
            return [["a", text], ["b", "2"]]
        if kind == "XmlQName":
            return None if default in (None, "") else XMLNS if default == "{}" else "integer{http://www.w3.org/2001/XMLSchema}"
        if kind == "Object":
            return text
        return text

    def create(self, parent, class_name, name):
        described = self.call("palette-describe", className=class_name)
        given = {}
        for prop in described.get("propertyHints") or []:
            value = self.value(prop)
            if value is not None:
                given[prop["name"]] = value
        if self.text == "hard" and "visibility" in given:
            given["visibility"] = 8  # a value on several lines masked in the logs is refused: the engine cannot read it back
        refused, answer = {}, {}
        for _ in range(12):  # a refused value fails the creation: note it, leave it out and create again
            answer = self.apply(parent, {"className": class_name, "name": name, "properties": {k: None if v == NULL else v for k, v in given.items() if k not in refused}})
            errors = answer.get("errors") or ([] if answer.get("status") in ("ok", "partial") else [json.dumps(answer)])
            if not errors:
                break
            text = " ".join(e if isinstance(e, str) else json.dumps(e, ensure_ascii=False) for e in errors)
            named = [k for k in given if k not in refused and re.search(r"(?<![\w.])%s(?![\w])" % re.escape(k), text)]
            if not named:
                break
            refused[max(named, key=len)] = text[:300]
        # a creation refused on one value has already added the object: the next try updates it
        created = [a["qname"] for op in answer.get("operations") or [] for a in op.get("applied") or [] if a.get("action") in ("create", "setProperties")]
        if "cannot go under" in str(answer.get("message")) + str(answer.get("repeatedFailure")) + str(answer.get("previousError")):
            return None  # listed by the palette for the children of this parent, not for the parent itself
        if not created or answer.get("status") == "failed":
            self.rows.append({"class": class_name, "property": "*", "verdict": "not created", "detail": json.dumps(answer.get("errors") or answer, ensure_ascii=False)[:400]})
            return None
        return {"class": class_name, "qname": created[0], "given": given, "refused": refused, "status": answer.get("status"),
                "warnings": " ".join(map(str, answer.get("warnings") or []))}

    def read(self, objects):
        """{qname: properties} of the objects."""
        found = {}
        for obj in objects:
            answer = self.call("databaseobject-tree-get", target=obj["qname"], childrenDepth=0, properties="all", maxValueLength=0) or {}
            if not answer.get("tree"):
                print("  unreadable", obj["qname"], json.dumps(answer)[:300])
            found[obj["qname"]] = (answer.get("tree") or {}).get("properties") or {}
        return found

    @staticmethod
    def same(asked, read):
        def flat(v):
            if isinstance(v, bool):
                return str(v).lower()
            if isinstance(v, dict):
                return {k: flat(x) for k, x in v.items()}
            if isinstance(v, list):
                return [flat(x) for x in v]
            return str(v)
        # one text given to a multi-valued variable is its one item, one given to a SmartType a PLAIN value
        if asked == NULL:
            return read in (None, "", [], {}, "{}", "not set", {"mode": "PLAIN", "expression": ""}, {"mode": "PLAIN", "value": "not set"})
        return flat(read) in (flat(asked), [flat(asked)], {"mode": "PLAIN", "expression": flat(asked)})

    def run(self):
        started, wanted = time.time(), re.compile(FAMILIES[self.family][2])
        self.build()
        made, seen = [], set()
        for parent in FAMILIES[self.family][1]:
            for class_name in dict.fromkeys(self.palette(parent)):
                key = (parent if self.family == "variables" else "", class_name)
                if key in seen or SKIPPED.search(class_name) or not wanted.search(class_name):
                    continue
                seen.add(key)
                obj = self.create(parent, class_name, "rt%d" % len(seen))
                if obj:
                    obj["parent"] = parent
                    made.append(obj)
        memory = self.read(made)
        self.call("project-reload", project=self.project)
        read = self.read(made)
        for obj in made:
            disk = read[obj["qname"]]
            for prop, asked in obj["given"].items():
                row = {"class": obj["class"], "parent": obj["parent"], "property": prop, "asked": asked, "status": obj["status"],
                       "memory": memory[obj["qname"]].get(prop), "disk": disk.get(prop)}
                warned = re.search(r"(?<![\w.])%s(?: \(|: VALUE)[^,]*" % re.escape(prop), obj["warnings"])
                if asked == NULL and prop not in obj["refused"] and not warned:  # null gives the default value back, at once
                    row.update(verdict="kept" if row["memory"] == row["disk"] else "altered")
                elif prop in obj["refused"]:
                    row.update(verdict="refused", detail=obj["refused"][prop])
                elif warned:
                    row.update(verdict="false alarm" if self.same(asked, row["disk"]) else "refused", detail=warned.group(0)[:300])
                elif self.same(asked, row["disk"]):
                    row["verdict"] = "kept"
                else:
                    row["verdict"] = "altered" if self.same(row["memory"], row["disk"]) else "lost"
                self.rows.append(row)
        self.call("project-delete", project=self.project, confirm=True)
        counts = {}
        for row in self.rows:
            counts[row["verdict"]] = counts.get(row["verdict"], 0) + 1
        print("%s%s: %d objects, %s, %.0f s" % (self.family, " (hard text)" if self.text == "hard" else "", len(made), counts, time.time() - started))
        return self.rows


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--family", action="append", choices=sorted(FAMILIES))
    parser.add_argument("--text", choices=["plain", "hard", "null"], default="plain",
                        help="hard: quotes, tags, accents and line breaks in every free text; null: null on every property, which gives its default value back")
    parser.add_argument("--json", help="write every row to this file")
    args = parser.parse_args()
    rows = []
    for family in args.family or FAMILIES:
        rows += Round(args.port, family, args.text).run()
    if args.json:
        with open(args.json, "w") as out:
            json.dump(rows, out, ensure_ascii=False, indent=1)
    bad = [r for r in rows if r["verdict"] not in ("kept", "refused")
           and not any(re.search(c, r["class"]) and re.search(p, r["property"]) for c, p in EXPECTED)]
    for r in bad:
        print("%-11s %s.%s asked %s read %s %s" % (r["verdict"].upper(), r["class"], r["property"], json.dumps(r.get("asked"), ensure_ascii=False)[:80],
                                                    json.dumps(r.get("disk"), ensure_ascii=False)[:80], r.get("detail", "")[:200]))
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()

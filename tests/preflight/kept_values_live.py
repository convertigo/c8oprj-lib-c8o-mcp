"""Values written with databaseobject-tree-apply, used at run time after a reload: the default value of a variable (sequence,
transaction, step call, test case, REST parameter) and the functions of a FullSync design document.

Run on a disposable engine: it creates and deletes the scratch project PfKept.
  python3 tests/preflight/kept_values_live.py [--port N]
"""

import argparse
import http.cookiejar
import json
import sys
import urllib.error
import urllib.parse
import urllib.request

from mcp_live import DEFAULT_PORT, Mcp

P = "PfKept"
MAP = "function (doc) {\n  if (doc.customer) {\n    emit(doc.customer.split(\"\\t\")[0], 'C:\\\\temp');\n  }\n}"
# What the library keeps of it: the engine would save each \\t of the document as four spaces.
SAVED = MAP.replace('"\\t"', '"\\x09"').replace("\\\\temp", "\\\\\\x74emp")
failures = []


def check(label, got, wanted):
    ok = got == wanted
    print(("ok    " if ok else "FAIL  ") + label + ("" if ok else ": got %s, wanted %s" % (json.dumps(got)[:400], json.dumps(wanted)[:300])))
    if not ok:
        failures.append(label)


def var(kind, name, value, **more):
    return {"className": kind, "name": name, "properties": dict(value=value, **more)}


class Kept:
    def __init__(self, port):
        self.m, self.base = Mcp(port), "http://localhost:%d/convertigo" % port
        # One session for every request: the licence of a test engine allows few of them.
        self.web = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))

    def call(self, tool, **args):
        answer = self.m.call(tool, args)
        return (answer.structured if answer.structured is not None else answer.data) or {}

    def apply(self, target, tree, at="inside", **more):
        return self.call("databaseobject-tree-apply", target=target, at=at, tree=tree, responseDetail="full", **more)

    def props(self, qname, **more):
        return (self.call("databaseobject-tree-get", target=qname, childrenDepth=0, **more).get("tree") or {}).get("properties") or {}

    def http(self, path, **fields):
        try:
            with self.web.open(self.base + path + ("?" + urllib.parse.urlencode(fields) if fields else ""), timeout=60) as r:
                text = r.read().decode()
        except urllib.error.HTTPError as e:
            text = e.read().decode("utf-8", "replace")
        try:
            return json.loads(text)
        except ValueError:
            return text[:300]

    def run(self, port_inside):
        self.call("project-delete", project=P)
        self.call("marketplace-import", project="template_ngxBuilderIonic", importedProjectName=P)
        echo = {"className": "sequences.GenericSequence", "name": "Echo", "properties": {"accessibility": "Public"}, "children": [
            var("variables.RequestableVariable", "currency", "EUR"),
            var("variables.RequestableMultiValuedVariable", "tags", ["a", "b"]),
            var("variables.RequestableVariable", "empty", ""),
            {"className": "variables.RequestableVariable", "name": "none"},
            {"className": "core.TestCase", "name": "InYen", "children": [var("variables.TestCaseVariable", "currency", "JPY")]},
            {"className": "steps.ElementStep", "name": "got", "properties": {"nodeName": "got", "expression": "currency"}},
            {"className": "steps.ElementStep", "name": "tagsGot", "properties": {"nodeName": "tags", "expression": "[].concat(tags).join('+')"}},
            {"className": "steps.ElementStep", "name": "kinds", "properties": {
                "nodeName": "kinds", "expression": "'[' + empty + ']' + ',' + (typeof none === 'undefined' || none === null ? 'null' : 'text')"}}]}
        check("sequence written", self.apply(P, echo).get("status"), "ok")
        calls = {"className": "sequences.GenericSequence", "name": "Calls", "properties": {"accessibility": "Public"}, "children": [
            {"className": "steps.SequenceStep", "name": "echo", "properties": {"sourceSequence": P + ".Echo", "output": True},
             "children": [var("variables.StepVariable", "currency", "GBP")]}]}
        check("step call written", self.apply(P, calls).get("status"), "ok")
        http = {"className": "connectors.HttpConnector", "name": "Self", "properties": {"server": "127.0.0.1", "port": port_inside, "baseDir": "/convertigo/projects/" + P},
                "children": [{"className": "transactions.JsonHttpTransaction", "name": "GetEcho", "properties": {"subDir": "/.json", "accessibility": "Public"}, "children": [
                    var("variables.RequestableHttpVariable", "__sequence", "Echo", httpName="__sequence", httpMethod="GET"),
                    var("variables.RequestableHttpVariable", "currency", "CHF", httpName="currency", httpMethod="GET")]}]}
        check("transaction written", self.apply(P, http).get("status"), "ok")
        rest = {"className": "core.UrlMapper", "name": "Api", "properties": {"prefix": "pfkept"}, "children": [
            {"className": "rest.PathMapping", "name": "Money", "properties": {"path": "/money"}, "children": [
                {"className": "rest.GetOperation", "name": "Get", "properties": {"targetRequestable": P + ".Echo", "outputContent": "toJson"}, "children": [
                    var("rest.QueryParameter", "currency", "SEK", mappedVariableName="currency")]}]}]}
        answer = self.apply(P, rest)
        check("REST written", [answer.get("status"), answer.get("warnings"), answer.get("errors")], ["ok", [], []])
        sync = {"className": "connectors.FullSyncConnector", "name": "pfkept", "children": [
            {"className": "couchdb.DesignDocument", "name": "orders", "properties": {
                "views": {"byCustomer": {"map": MAP, "reduce": "_count"}, "all": "function (doc) { emit(doc._id, null); }"},
                "filters": {"mine": "function (doc, req) { return doc.owner === req.query.owner; }"}}}]}
        check("design document written", self.apply(P, sync).get("status"), "ok")
        design = P + ".cn:pfkept.dc:orders"
        check("a view is added to the others", self.apply(design, {"properties": {"views": {"byDate": {"map": "function (doc) { emit(doc.date, null); }"}}}}, at="self").get("status"), "ok")
        self.apply(design, {"properties": {"views": {"all": None}}}, at="self")
        ignored = self.apply(design, {"properties": {"jsonObject": "{}"}}, at="self")
        check("an ignored property is no success", [ignored.get("status"), ignored["summary"]["successfulOps"], ignored["summary"]["partialOps"], "views" in ignored["warnings"][0]],
              ["partial", 0, 1, True])
        self.call("project-reload", project=P)

        got = self.http("/projects/%s/.json" % P, __sequence="Echo")
        check("sequence default used", got, {"got": "EUR", "tags": "a+b", "kinds": "[],null"})
        check("a given value wins", self.http("/projects/%s/.json" % P, __sequence="Echo", currency="USD").get("got"), "USD")
        check("test case value used", self.http("/projects/%s/.json" % P, __sequence="Echo", __testcase="InYen").get("got"), "JPY")
        check("step variable value used", '"GBP"' in json.dumps(self.http("/projects/%s/.json" % P, __sequence="Calls")), True)
        check("transaction default used", '"CHF"' in json.dumps(self.http("/projects/%s/.json" % P, __connector="Self", __transaction="GetEcho")), True)
        check("REST default used", '"SEK"' in json.dumps(self.http("/api/pfkept/money")), True)
        check("REST given value wins", '"NOK"' in json.dumps(self.http("/api/pfkept/money", currency="NOK")), True)
        read = self.props(design)
        check("views read back", read.get("views"), {"byCustomer": {"map": SAVED, "reduce": "_count"}, "byDate": {"map": "function (doc) { emit(doc.date, null); }"}})
        check("filters read back", list(read.get("filters") or {}), ["mine"])
        check("views described", "views" in [p["name"] for p in self.call("palette-describe", className="couchdb.DesignDocument")["propertyHints"]], True)
        self.call("project-delete", project=P)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--port-inside", type=int, help="the port the engine listens on, when a container publishes it under another one")
    args = parser.parse_args()
    Kept(args.port).run(args.port_inside or args.port)
    print("%d failure(s)" % len(failures))
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()

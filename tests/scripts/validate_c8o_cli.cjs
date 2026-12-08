"use strict";

// The c8o client of legacy projects (cli/c8o.mjs) against a fake Convertigo MCP endpoint whose answers copy those of a
// real 8.4.7 engine (lib_ConvertigoMCP with project-source-sync, 04/12): JSON-RPC under /convertigo/api/mcp?jsonOnly=true,
// a refused tool answered under HTTP 403 with isError, answers cut in pages (partialAnswer), the projects' HTTP endpoint
// under /convertigo/projects/<project>/.json. Each test spawns the CLI in a temporary home, with its own private folder.

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");

const CLI = path.join(__dirname, "..", "..", "cli", "c8o.mjs");
const TOKEN = "tok-3f9a1c-secret";
const WARNING = { convertigoGuidanceWarning: "mcp_guidance_version_missing expected=2026-09-18.skill-layers.x" };

let server, port, root;
const state = { requests: [], tools: {}, rpc: {}, app: null, listCalls: 0 };

function reset() {
  state.requests = [];
  state.tools = {};
  state.rpc = {};
  state.app = null;
  state.listCalls = 0;
}

function ok(structuredContent, extra) {
  return { status: 200, result: { structuredContent, ...(extra || {}) } };
}

function toolError(status, message, details) {
  const error = { code: -32601, message, details: details || "", context: "", exception: "", attr: {} };
  return { status, result: { isError: true, content: [{ type: "text", text: JSON.stringify(error) }], structuredContent: { error } } };
}

const TOOL_LIST = [
  { name: "project-source-sync", description: "Check the edited files of a project, then reload it. More.", inputSchema: { type: "object", properties: { project: { type: "string" }, dryRun: { type: "string" }, force: { type: "string" } } } },
  { name: "databaseobject-tree-get", description: "Read a project tree. More.", inputSchema: { type: "object", properties: { project: { type: "string", description: "Project name" }, qname: { type: "string" }, depth: { type: "integer" }, verbose: { type: "boolean" } }, required: ["qname"] } },
  { name: "requestable-execute", description: "Run a sequence or transaction.", inputSchema: { type: "object", properties: { requestable: { type: "string" }, variables: { type: "object" } } } },
  { name: "big-read", description: "A large answer.", inputSchema: { type: "object", properties: {} } },
  // listed by the yaml profile, never by c8o (sub-agents run outside the conversation and its c8o)
  { name: "subagent-run", description: "Run a sub-agent.", inputSchema: { type: "object", properties: { task: { type: "string" } } } },
  { name: "browser-verify", description: "Prove pages with a verifier sub-agent.", inputSchema: { type: "object", properties: { paths: { type: "string" } } } },
];

function startServer() {
  return new Promise(resolve => {
    server = http.createServer((req, res) => {
      let body = "";
      req.on("data", c => { body += c; });
      req.on("end", () => {
        const url = new URL(req.url, "http://x");
        const entry = { method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), headers: req.headers, body };
        state.requests.push(entry);
        if (url.pathname === "/convertigo/api/mcp") {
          let msg;
          try { msg = JSON.parse(body); } catch { msg = {}; }
          entry.rpc = msg;
          const reply = answerRpc(msg);
          // a slow engine: the answer after delayMs (a client that gave up closes the socket: nothing to write)
          if (reply.delayMs) {
            const later = { ...reply };
            delete later.delayMs;
            setTimeout(() => { if (!res.destroyed && !res.writableEnded) send(later, msg); }, reply.delayMs);
            return;
          }
          send(reply, msg);
          return;
        }
        function send(reply, msg) {
          if (reply.raw) {
            res.writeHead(reply.status, { "Content-Type": reply.type || "text/html" });
            res.end(reply.raw);
            return;
          }
          const out = { jsonrpc: "2.0", id: msg.id };
          if (reply.error) out.error = reply.error; else out.result = { ...reply.result };
          if (reply.meta && out.result) out.result._meta = reply.meta;
          res.writeHead(reply.status || 200, { "Content-Type": "application/json" });
          res.end(JSON.stringify(out));
        }
        const m = /^\/convertigo\/projects\/([^/]+)\/\.json$/.exec(url.pathname);
        if (m) {
          entry.project = decodeURIComponent(m[1]);
          entry.form = Object.fromEntries(new URLSearchParams(body));
          const reply = state.app ? state.app(entry) : { status: 200, body: { ok: true } };
          const headers = { "Content-Type": "application/json" };
          if (reply.setCookie) headers["Set-Cookie"] = reply.setCookie;
          res.writeHead(reply.status, headers);
          res.end(typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body));
          return;
        }
        res.writeHead(404);
        res.end("not found");
      });
    });
    server.listen(0, "127.0.0.1", () => { port = server.address().port; resolve(); });
  });
}

function answerRpc(msg) {
  if (state.rpc[msg.method]) return state.rpc[msg.method](msg.params || {}, msg);
  if (msg.method === "initialize") {
    return { result: { protocolVersion: "2025-06-18", serverInfo: { name: "convertigo-mcp", title: "Convertigo MCP Server", version: "0.3.0-beta.67" }, capabilities: {} } };
  }
  if (msg.method === "tools/list") {
    state.listCalls++;
    return { result: { query: { returned: TOOL_LIST.length, total: TOOL_LIST.length, hasMore: false }, tools: TOOL_LIST } };
  }
  if (msg.method === "tools/call") {
    const name = msg.params.name;
    const handler = state.tools[name];
    if (handler) return handler(msg.params.arguments || {}, msg);
    if (name === "answer-page") return pagedAnswer(msg.params.arguments);
    return toolError(404, `Unknown tool ${name}. tools/list gives every tool.`);
  }
  return { error: { code: -32601, message: "Method not found" } };
}

// a whole answer and its pages, as js/mcp_answer_pages.js cuts them
const PAGES = { id: "0123456789abcdef0123456789abcdef", whole: null, cuts: [] };
function pages(whole, count) {
  PAGES.whole = whole;
  const text = JSON.stringify(whole);
  const size = Math.ceil(text.length / count);
  PAGES.cuts = [];
  for (let i = 0; i < count; i++) PAGES.cuts.push(text.slice(i * size, (i + 1) * size));
  return ok({ status: "ok", partialAnswer: { tool: "big-read", answerId: PAGES.id, page: 1, pages: count, chars: text.length, howTo: "Read pages 2 to " + count + " with answer-page.", next: "answer-page {...}", text: PAGES.cuts[0] } });
}
function pagedAnswer(args) {
  if (args.answerId !== PAGES.id || !(args.page >= 2 && args.page <= PAGES.cuts.length)) return toolError(200, "No answer " + args.answerId);
  const partial = { tool: "big-read", answerId: PAGES.id, page: args.page, pages: PAGES.cuts.length, chars: 0, text: PAGES.cuts[args.page - 1] };
  if (args.page === PAGES.cuts.length) partial.last = true;
  return ok({ partialAnswer: partial });
}

function tmp(name) {
  const dir = fs.mkdtempSync(path.join(root, name + "-"));
  return dir;
}

function writeProject(dir, name) {
  fs.mkdirSync(path.join(dir, "_c8oProject", "sequences"), { recursive: true });
  fs.writeFileSync(path.join(dir, "c8oProject.yaml"), `↑convertigo: 8.4.0.m006\n↓${name} [core.Project]: \n  comment: test\n  ↓chercher [sequences.GenericSequence]: 🗏 sequences/chercher.yaml\n`);
  fs.writeFileSync(path.join(dir, "_c8oProject", "sequences", "chercher.yaml"), "↓CallGetUser [steps.TransactionStep-1796331493065]: \n");
  return dir;
}

let home, workspace, bonjour, autre;

function run(args, options) {
  const opts = options || {};
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^C8O_|^CONVERTIGO_MCP_TOKEN$/.test(k)) env[k] = v;
  Object.assign(env, { HOME: home, USERPROFILE: home, TMPDIR: path.join(home, "tmp"), LOCALAPPDATA: path.join(home, "local"),
    C8O_URL: `http://127.0.0.1:${port}/convertigo/api/mcp`, CONVERTIGO_MCP_TOKEN: TOKEN }, opts.env || {});
  for (const [k, v] of Object.entries(opts.env || {})) if (v === undefined) delete env[k];
  return new Promise(resolve => {
    execFile(process.execPath, [CLI, ...args], { cwd: opts.cwd || bonjour, env, maxBuffer: 10 * 1024 * 1024 }, (error, stdout, stderr) => {
      resolve({ code: error ? (typeof error.code === "number" ? error.code : 99) : 0, stdout, stderr });
    });
  });
}

function calls(name) {
  return state.requests.filter(r => r.rpc && r.rpc.method === "tools/call" && r.rpc.params.name === name).map(r => r.rpc.params.arguments);
}

const INVALID = {
  project: "Bonjour", status: "invalid", reloaded: false,
  changed: { changed: ["_c8oProject/sequences/chercher.yaml"], added: [], removed: [] },
  errors: [{ severity: "error", rule: "SRC-DUPLICATE-PRIORITY", file: "_c8oProject/sequences/chercher.yaml", line: 7,
    message: "the priority 1796331493065 of Bonjour.chercher.ExtractUser is already the one of Bonjour.chercher.CallGetUser (_c8oProject/sequences/chercher.yaml:2): a step source naming this priority is ambiguous. Give it another number.",
    text: "↓ExtractUser [steps.XMLCopyStep-1796331493065]: " }],
  warnings: [],
  message: "1 error(s) in the files (each with its file:line): fix them, then call project-source-sync again. Nothing was reloaded: the project stays as it was.",
  checkMs: 203, reloadMs: 0, errorCount: 1,
};
const RELOADED = {
  project: "Bonjour", status: "reloaded", reloaded: true,
  changed: { changed: ["_c8oProject/sequences/chercher.yaml"], added: ["js/custom.js"], removed: ["_c8oProject/sequences/old.yaml"] },
  errors: [], warnings: [{ severity: "warning", rule: "SRC-UNKNOWN-PROPERTY", file: "_c8oProject/sequences/chercher.yaml", line: 3, message: "fooBarBaz is not a property of steps.TransactionStep: the engine ignores it.", text: "  fooBarBaz: 1" }],
  message: "The files are the project in memory.", checkMs: 281, reloadMs: 86, errorCount: 0,
};

test.before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "c8o-legacy-cli-"));
  workspace = path.join(root, "workspace");
  bonjour = writeProject(path.join(workspace, "Bonjour"), "Bonjour");
  autre = writeProject(path.join(workspace, "Autre"), "Autre");
  await startServer();
});

test.after(() => {
  server.close();
});

test.beforeEach(() => {
  reset();
  // a home per test: its own private folder (sessions, generations, tool cache)
  home = tmp("home");
  fs.mkdirSync(path.join(home, "tmp"));
});

test("help, version and usage errors need no engine", async () => {
  const help = await run(["help"], { env: { C8O_URL: undefined } });
  assert.equal(help.code, 0);
  assert.match(help.stdout, /c8o 0\.1\.0 \(legacy projects\)/);
  assert.match(help.stdout, /c8o sync \[path\.\.\.\]/);
  const version = await run(["--version"]);
  assert.equal(version.stdout.trim(), "0.1.0");
  const unknown = await run(["check", "--gateway"]);
  assert.equal(unknown.code, 2);
  assert.match(unknown.stderr, /Unknown option --gateway/);
  const kv = await run(["check", "a=b"]);
  assert.equal(kv.code, 2);
  assert.match(kv.stderr, /is not an argument of this command/);
  const one = await run(["help", "check"]);
  assert.match(one.stdout, /c8o check \[path\.\.\.\]/);
  assert.doesNotMatch(one.stdout, /c8o sync/);
  assert.equal(state.requests.length, 0);
});

test("version prints the engine's, with the yaml profile, the bearer and jsonOnly", async () => {
  const r = await run(["version"], { env: { C8O_HEADERS: JSON.stringify({ "X-Convertigo-Guidance-Version": "v1", "X-Convertigo-Edit-Profile": "html" }) } });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, "0.1.0\nengine convertigo-mcp 0.3.0-beta.67\n");
  const q = state.requests[0];
  assert.equal(q.query.jsonOnly, "true");
  assert.equal(q.headers["x-convertigo-edit-profile"], "yaml");
  assert.equal(q.headers["x-convertigo-guidance-version"], "v1");
  assert.equal(q.headers.authorization, "Bearer " + TOKEN);
});

test("check names the project of the working directory and loads nothing", async () => {
  state.tools["project-source-sync"] = () => ok({ project: "Bonjour", status: "checked", reloaded: false,
    changed: { changed: [], added: ["c8oProject.yaml", "_c8oProject/sequences/chercher.yaml"], removed: [] }, errors: [], warnings: [],
    message: "The files pass the check; dryRun: nothing reloaded.", checkMs: 513, reloadMs: 0, errorCount: 0 }, { _meta: WARNING });
  const r = await run(["check"], { cwd: path.join(bonjour, "_c8oProject", "sequences") });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(calls("project-source-sync"), [{ project: "Bonjour", dryRun: true }]);
  assert.equal(r.stdout, "c8oProject.yaml: valid (added)\n_c8oProject/sequences/chercher.yaml: valid (added)\n" +
    "Bonjour: checked. The files pass the check; dryRun: nothing reloaded. (check 513 ms)\n");
  const forced = await run(["check", "--force"]);
  assert.equal(forced.code, 0);
  assert.deepEqual(calls("project-source-sync")[1], { project: "Bonjour", dryRun: true, force: true });
});

test("a refused sync gives each fault with its file:line and the line itself, then exits 1", async () => {
  state.tools["project-source-sync"] = () => ok(INVALID, { _meta: WARNING });
  const r = await run(["sync", "_c8oProject/sequences/chercher.yaml"]);
  assert.equal(r.code, 1);
  assert.deepEqual(calls("project-source-sync"), [{ project: "Bonjour" }]);
  assert.equal(r.stdout, [
    "_c8oProject/sequences/chercher.yaml: REFUSED (changed)",
    "  _c8oProject/sequences/chercher.yaml:7: error SRC-DUPLICATE-PRIORITY: " + INVALID.errors[0].message,
    "    | ↓ExtractUser [steps.XMLCopyStep-1796331493065]: ",
    // the engine names its call; c8o prints its command
    "Bonjour: invalid. " + INVALID.message.replace("call project-source-sync again", "run c8o sync again") + " (check 203 ms)",
    "",
  ].join("\n"));
  assert.equal(r.stderr, "");
});

test("a fault of an unchanged file and one without a file are shown too", async () => {
  state.tools["project-source-sync"] = () => ok({ ...INVALID, changed: { changed: [], added: [], removed: [] },
    errors: [{ ...INVALID.errors[0], file: "_c8oProject/connectors/http.yaml", line: 9, rule: "SRC-WRONG-PARENT" },
      { severity: "error", rule: "SRC-NO-PROJECT", message: "c8oProject.yaml names no project" }], errorCount: 2 });
  const r = await run(["sync"]);
  assert.equal(r.code, 1);
  assert.match(r.stdout, /^_c8oProject\/connectors\/http\.yaml: REFUSED \(unchanged\)\n  _c8oProject\/connectors\/http\.yaml:9: error SRC-WRONG-PARENT: /);
  assert.match(r.stdout, /\nerror SRC-NO-PROJECT: c8oProject\.yaml names no project\n/);
});

test("the report of many faults stays under 16,000 characters and says how many were left out", async () => {
  const errors = [];
  for (let i = 0; i < 40; i++) errors.push({ severity: "error", rule: "SRC-BAD-NUMBER", file: `_c8oProject/sequences/s${i % 7}.yaml`, line: i + 1,
    message: "x".repeat(300), text: "  contextTimeout: abc" + " ".repeat(50) });
  state.tools["project-source-sync"] = () => ok({ ...INVALID, errors, errorCount: 57, changed: { changed: [], added: [], removed: [] } });
  const r = await run(["check"]);
  assert.equal(r.code, 1);
  assert.ok(r.stdout.length < 16000, String(r.stdout.length));
  assert.match(r.stdout, /shortened to \d+ of \d+ characters; --json prints every fault/);
  const few = errors.slice(0, 5);
  state.tools["project-source-sync"] = () => ok({ ...INVALID, errors: few, errorCount: 57, changed: { changed: [], added: [], removed: [] } });
  const r2 = await run(["check"]);
  assert.match(r2.stdout, /… and 52 more error\(s\): fix these, then check again\.\n/);
  const whole = await run(["check", "--json"]);
  assert.equal(JSON.parse(whole.stdout).structuredContent.errorCount, 57);
});

test("a loaded sync lists each file, the warnings and the times, and a session then calls in a new context", async () => {
  let n = 0;
  state.app = entry => {
    n++;
    return { status: 200, setCookie: n === 1 ? "JSESSIONID=abc; Path=/convertigo; HttpOnly" : undefined, body: { object: { id: 3 } } };
  };
  const first = await run(["call", "chercher", "numero=3"]);
  assert.equal(first.code, 0, first.stderr);
  assert.deepEqual(JSON.parse(first.stdout), { object: { id: 3 } });
  const appCalls = () => state.requests.filter(r => r.form);
  assert.equal(appCalls()[0].project, "Bonjour");
  assert.deepEqual(appCalls()[0].form, { __sequence: "chercher", numero: "3" });
  assert.equal(appCalls()[0].headers.cookie, undefined);

  state.tools["project-source-sync"] = () => ok(RELOADED, { _meta: WARNING });
  const sync = await run(["sync"]);
  assert.equal(sync.code, 0, sync.stdout + sync.stderr);
  assert.equal(sync.stdout, [
    "_c8oProject/sequences/chercher.yaml: loaded (changed)",
    "js/custom.js: loaded (added)",
    "_c8oProject/sequences/old.yaml: removed",
    "_c8oProject/sequences/chercher.yaml:3: warning SRC-UNKNOWN-PROPERTY: fooBarBaz is not a property of steps.TransactionStep: the engine ignores it.",
    "  |   fooBarBaz: 1",
    "Bonjour: reloaded. The files are the project in memory. (check 281 ms, load 86 ms)",
    "",
  ].join("\n"));

  const second = await run(["call", "chercher", "numero=4"]);
  assert.equal(second.code, 0);
  const form = appCalls()[1].form;
  assert.match(form.__context, /^c8o-[\w-]+$/);
  assert.equal(appCalls()[1].headers.cookie, "JSESSIONID=abc");
});

test("an unsaved project is refused until --force; unchanged, missing and unsupported projects", async () => {
  state.tools["project-source-sync"] = args => ok(args.force
    ? { ...RELOADED, warnings: [] }
    : { project: "Bonjour", status: "unsaved", reloaded: false, changed: { changed: ["c8oProject.yaml"], added: [], removed: [] }, errors: [], warnings: [],
      message: "The project has changes in memory not saved to its files (made by a tool or in the Studio): a reload would drop them. Save them first (project-save), or call again with force=true to let the files win.", checkMs: 120, reloadMs: 0, errorCount: 0 });
  const refused = await run(["sync"]);
  assert.equal(refused.code, 1);
  assert.match(refused.stdout, /Bonjour: unsaved\. .*\nc8o sync --force lets the files win: the changes in memory are lost\.\n$/);
  assert.match(refused.stdout, /a reload would drop them\. Save them in the Studio first\. \(check 120 ms\)\n/);
  assert.doesNotMatch(refused.stdout, /force=true|project-save/);
  const forced = await run(["sync", "--force"]);
  assert.equal(forced.code, 0);
  assert.deepEqual(calls("project-source-sync")[1], { project: "Bonjour", force: true });

  state.tools["project-source-sync"] = () => ok({ project: "Bonjour", status: "unchanged", reloaded: false, changed: { changed: [], added: [], removed: [] },
    errors: [], warnings: [], message: "No file changed since the last project-source-sync, and the project in memory is the one it loaded: nothing to do.", checkMs: 10, reloadMs: 0 });
  const same = await run(["sync"]);
  assert.equal(same.code, 0);
  assert.equal(same.stdout, "Bonjour: unchanged. No file changed since the last c8o sync, and the project in memory is the one it loaded: nothing to do. (check 10 ms)\n");

  for (const status of ["missing", "unsupported", "failed", "forbidden"]) {
    state.tools["project-source-sync"] = () => ok({ project: "Bonjour", status, reloaded: false, changed: {}, errors: [], warnings: [], message: "said " + status });
    const r = await run(["sync"]);
    assert.equal(r.code, 1, status);
    assert.match(r.stdout, new RegExp("Bonjour: " + status + "\\. said " + status));
  }
});

test("the paths of a sync name one project, wherever c8o runs", async () => {
  state.tools["project-source-sync"] = () => ok({ ...RELOADED, warnings: [], changed: { changed: [], added: [], removed: [] } });
  const other = await run(["check", path.join(autre, "_c8oProject", "sequences", "chercher.yaml")], { cwd: workspace });
  assert.equal(other.code, 0, other.stderr);
  assert.equal(calls("project-source-sync")[0].project, "Autre");
  const removed = await run(["sync", "_c8oProject/sequences/gone.yaml"]);
  assert.equal(removed.code, 0, removed.stderr);
  assert.equal(calls("project-source-sync")[1].project, "Bonjour");
  const two = await run(["sync", "c8oProject.yaml", path.join(autre, "c8oProject.yaml")]);
  assert.equal(two.code, 2);
  assert.match(two.stderr, /One project per sync: Bonjour and Autre/);
  const mismatch = await run(["sync", "c8oProject.yaml", "--project", "Autre"]);
  assert.equal(mismatch.code, 2);
  assert.match(mismatch.stderr, /is in Bonjour, not Autre/);
  const outside = await run(["sync", path.join(root, "nowhere.yaml")], { cwd: root });
  assert.equal(outside.code, 2);
  assert.match(outside.stderr, /is in no project/);
  const none = await run(["sync"], { cwd: root });
  assert.equal(none.code, 2);
  assert.match(none.stderr, /No project: work in the project's folder \(cd <Project>\), or add --project <name>; a new project starts with c8o import template_ngxBuilderIonic --name <Project>\./);
  assert.equal(calls("project-source-sync").length, 2);
});

test("from a workspace root, the only project folder is the project; a Mobile Builder template never is", async () => {
  // 04/12: the agent works from the workspace root, next to the libraries and the templates of the Mobile Builder
  const ws = path.join(root, "racine");
  writeProject(path.join(ws, "lib_ConvertigoMCP"), "lib_ConvertigoMCP");
  const tpl = writeProject(path.join(ws, "mobilebuilder_tpl_8_4_0_ngx_legacy"), "mobilebuilder_tpl_8_4_0_ngx_legacy");
  state.tools["project-source-sync"] = args => ok({ ...RELOADED, project: args.project, warnings: [], changed: { changed: [], added: [], removed: [] } });
  state.tools["project-lint"] = args => ok({ project: args.project, issues: [] });
  const before = calls("project-source-sync").length;
  // no project yet: the template is not one
  const empty = await run(["sync"], { cwd: ws });
  assert.equal(empty.code, 2);
  assert.match(empty.stderr, /No project: work in the project's folder/);
  writeProject(path.join(ws, "Bonjour"), "Bonjour");
  const fromRoot = await run(["sync"], { cwd: ws });
  assert.equal(fromRoot.code, 0, fromRoot.stderr);
  assert.equal(calls("project-source-sync")[before].project, "Bonjour");
  // in the template folder, or naming it: refused before any call, by every command
  for (const args of [["sync"], ["check"], ["lint"], ["view"], ["run", "chercher"]]) {
    const r = await run(args, { cwd: tpl });
    assert.equal(r.code, 2, args.join(" "));
    assert.match(r.stderr, /mobilebuilder_tpl_8_4_0_ngx_legacy is a template of the Mobile Builder, not a project: work in your project's folder \(cd <Project>\); a new one starts with c8o import template_ngxBuilderIonic --name <Project>\./);
  }
  const named = await run(["sync", "--project", "mobilebuilder_tpl_8_4_0_ngx_legacy"], { cwd: ws });
  assert.equal(named.code, 2);
  const paths = await run(["check", path.join(tpl, "c8oProject.yaml")], { cwd: ws });
  assert.equal(paths.code, 2);
  assert.equal(calls("project-source-sync").length, before + 1, "nothing sent for the template");
  // the folder the agent works in wins over the project of the configuration
  const cwdWins = await run(["sync"], { cwd: autre, env: { C8O_PROJECT: "Bonjour" } });
  assert.equal(cwdWins.code, 0, cwdWins.stderr);
  assert.equal(calls("project-source-sync")[before + 1].project, "Autre");
  // two project folders under the root: the agent names one
  writeProject(path.join(ws, "Deux"), "Deux");
  const two = await run(["sync"], { cwd: ws });
  assert.equal(two.code, 2);
  assert.match(two.stderr, /No project/);
});

test("run executes a sequence of the project and prints its payload whole", async () => {
  state.tools["requestable-execute"] = args => args.requestable === "Bonjour.chercherX"
    ? { status: 200, result: { isError: true, content: [{ type: "text", text: "{}" }], structuredContent: { error: { code: "-1", message: "There is no sequence named chercherX in project Bonjour.", details: "Unable to evaluate ... (js/util.js#1299)" } } } }
    : ok({ result: { requestable: args.requestable, status: "ok", truncated: false, payload: { document: { object: { id: 3, name: "x".repeat(20000) }, attr: { connector: "jsonplaceholder" } }, attr: { project: "Bonjour" } } } });
  const r = await run(["run", "chercher", "numero=3", "n:=3", "--input", '{"numero":"1","flag":true}']);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(calls("requestable-execute")[0], { requestable: "Bonjour.chercher", variables: { numero: "3", flag: true, n: 3 } });
  assert.deepEqual(JSON.parse(r.stdout), { object: { id: 3, name: "x".repeat(20000) } });
  assert.equal(r.stderr, "status: ok\ntruncated: false\n");
  const qualified = await run(["run", "Autre.chercher"]);
  assert.equal(qualified.code, 0);
  assert.equal(calls("requestable-execute")[1].requestable, "Autre.chercher");
  const missing = await run(["run", "chercherX"]);
  assert.equal(missing.code, 1);
  assert.equal(missing.stdout, "");
  assert.equal(missing.stderr, "There is no sequence named chercherX in project Bonjour.\n");
  state.tools["requestable-execute"] = () => ok({ result: { requestable: "Bonjour.chercher", status: "error", payload: { error: { message: "boom" } } } });
  const failedRun = await run(["run", "chercher"]);
  assert.equal(failedRun.code, 1);
  assert.match(failedRun.stderr, /status: error/);
});

test("call keeps no session with --anonymous, ends it with --end, and reports errors", async () => {
  state.app = entry => entry.form.__sequence === "bad"
    ? { status: 200, body: { error: { code: "-1", message: "Unable to execute the requested requestable." } } }
    : { status: 200, setCookie: "JSESSIONID=zz; Path=/convertigo", body: { ok: 1 } };
  const anon = await run(["call", "chercher", "--anonymous", "--json"]);
  assert.equal(anon.code, 0);
  assert.deepEqual(JSON.parse(anon.stdout), { status: 200, setCookie: ["JSESSIONID"], body: { ok: 1 } });
  assert.equal(state.requests[0].form.__removeSession, "true");
  const shown = await run(["session", "show"]);
  assert.equal(shown.stdout, "no session\n");
  await run(["call", "chercher", "--as", "manager"]);
  assert.equal((await run(["session", "show", "--as", "manager"])).stdout, "session cookies: JSESSIONID\n");
  const cookie = await run(["session", "cookie", "--as", "manager"]);
  assert.equal(cookie.code, 0);
  assert.deepEqual(JSON.parse(cookie.stdout), [{ name: "JSESSIONID", value: "zz", domain: "127.0.0.1", path: "/convertigo", httpOnly: true, secure: false, sameSite: "Lax" }]);
  const bad = await run(["call", "bad", "--as", "manager"]);
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /Unable to execute the requested requestable/);
  const end = await run(["session", "end", "--as", "manager"]);
  assert.equal(end.stdout, "session ended\n");
  assert.equal(state.requests.at(-1).form.__removeSession, "true");
  assert.equal(state.requests.at(-1).headers.cookie, "JSESSIONID=zz");
  assert.equal((await run(["session", "show", "--as", "manager"])).stdout, "no session\n");
});

test("view prints the viewer URL first, or why there is none", async () => {
  state.tools["mobile-builder-open"] = () => ok({ status: "running", ready: true, viewerHomeUrl: "http://localhost:42060/home", viewerBaseUrl: "http://localhost:42060/", compileErrors: [] });
  const r = await run(["view"]);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, "http://localhost:42060/home\nready, no compile error reported\n");
  assert.deepEqual(calls("mobile-builder-open")[0], { project: "Bonjour", wait: true, timeoutSec: 45 });
  await run(["view", "--restart"]);
  assert.deepEqual(calls("mobile-builder-open")[1], { project: "Bonjour", wait: true, forceRestart: true, timeoutSec: 45 });
  state.tools["mobile-builder-open"] = () => ok({ status: "running", ready: false, readyReason: "compiling", viewerHomeUrl: "http://localhost:42060/home",
    compileErrors: [{ file: "src/app/pages/page/page.html", line: 4, message: "Unexpected closing tag" }, "plain error"] });
  const errors = await run(["view"]);
  assert.equal(errors.code, 1);
  assert.equal(errors.stdout, "http://localhost:42060/home\ncompile errors (fix the YAML that generates them, then c8o sync and c8o view):\n  src/app/pages/page/page.html:4: Unexpected closing tag\n  plain error\n");
  // a builder still compiling without errors: c8o calls again until ready, the restart asked once
  let n = 0;
  state.tools["mobile-builder-open"] = () => ++n < 3 ? ok({ status: "running", ready: false, readyReason: "compiling", viewerHomeUrl: "http://localhost:42060/home", compileErrors: [] })
    : ok({ status: "running", ready: true, viewerHomeUrl: "http://localhost:42060/home", compileErrors: [] });
  const before = calls("mobile-builder-open").length;
  const waited = await run(["view", "--restart"]);
  assert.equal(waited.code, 0, waited.stderr);
  assert.equal(waited.stdout, "http://localhost:42060/home\nready, no compile error reported\n");
  const made = calls("mobile-builder-open").slice(before);
  assert.equal(made.length, 3);
  assert.equal(made[0].forceRestart, true);
  assert.ok(!made[1].forceRestart && !made[2].forceRestart);
  // a server engine answers at once that it has no viewer (it waited 45 s for nothing before, 04/12)
  state.tools["mobile-builder-open"] = () => ok({ status: "stopped", ready: false, wait: false, studioMode: false, webStudio: false,
    message: "This engine runs no Studio (a server): it has no development viewer to open or wait for. The viewer of an application runs in a Studio.", viewerHomeUrl: "", browserControlHint: "" });
  const stopped = await run(["view"]);
  assert.equal(stopped.code, 1);
  assert.equal(stopped.stdout, "");
  assert.equal(stopped.stderr, "This engine runs no Studio (a server): it has no development viewer to open or wait for. The viewer of an application runs in a Studio.\n");
});

test("build waits for a running build, and says why an engine cannot build", async () => {
  state.tools["mobile-builder-build"] = args => args.buildId
    ? ok({ status: "success", project: "Bonjour", buildId: "b1", applicationPath: "/convertigo/projects/Bonjour/DisplayObjects/mobile/", durationMs: 61000, errors: [] })
    : ok({ status: "running", project: "Bonjour", buildId: "b1" });
  const r = await run(["build"]);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, "success: /convertigo/projects/Bonjour/DisplayObjects/mobile/ (61 s)\n");
  assert.deepEqual(calls("mobile-builder-build"), [{ project: "Bonjour", waitSec: 40 }, { project: "Bonjour", buildId: "b1", waitSec: 40 }]);
  // a build longer than the wait goes on in the engine: c8o stops waiting under the 120 s of an agent's shell
  state.tools["mobile-builder-build"] = () => ok({ status: "running", project: "Bonjour", buildId: "b2" });
  const running = await run(["build"], { env: { C8O_BUILD_WAIT_MS: "10000" } });
  assert.equal(running.code, 1);
  assert.equal(running.stderr, "running (b2): the build goes on in the engine; c8o build again waits for it.\n");
  const last = calls("mobile-builder-build").slice(-1)[0];
  assert.ok(last.waitSec <= 5 && !last.buildId, JSON.stringify(last));
  state.tools["mobile-builder-build"] = () => ok({ status: "unsupported", project: "Bonjour", applicationPath: "/convertigo/projects/Bonjour/DisplayObjects/mobile/", errors: [],
    message: "This engine has no production build entry point for tools (WsBuilder.buildForServer, Convertigo 8.5).", next: "Before a deployment, ask the user to run the production build in the Studio." });
  const unsupported = await run(["build"]);
  assert.equal(unsupported.code, 1);
  assert.match(unsupported.stderr, /^unsupported: .*\nThis engine has no production build entry point.*\nBefore a deployment/);
});

// where an object is in the files, to read or replace its lines (07/12: an agent spent requests on sed and awk ranges)
test("where gives the file and lines of an object from the files alone, with close names when none matches", async () => {
  // one level down: a project right under root would be the only project of root for the other tests
  const dir = path.join(tmp("where"), "Bonjour");
  fs.cpSync(path.join(__dirname, "..", "fixtures", "project-source-sync", "Bonjour"), dir, { recursive: true });
  fs.renameSync(path.join(dir, "c8oProject.yaml.fixture"), path.join(dir, "c8oProject.yaml"));
  const before = state.requests.length;
  const noEngine = { env: { C8O_URL: undefined, CONVERTIGO_MCP_TOKEN: undefined }, cwd: path.join(dir, "_c8oProject", "sequences") };
  const step = await run(["where", "ExtractUser"], noEngine);
  assert.equal(step.code, 0, step.stderr);
  assert.equal(step.stdout, "_c8oProject/sequences/chercher.yaml:7-16 Bonjour.chercher.ExtractUser [steps.XMLCopyStep]\n");
  // an object held by its own file spans it, with the line that references it
  assert.equal((await run(["where", "chercher"], noEngine)).stdout,
    "_c8oProject/sequences/chercher.yaml:1-18 Bonjour.chercher [sequences.GenericSequence] (its line: c8oProject.yaml:10)\n");
  // a name used by several objects gives each; the end of a path narrows it
  const all = await run(["where", "numero"], noEngine);
  assert.equal(all.stdout.trim().split("\n").length, 4);
  assert.equal((await run(["where", "chercher.numero"], noEngine)).stdout,
    "_c8oProject/sequences/chercher.yaml:17-18 Bonjour.chercher.numero [variables.RequestableVariable]\n");
  // a page control: its block, the | block of its beanData included
  const control = await run(["where", "NumeroInput"], noEngine);
  const [, file, start, end] = /^(\S+):(\d+)-(\d+) /.exec(control.stdout);
  const lines = fs.readFileSync(path.join(dir, file), "utf8").split("\n").slice(Number(start) - 1, Number(end));
  assert.match(lines[0], /^ {2}↓NumeroInput \[ngx\.components\.UIDynamicElement-\d+\]: $/);
  assert.ok(lines.some(l => l.includes('"DoubleBinding"')) && lines.slice(1).every(l => /^ {4}/.test(l)));
  const none = await run(["where", "Extract"], noEngine);
  assert.equal(none.code, 1);
  assert.equal(none.stderr, "No object Extract in Bonjour. Close: Bonjour.chercher.ExtractUser.\n");
  // a referenced file that is missing is said, not given as lines 1-0
  fs.renameSync(path.join(dir, "_c8oProject", "sequences", "chercher.yaml"), path.join(dir, "chercher.bak"));
  assert.equal((await run(["where", "chercher"], noEngine)).stdout,
    "_c8oProject/sequences/chercher.yaml (missing file) Bonjour.chercher [sequences.GenericSequence] (its line: c8oProject.yaml:10)\n");
  // the standard YAML of 8.5 has no ↓ line: refused, never "no object"
  const standard = path.join(tmp("where85"), "Std");
  fs.mkdirSync(standard, { recursive: true });
  fs.writeFileSync(path.join(standard, "c8oProject.yaml"), "convertigo: 8.5.0.m006\n↓Std [core.Project]: \n  ↓chercher [sequences.GenericSequence]: sequences/chercher.yaml\n");
  const std = await run(["where", "chercher"], { ...noEngine, cwd: standard });
  assert.equal(std.code, 1);
  assert.match(std.stderr, /^Std is in the standard YAML format of Convertigo 8\.5, which c8o where does not read/);
  assert.equal(state.requests.length, before, "no engine call");
  assert.equal((await run(["where", "x"], { ...noEngine, cwd: root })).code, 2);
});

// c8o maps the engine's words to its commands (CLI_WORDS): each text it maps is still the engine's, or the mapping
// silently stops (Fable, 07/12)
test("each engine text c8o maps to a command is still in the engine's sources", () => {
  const source = rel => fs.readFileSync(path.join(__dirname, "..", "..", rel), "utf8");
  const mapped = [
    ["js/project_source_sync.js", "then call project-source-sync again."],
    ["js/project_source_sync.js", "No file changed since the last project-source-sync,"],
    ["js/project_source_sync.js", "Save them first (project-save), or call again with force=true to let the files win."],
    ["js/tools_project_lint.js", "list what this conversation changed with project-changes {project:\\\"\" +"]
  ];
  for (const [rel, text] of mapped) assert.ok(source(rel).includes(text), rel + " says " + text);
  const block = /const CLI_WORDS = \[([\s\S]*?)\n\];/.exec(source("cli/c8o.mjs"))[1];
  assert.equal((block.match(/^  \[\//gm) || []).length, mapped.length, "one engine text per mapping");
});

test("lint, palette and describe print what an agent reads", async () => {
  state.tools["project-lint"] = () => ok({ project: "Bonjour", scanned: 82, truncated: false, counts: { bySeverity: { error: 0, warning: 1, info: 0 } },
    textReview: { skipped: "No text review: checkTexts is false." },
    findings: [{ rule: "NGX-I18N-KEY", severity: "warning", qname: "Bonjour.Application.NgxApp.mn:Menu.Header.ToolBar.BarTitle.Text", message: "i18n is on, so \"Navigation\" is a translation key.", fix: "Add the i18n files." }] });
  const lint = await run(["lint"]);
  assert.equal(lint.code, 0, lint.stderr);
  assert.equal(lint.stdout, "warning NGX-I18N-KEY Bonjour.Application.NgxApp.mn:Menu.Header.ToolBar.BarTitle.Text: i18n is on, so \"Navigation\" is a translation key.\n" +
    "  fix: Add the i18n files.\n1 finding(s): 0 error(s), 1 warning(s), 0 info.\nNo text review: checkTexts is false.\n");
  assert.deepEqual(calls("project-lint")[0], { project: "Bonjour", checkTexts: false });
  state.tools["project-lint"] = () => ok({ project: "Bonjour", counts: { bySeverity: { error: 0, warning: 0, info: 1 } },
    findings: [{ rule: "NEXT-REPORT-CHANGES", severity: "info", qname: "Bonjour", message: "No error left. Before the final report, list what this conversation changed with project-changes {project:\"Bonjour\"}." }] });
  const clean = await run(["lint"]);
  assert.equal(clean.stdout, "info NEXT-REPORT-CHANGES Bonjour: No error left. Before the final report, list what this conversation changed with c8o project-changes --project Bonjour.\n" +
    "1 finding(s): 0 error(s), 0 warning(s), 1 info.\n");

  state.tools["palette-list"] = () => ok({ categories: [{ name: "Javascript steps", items: [{ name: "JsonSource", className: "steps.JsonSourceStep", shortDescription: "Defines a step extracting a JSON typed XML structure." }] }], returned: 1, total: 1 });
  const palette = await run(["palette", "Json", "--target", "Bonjour.chercher"]);
  assert.equal(palette.code, 0);
  assert.equal(palette.stdout, "Javascript steps:\n  steps.JsonSourceStep: JsonSource — Defines a step extracting a JSON typed XML structure.\n");
  assert.deepEqual(calls("palette-list")[0], { target: "Bonjour.chercher", limit: 500, filter: "Json" });
  await run(["palette"]);
  assert.deepEqual(calls("palette-list")[1], { target: "Bonjour", limit: 500 });

  state.tools["palette-describe"] = () => ok({ entry: { className: "steps.SimpleStep", name: "Sequence JS" }, propertyHints: [{ name: "expression", defaultValue: "//todo" }] });
  const describe = await run(["describe", "steps.SimpleStep"]);
  assert.equal(describe.stdout, '{"entry":{"className":"steps.SimpleStep","name":"Sequence JS"},"propertyHints":[{"name":"expression","defaultValue":"//todo"}]}\n');
  assert.deepEqual(calls("palette-describe")[0], { className: "steps.SimpleStep" });
});

// The marketplace (decision of 04/12): a new project starts from a template imported from the marketplace, a library is
// found by a capability word and referenced by its import. Answers shaped as those of marketplace-list and
// marketplace-import (js/marketplace.js).
test("marketplace lists the libraries of a capability word, then the entries; --topic filters", async () => {
  state.tools["marketplace-list"] = () => ok({ query: "csv", returned: 2, total: 2, hasMore: true,
    capabilities: [{ capability: "CSV export", words: ["csv"], libraries: ["lib_csv_response: A sequence that answers CSV."] }],
    entries: [{ name: "lib_csv_response", description: "CSV responses.", status: "available", topics: ["library", "export"], use: "Return a CSV file." },
      { name: "template_ngxBuilderIonic", description: "NGX starter.", status: "available", topics: ["starter"] }],
    suggestions: [], warnings: [] });
  const list = await run(["marketplace", "csv"]);
  assert.equal(list.code, 0, list.stderr);
  assert.equal(list.stdout, "capability CSV export: lib_csv_response\n" +
    "lib_csv_response [available] (library, export): CSV responses.\n  use: Return a CSV file.\n" +
    "template_ngxBuilderIonic [available] (starter): NGX starter.\nMore entries: a more precise word, or --json.\n");
  assert.deepEqual(calls("marketplace-list")[0], { limit: 20, search: "csv" });
  await run(["marketplace", "--topic", "starter"]);
  assert.deepEqual(calls("marketplace-list")[1], { limit: 20, topics: "starter" });
  state.tools["marketplace-list"] = () => ok({ returned: 0, total: 0, hasMore: false, entries: [] });
  assert.equal((await run(["marketplace", "zzz"])).stdout, "Nothing in the marketplace for zzz.\n");
});

test("import of a template makes a new project; --name and --into together are a usage error", async () => {
  state.tools["marketplace-import"] = args => ok({ status: "ready", importKind: "starter", importedProjectName: args.importedProjectName,
    library: "template_ngxBuilderIonic", projectDir: "/ws/projects/" + args.importedProjectName, importStatus: "imported", imported: true,
    referenceAdded: false, warnings: [] });
  const r = await run(["import", "template_ngxBuilderIonic", "--name", "Hello"]);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, "Hello: imported from the marketplace (template_ngxBuilderIonic), starter, in /ws/projects/Hello.\n" +
    "Its files are the project: edit them in that folder (c8o finds the project there, or add --project Hello), then c8o sync.\n");
  assert.deepEqual(calls("marketplace-import")[0], { project: "template_ngxBuilderIonic", importedProjectName: "Hello" });
  assert.deepEqual(calls("project-source-sync"), [], "a new project saves no other project: no check first");
  const both = await run(["import", "template_ngxBuilderIonic", "--name", "Hello", "--into", "Bonjour"]);
  assert.equal(both.code, 2);
  assert.match(both.stderr, /--name imports a template as a new project, --into references a library/);
  state.tools["marketplace-import"] = () => ok({ status: "failed", importStatus: "error", importMessage: "Starter project 'template_ngxBuilderIonic' requires importedProjectName.", warnings: [] });
  const failedImport = await run(["import", "template_ngxBuilderIonic", "--into", "Bonjour"].slice(0, 2), { env: { C8O_PROJECT: undefined }, cwd: root });
  assert.equal(failedImport.code, 1);
  assert.match(failedImport.stderr, /requires importedProjectName/);
});

test("import of a library into the project waits for a sync: the import saves the project from memory", async () => {
  let status = "checked";
  state.tools["project-source-sync"] = args => ok({ project: args.project, status, reloaded: false, changed: { changed: ["c8oProject.yaml"], added: [], removed: [] }, errors: [], warnings: [] });
  state.tools["marketplace-import"] = args => ok({ status: "ready", importKind: "library", importedProjectName: "lib_csv_response", library: "lib_csv_response",
    projectDir: "/ws/projects/lib_csv_response", importStatus: "imported", imported: true, addReference: true, referenceAdded: true, referenceName: "lib_csv_response", warnings: [] });
  const refused = await run(["import", "lib_csv_response"]);
  assert.equal(refused.code, 1);
  assert.equal(refused.stderr, "Bonjour: its files differ from the last c8o sync. The import saves Bonjour from memory, which would overwrite them: c8o sync first, then c8o import lib_csv_response.\n");
  assert.deepEqual(calls("project-source-sync")[0], { project: "Bonjour", dryRun: true });
  assert.deepEqual(calls("marketplace-import"), [], "nothing imported");
  status = "unchanged";
  const done = await run(["import", "lib_csv_response", "--into", "Bonjour"]);
  assert.equal(done.code, 0, done.stderr);
  assert.equal(done.stdout, "lib_csv_response: imported from the marketplace, library, in /ws/projects/lib_csv_response.\n" +
    "Bonjour: references lib_csv_response now (lib_csv_response); the import saved Bonjour: read c8oProject.yaml again before editing it.\n");
  assert.deepEqual(calls("marketplace-import")[0], { project: "lib_csv_response", targetProject: "Bonjour" });
});

test("a sync of a folder the Studio does not know says how to start the project", async () => {
  state.tools["project-source-sync"] = args => ok({ project: args.project, status: "notInStudio", reloaded: false, changed: { changed: [], added: ["c8oProject.yaml"], removed: [] }, errors: [], warnings: [],
    message: "'Bonjour' is not a project of this Studio: nothing was loaded." });
  const r = await run(["sync"]);
  assert.equal(r.code, 1);
  assert.match(r.stdout, /Bonjour: notInStudio\. 'Bonjour' is not a project of this Studio: nothing was loaded\.\nWith c8o: c8o marketplace --topic starter, then c8o import <template> --name Bonjour\.\n$/);
});

test("a sync the engine does not answer in time stops before the agent's shell does, and says what to do", async () => {
  state.tools["project-source-sync"] = args => ({ delayMs: 3000, result: { structuredContent: { project: args.project, status: "reloaded" }, content: [] } });
  const started = Date.now();
  const r = await run(["sync"], { env: { C8O_SYNC_TIMEOUT_MS: "400" } });
  assert.equal(r.code, 2);
  assert.ok(Date.now() - started < 2500, "the client gave up before the answer");
  assert.match(r.stderr, /^c8o: No answer from the engine in 400 ms\. The engine may still be loading the project, and it holds its writes meanwhile: do not start another sync at once\. Wait a minute, then run c8o sync again; if it does not answer either, stop and report it with what c8o log-view level=ERROR gives\.\n$/);
  const check = await run(["check"], { env: { C8O_SYNC_TIMEOUT_MS: "400" } });
  assert.equal(check.code, 2);
  assert.match(check.stderr, /then run c8o check again;/);
});

test("a sync of a Mobile Builder template folder says it is not a project and how to start one", async () => {
  state.tools["project-source-sync"] = args => ok({ project: args.project, status: "template", reloaded: false, changed: { changed: [], added: [], removed: [] }, errors: [], warnings: [],
    message: "'mobilebuilder_tpl_8_4_0_ngx_legacy' is a template the Mobile Builder copies to build NGX apps, not a project to edit: nothing was checked or loaded." });
  const r = await run(["sync"]);
  assert.equal(r.code, 1);
  assert.match(r.stdout, /: template\. 'mobilebuilder_tpl_8_4_0_ngx_legacy' is a template [^\n]*\nWith c8o: c8o import template_ngxBuilderIonic --name <Project>, then work in the folder it prints\.\n$/);
});

test("guide reads a guide by name, path or URI, and says when one is missing", async () => {
  const read = [];
  state.rpc["resources/read"] = params => {
    read.push(params.uri);
    if (params.uri.endsWith("/inconnu")) {
      return { error: { code: "-1", message: "An exception occured while executing step",
        details: "Unable to evaluate step expression code for 'expression' property or variable.\nStep: \"LoadResource (priority:1762971755547)\"\nA Javascript error has occured: Error: Resource not found: convertigo://guides/inconnu (expression#15)" } };
    }
    return { result: { contents: [{ uri: params.uri, mimeType: "text/markdown", text: "# Guide " + params.uri }] } };
  };
  const def = await run(["guide"]);
  assert.equal(def.code, 0, def.stderr);
  assert.equal(def.stdout, "# Guide convertigo://guides/yaml-editing\n");
  await run(["guide", "start"]);
  await run(["guide", "resources/convertigo-json-quickref.md"]);
  await run(["guide", "convertigo://skills/convertigo-generalist/SKILL.md"]);
  // a section as c8o guides prints it and the skill writes it (yaml-editing/sequence), or with its guides/ root
  await run(["guide", "yaml-editing/sequence"]);
  await run(["guide", "guides/http-app/ngx-page"]);
  assert.deepEqual(read.slice(1), ["convertigo://guides/start", "convertigo://resources/convertigo-json-quickref", "convertigo://skills/convertigo-generalist/SKILL.md",
    "convertigo://guides/yaml-editing/sequence", "convertigo://guides/http-app/ngx-page"]);
  const missing = await run(["guide", "inconnu"]);
  assert.equal(missing.code, 1);
  assert.equal(missing.stderr, "Resource not found: convertigo://guides/inconnu\nc8o guides lists the guides.\n");
});

test("guides lists every page of the resources", async () => {
  state.rpc["resources/list"] = params => params.cursor === "2"
    ? { result: { resources: [{ uri: "convertigo://resources/convertigo-json-quickref", title: "Convertigo JSON Steps Quickref" }] } }
    : { result: { nextCursor: "2", resources: [{ uri: "convertigo://guides/yaml-editing", title: "Convertigo YAML Editing" },
      { uri: "convertigo://guides/start/overview", title: "Start — Scope and route selection" }, { uri: "convertigo://guides/start", title: "Start" }] } };
  const r = await run(["guides"]);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, "yaml-editing: Convertigo YAML Editing\nstart: Start\nconvertigo://resources/convertigo-json-quickref: Convertigo JSON Steps Quickref\n");
  const sections = await run(["guides", "start"]);
  assert.equal(sections.stdout, "start/overview: Start — Scope and route selection\nstart: Start\n");
  const none = await run(["guides", "nothing"]);
  assert.equal(none.stdout, "No guide matches nothing.\n");
});

test("tools are listed from a cache; a generic tool gets typed arguments and its project", async () => {
  const listed = await run(["tools", "tree"]);
  assert.equal(listed.code, 0, listed.stderr);
  assert.equal(listed.stdout, "databaseobject-tree-get: Read a project tree.\n");
  await run(["tools"]);
  assert.equal(state.listCalls, 1);
  const help = await run(["help", "databaseobject-tree-get"]);
  assert.equal(help.stdout, "databaseobject-tree-get: Read a project tree. More.\n  project (string): Project name\n  qname (string, required)\n  depth (integer)\n  verbose (boolean)\n");
  state.tools["databaseobject-tree-get"] = args => ok({ qname: args.qname, children: [] });
  const r = await run(["databaseobject-tree-get", "qname=Bonjour.chercher", "depth=2", "verbose=false"]);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(calls("databaseobject-tree-get")[0], { qname: "Bonjour.chercher", depth: 2, verbose: false, project: "Bonjour" });
  assert.deepEqual(JSON.parse(r.stdout), { qname: "Bonjour.chercher", children: [] });
  const typed = await run(["databaseobject-tree-get", "qname=x", "depth=two"]);
  assert.equal(typed.code, 2);
  assert.match(typed.stderr, /depth= expects a integer value/);
  const unknown = await run(["no-such-tool"]);
  assert.equal(unknown.code, 2);
  assert.equal(unknown.stderr, "c8o: Unknown command or tool: no-such-tool. See c8o help and c8o tools.\n");
  assert.equal(calls("no-such-tool").length, 1, "a tool name the profile does not list is asked to the engine");
  state.tools["project-relaod"] = () => toolError(404, "Unknown tool project-relaod. Close tools: project-reload, project-source-sync. tools/list gives every tool.");
  const close = await run(["project-relaod"]);
  assert.equal(close.code, 2);
  assert.equal(close.stderr, "c8o: Unknown command or tool: project-relaod. Close tools: project-reload, project-source-sync. See c8o help and c8o tools.\n");
  const word = await run(["syncc"]);
  assert.equal(word.code, 2);
  assert.equal(calls("syncc").length, 0, "a word that is no tool name is a usage error at once");
});

// The yaml profile does not list the tools that change a project (databaseobject-delete is not in TOOL_LIST): the call
// still goes to the engine, which refuses it. It was "Unknown command or tool", exit 2, on 8.4.7 (04/12).
test("a writer refused by the yaml profile (HTTP 403) exits 1 with the engine's reason and the c8o way", async () => {
  state.tools["databaseobject-delete"] = () => toolError(403, "databaseobject-delete is not available in the yaml edit profile of this conversation: change the project by editing its YAML files.");
  const r = await run(["databaseobject-delete", "qname=Bonjour.chercher"]);
  assert.equal(r.code, 1);
  assert.equal(r.stdout, "");
  assert.equal(r.stderr, "databaseobject-delete is not available in the yaml edit profile of this conversation: change the project by editing its YAML files.\n" +
    "With c8o: edit the project files, then c8o sync (it checks and loads them).\n");
  assert.deepEqual(calls("databaseobject-delete")[0], { qname: "Bonjour.chercher" });
  const json = await run(["databaseobject-delete", "qname=Bonjour.chercher", "--json"]);
  assert.equal(json.code, 1);
  assert.equal(JSON.parse(json.stdout).isError, true);
});

test("an answer cut in pages is read whole; a printed text stays under 16,000 characters", async () => {
  const whole = { status: "ok", rows: Array.from({ length: 400 }, (_, i) => ({ i, text: "ligne é \"" + i + "\" " + "y".repeat(80) })) };
  state.tools["big-read"] = () => pages(whole, 3);
  const r = await run(["big-read", "--json"]);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).structuredContent, whole);
  assert.deepEqual(calls("answer-page"), [{ answerId: PAGES.id, page: 2 }, { answerId: PAGES.id, page: 3 }]);
  const printed = await run(["big-read"]);
  assert.equal(printed.code, 0);
  assert.ok(printed.stdout.length < 16000, String(printed.stdout.length));
  assert.match(printed.stdout, /\[c8o: shortened to \d+ of \d+ characters; --json prints the whole answer \(pipe it to node or jq\)\]\n$/);
  state.tools["big-read"] = () => ok({ partialAnswer: { tool: "big-read", kept: false, chars: 3000000, howTo: "too large to keep in pages: call big-read again with a narrower request.", text: "{" } });
  const lost = await run(["big-read"]);
  assert.equal(lost.code, 2);
  assert.match(lost.stderr, /too large to read whole: too large to keep in pages/);
});

test("the token never shows, and a broken or unreachable engine exits 2", async () => {
  state.tools["project-source-sync"] = () => toolError(200, "Bearer " + TOKEN + " is not valid here");
  const masked = await run(["sync"]);
  assert.equal(masked.code, 1);
  assert.doesNotMatch(masked.stdout + masked.stderr, new RegExp(TOKEN));
  assert.match(masked.stdout + masked.stderr, /Bearer <token> is not valid here/);
  state.rpc["tools/call"] = () => ({ raw: "<html>Internal error</html>", status: 500 });
  const broken = await run(["sync"]);
  assert.equal(broken.code, 2);
  assert.equal(broken.stderr, "c8o: No JSON-RPC answer from the engine (HTTP 500).\n");
  const down = await run(["sync"], { env: { C8O_URL: "http://127.0.0.1:9/convertigo/api/mcp" } });
  assert.equal(down.code, 2);
  assert.match(down.stderr, /^c8o: Cannot reach the engine/);
  const noEndpoint = await run(["sync"], { env: { C8O_URL: undefined } });
  assert.equal(noEndpoint.code, 2);
  assert.match(noEndpoint.stderr, /No endpoint: set C8O_URL/);
});

test("the configuration file gives the endpoint, the token file, the project and the app endpoint", async () => {
  const dir = tmp("config");
  const tokenFile = path.join(dir, "token");
  fs.writeFileSync(tokenFile, TOKEN + "\n");
  const config = path.join(dir, "c8o.json");
  fs.writeFileSync(config, JSON.stringify({ url: `http://127.0.0.1:${port}/convertigo/api/mcp`, tokenFile, project: "Autre", headers: { "X-Conversation": "c1" } }));
  state.app = () => ({ status: 200, body: { ok: 1 } });
  const r = await run(["call", "chercher"], { cwd: root, env: { C8O_URL: undefined, CONVERTIGO_MCP_TOKEN: undefined, C8O_CONFIG: config } });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(state.requests[0].path, "/convertigo/projects/Autre/.json");
  state.tools["project-source-sync"] = () => ok({ ...RELOADED, project: "Autre", warnings: [], changed: { changed: [], added: [], removed: [] } });
  await run(["sync"], { cwd: root, env: { C8O_URL: undefined, CONVERTIGO_MCP_TOKEN: undefined, C8O_CONFIG: config } });
  const q = state.requests.at(-1);
  assert.equal(q.headers.authorization, "Bearer " + TOKEN);
  assert.equal(q.headers["x-conversation"], "c1");
  assert.deepEqual(q.rpc.params.arguments, { project: "Autre" });
});

test("no fallback to a shared configuration file when C8O_CONFIG is set or the token comes from the host", async () => {
  // ~/.c8o.json (like /c8o/c8o.json, C:\c8o\c8o.json on Windows) names another server: it must never get the token
  const other = `http://127.0.0.1:${port}/other/api/mcp`;
  fs.writeFileSync(path.join(home, ".c8o.json"), JSON.stringify({ url: other }));
  state.tools["project-source-sync"] = () => ok({ ...RELOADED, warnings: [] });
  const dir = tmp("config");
  const missing = path.join(dir, "missing.json");
  const broken = path.join(dir, "broken.json");
  fs.writeFileSync(broken, "{\"url\": ");
  const notObject = path.join(dir, "list.json");
  fs.writeFileSync(notObject, "[]");
  for (const [config, why] of [[missing, /ENOENT/], [broken, /JSON|Unexpected/], [notObject, /not a JSON object/]]) {
    for (const env of [{ C8O_URL: "", C8O_CONFIG: config }, { C8O_URL: "", C8O_CONFIG: config, CONVERTIGO_MCP_TOKEN: undefined }]) {
      reset();
      state.tools["project-source-sync"] = () => ok({ ...RELOADED, warnings: [] });
      const r = await run(["sync"], { env });
      assert.equal(r.code, 2, r.stdout);
      assert.match(r.stderr, new RegExp("^c8o: C8O_CONFIG names " + config.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")));
      assert.match(r.stderr, why);
      assert.equal(state.requests.length, 0);
    }
  }
  // the host's token without C8O_CONFIG nor C8O_URL: stop, rather than read ~/.c8o.json
  reset();
  const host = await run(["sync"], { env: { C8O_URL: "" } });
  assert.equal(host.code, 2, host.stdout);
  assert.match(host.stderr, /^c8o: No endpoint: set C8O_URL, or C8O_CONFIG to a file with a url\. The host's token \(CONVERTIGO_MCP_TOKEN\) goes nowhere else/);
  assert.doesNotMatch(host.stderr, new RegExp(TOKEN));
  assert.equal(state.requests.length, 0);
  // the host's token and C8O_URL: nothing of ~/.c8o.json is taken (project, headers)
  fs.writeFileSync(path.join(home, ".c8o.json"), JSON.stringify({ url: other, project: "Autre", headers: { "X-Shared": "1" } }));
  reset();
  state.tools["project-source-sync"] = () => ok({ ...RELOADED, warnings: [] });
  const withUrl = await run(["sync"], { cwd: root, env: { C8O_CONFIG: undefined } });
  assert.notEqual(withUrl.code, 0, "no project: the one of ~/.c8o.json is not taken");
  assert.equal(state.requests.filter(q => q.path !== "/convertigo/api/mcp" || q.headers["x-shared"]).length, 0);
  // c8o version shows the error of the file C8O_CONFIG names, after its own version
  const version = await run(["version"], { env: { C8O_URL: "", C8O_CONFIG: missing } });
  assert.equal(version.code, 2);
  assert.match(version.stderr, /^c8o: C8O_CONFIG names /);
  // without a host token, a hand-run c8o still reads ~/.c8o.json (where no /c8o/c8o.json is read first)
  if (fs.existsSync("/c8o/c8o.json")) return;
  reset();
  state.tools["project-source-sync"] = () => ok({ ...RELOADED, warnings: [] });
  const tokenFile = path.join(dir, "token");
  fs.writeFileSync(tokenFile, TOKEN + "\n");
  fs.writeFileSync(path.join(home, ".c8o.json"), JSON.stringify({ url: `http://127.0.0.1:${port}/convertigo/api/mcp`, tokenFile }));
  const hand = await run(["sync"], { env: { C8O_URL: "", CONVERTIGO_MCP_TOKEN: undefined } });
  assert.equal(hand.code, 0, hand.stderr);
  assert.equal(state.requests.at(-1).path, "/convertigo/api/mcp");
  assert.equal(state.requests.at(-1).headers.authorization, "Bearer " + TOKEN);
});

test("skill prints the skill the engine renders, or installs it in a skills folder", async () => {
  const SKILL_TEXT = "---\nname: convertigo-legacy-cli\ndescription: Edit a legacy project as files with c8o.\n---\n\n# Convertigo legacy projects with c8o\n";
  state.rpc["resources/read"] = params => params.uri === "convertigo://skills/convertigo-legacy-cli"
    ? { result: { contents: [{ uri: params.uri, mimeType: "text/markdown", text: SKILL_TEXT }] } }
    : { error: { code: -32002, message: "Resource not found: " + params.uri } };
  const printed = await run(["skill"]);
  assert.equal(printed.code, 0);
  assert.equal(printed.stdout, SKILL_TEXT);
  const dir = tmp("skills");
  const installed = await run(["skill", "--install", dir]);
  assert.equal(installed.code, 0);
  assert.equal(installed.stdout.trim(), path.join(dir, "convertigo-legacy-cli", "SKILL.md"));
  assert.equal(fs.readFileSync(path.join(dir, "convertigo-legacy-cli", "SKILL.md"), "utf8"), SKILL_TEXT);
  const usage = await run(["help", "skill"]);
  assert.equal(usage.code, 0);
  assert.match(usage.stdout, /c8o skill \[--install <dir>\]/);
  // an engine that serves another text there: nothing written, a protocol error
  state.rpc["resources/read"] = () => ({ result: { contents: [{ uri: "x", text: "# Something else\n" }] } });
  const other = tmp("skills");
  const wrong = await run(["skill", "--install", other]);
  assert.equal(wrong.code, 2);
  assert.match(wrong.stderr, /serves no convertigo-legacy-cli skill/);
  assert.ok(!fs.existsSync(path.join(other, "convertigo-legacy-cli")));
  // an MCP without the skill (before 04/12): its refusal, exit 1
  state.rpc["resources/read"] = params => ({ error: { code: -32002, message: "Resource not found: " + params.uri } });
  const missing = await run(["skill"]);
  assert.equal(missing.code, 1);
  assert.match(missing.stderr, /Resource not found: convertigo:\/\/skills\/convertigo-legacy-cli/);
});

test("sub-agents are neither listed nor called", async () => {
  const listed = await run(["tools"]);
  assert.equal(listed.code, 0);
  assert.match(listed.stdout, /requestable-execute/);
  assert.doesNotMatch(listed.stdout, /subagent-run|browser-verify/);
  for (const name of ["subagent-run", "browser-verify"]) {
    const refused = await run([name, "task=prove the page"]);
    assert.equal(refused.code, 1, name);
    assert.match(refused.stderr, new RegExp("^" + name + ": no sub-agent with c8o\\. Build and prove the project yourself"));
    assert.deepEqual(calls(name), []);
    const help = await run(["help", name]);
    assert.equal(help.code, 2, name);
  }
});

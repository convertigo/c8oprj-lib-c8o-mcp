#!/usr/bin/env node
// c8o: command line for a legacy-format Convertigo project edited as files (prototype).
// The agent edits c8oProject.yaml, _c8oProject/** and js/** with its own tools; c8o checks and loads them
// (project-source-sync), runs, calls and views the project. A thin client of the Convertigo MCP endpoint (/api/mcp) in
// the yaml edit profile, where no tool changes a project: each command is a tools/call (or a resources/read for a
// guide), printed as plain text. No dependency: Node 18+ (global fetch).
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, renameSync, statSync, existsSync, readdirSync } from "node:fs";
import { tmpdir, homedir, userInfo } from "node:os";
import { join, resolve, dirname, isAbsolute } from "node:path";

const VERSION = "0.1.0";
// Vibe sets aside a tool output over about 16,000 characters and shows its model about 8,000 of it (head and tail):
// a printed text stays under this, the rest is said to be behind --json.
const MAX_OUTPUT = 15000;
const COMMON_OPTIONS = "Options: --json (the whole answer as JSON, never shortened), --project <name>, -- (end of options).";
const COMMAND_USAGE = `  c8o check [path...]          check the project files (line grammar, classes, parents, properties, values, names,
                               priorities, references, step sources), each fault with its file:line; loads nothing
                               --force checks even when no file changed since the last sync
  c8o sync [path...]           check them, then load them in the engine only if they pass; nothing is loaded while a
                               fault remains, nor while the project has changes in memory not saved (--force lets the
                               files win: those changes are lost)
                               a path only names its project: the check covers every file of the project
  c8o run <sequence> [k=v...]  run a sequence (or project.connector.transaction) in the engine, without a user session;
                               as a signed-in user: c8o requestable-execute
                               requestable=<Project>.<sequence> authenticatedUser=<id> variables:='{"k":"v"}'
                               k:=<json> for a typed value, --input '<json>' for the whole input (k=v wins); the
                               payload is printed whole as JSON on stdout (pipe it to node or jq), notes on stderr
  c8o call <sequence> [k=v...] call a sequence over HTTP as the app does (POST .json), in a session kept between calls
                               (cookie jar): sign in with the app's own sign-in sequence first; --as <name> keeps
                               several sessions; --end ends the session with this call; --anonymous sends and keeps no
                               cookie (__removeSession=true); --json prints status, received cookie names and body
                               after a c8o sync that loaded the files, a session calls in a new context (__context):
                               it sees the change and stays signed in
  c8o session end|show         end the session (__removeSession, frees its licence session) or show its cookies' names
                               (--as <name> selects the session)
  c8o session cookie           the session's cookies for the browser, as JSON for Playwright's addCookies (--as <name>,
                               --url <viewer URL> when the browser reaches the server at another address)
  c8o view                     start or reconnect to the app's viewer (the NGX builder of the Studio) and print its URL
                               on the first line, then its compile errors; --restart restarts a stuck builder
  c8o build                    the production build of the app (DisplayObjects/mobile), waited for
  c8o lint                     known build and run pitfalls of the project, each with its fix
  c8o palette [word]           the classes that can be created under --target <qname> (default: the project)
  c8o describe <class>         properties, defaults and hints of a class (as palette gives it, e.g. steps.SimpleStep)
  c8o marketplace [word]       search the marketplace: templates to start a project, libraries (a capability word such as
                               csv, pdf, chart or login lists the libraries that provide it); --topic starter|library
  c8o import <entry>           import a marketplace entry: a template as a new project (--name <Project>; an NGX app:
                               template_ngxBuilderIonic), or a library referenced by --into <project> (default: the
                               project); the import saves that project: refused while its files differ from the last
                               c8o sync
  c8o where <name|path>        the file and lines of an object, from the project files (no engine): its name, or the
                               end of its path (chercher.ExtractUser); paths from the project folder, as sed -n
                               <start>,<end>p <file> reads them there; run it again after an edit moves the lines
  c8o guide [name|uri]         a guide (default: yaml-editing, the rules of the files)
  c8o guides [word]            the guides; with a word, their sections (drawers) too, filtered
  c8o tools [word]             list the engine tools of this profile
  c8o skill [--install <dir>]  the skill of this mode for an agent (convertigo-legacy-cli), printed, or written as
                               <dir>/convertigo-legacy-cli/SKILL.md
  c8o version                  print the CLI version, then the engine's when one is configured (--version: the CLI)
  c8o help <command or tool>   usage of a local command or arguments of an engine tool
  c8o <tool> [k=v | k:=json]   call any tool of c8o tools; the project is added when the tool takes one`;
const USAGE = `c8o ${VERSION} (legacy projects): edit the project files, then check, sync, run and view them.

${COMMAND_USAGE}

${COMMON_OPTIONS}
Exit code: 0 ok, 1 refused or failed, 2 usage, connection or protocol error.
In a pipe the shell reports the last command: use set -o pipefail to keep c8o's status.
Paths are project-relative: c8oProject.yaml, _c8oProject/<kind>/<name>.yaml, js/<file>.js.`;

// Options and key=value arguments each command accepts (positional: number allowed).
const COMMANDS = {
  check: { pos: Infinity, bool: ["force"], kv: false },
  sync: { pos: Infinity, bool: ["force"], kv: false },
  run: { pos: 1, min: 1, flags: ["input"], kv: true },
  call: { pos: 1, min: 1, flags: ["input", "as"], bool: ["end", "anonymous"], kv: true },
  session: { pos: 1, min: 1, flags: ["as", "url"], kv: false },
  view: { pos: 0, bool: ["restart"], kv: false },
  build: { pos: 0, kv: false },
  lint: { pos: 0, kv: false },
  palette: { pos: 1, flags: ["target"], kv: false },
  describe: { pos: 1, min: 1, kv: false },
  marketplace: { pos: 1, flags: ["topic"], kv: false },
  import: { pos: 1, min: 1, flags: ["name", "into"], kv: false },
  where: { pos: 1, min: 1, kv: false },
  guide: { pos: 1, kv: false },
  guides: { pos: 1, kv: false },
  tools: { pos: 1, kv: false },
  skill: { pos: 0, flags: ["install"], kv: false },
  version: { pos: 0, kv: false },
  help: { pos: 1, kv: false },
};
const GENERIC = { pos: 0, flags: ["args"], kv: true };
// No sub-agent with c8o for now (decision D6 of the study): they run outside the conversation and its c8o, so c8o
// neither lists nor calls them.
const NO_SUBAGENTS = new Set(["subagent-run", "browser-verify"]);
const SKILL = "convertigo-legacy-cli";

class Usage extends Error {}
class Protocol extends Error {}

const CONFIG_FILES = "a configuration file (C8O_CONFIG, /c8o/c8o.json or ~/.c8o.json)";

// The configuration file. A file named by C8O_CONFIG is the only one read: if it cannot be read, c8o stops. A token
// given by the host (CONVERTIGO_MCP_TOKEN) goes only where the host says, C8O_URL or the file of C8O_CONFIG: the shared
// files could send it to another server. /c8o/c8o.json (a container's) is not read on Windows, where it is
// C:\c8o\c8o.json, a file any local user can create.
function configFile(hostToken) {
  const named = process.env.C8O_CONFIG;
  if (named) {
    let cfg;
    try { cfg = JSON.parse(readFileSync(named, "utf8")); } catch (e) {
      throw new Usage("C8O_CONFIG names " + named + ", which cannot be read (" + (e.code || e.message) + "). Fix the file or the variable: c8o reads no other configuration file.");
    }
    if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) throw new Usage("C8O_CONFIG names " + named + ", which is not a JSON object.");
    return cfg;
  }
  if (hostToken) return {};
  for (const f of [...(process.platform === "win32" ? [] : ["/c8o/c8o.json"]), join(homedir(), ".c8o.json")]) {
    try {
      const cfg = JSON.parse(readFileSync(f, "utf8"));
      if (cfg && typeof cfg === "object" && !Array.isArray(cfg)) return cfg;
    } catch { /* next */ }
  }
  return {};
}

function config() {
  // the token of the host (Tigo: CONVERTIGO_MCP_TOKEN, renewed with the process), then the file of the configuration
  let token = (process.env.CONVERTIGO_MCP_TOKEN || "").trim();
  const cfg = configFile(token);
  const url = process.env.C8O_URL || cfg.url;
  if (!url && token) throw new Usage("No endpoint: set C8O_URL, or C8O_CONFIG to a file with a url. The host's token (CONVERTIGO_MCP_TOKEN) goes nowhere else: /c8o/c8o.json and ~/.c8o.json are not read.");
  if (!url) throw new Usage("No endpoint: set C8O_URL or write " + CONFIG_FILES + " {\"url\": \".../convertigo/api/mcp\", \"project\": ...}.");
  const tokenFile = process.env.C8O_TOKEN_FILE || cfg.tokenFile;
  if (!token && tokenFile) token = readFileSync(tokenFile, "utf8").trim();
  // the projects' own HTTP endpoint (c8o call): configured, or next to the MCP endpoint (.../api/mcp -> .../projects)
  const app = process.env.C8O_APP_URL || cfg.app || (/\/api\/mcp\/?$/.test(new URL(url).pathname) ? url.replace(/\/api\/mcp\/?(\?.*)?$/, "/projects") : "");
  // where the browser reaches the server (c8o session cookie): configured, or the projects' own server
  const browser = process.env.C8O_BROWSER_URL || cfg.browser || app;
  // headers a host adds to each call of the engine (conversation, guidance version...): "headers" of the file,
  // C8O_HEADERS (a JSON object) over them
  const headers = { ...headerMap(cfg.headers, "\"headers\" of the configuration"), ...headerMap(process.env.C8O_HEADERS, "C8O_HEADERS") };
  return { url, app, browser, project: process.env.C8O_PROJECT || cfg.project || "", token, headers };
}

// The CLI's own headers: the yaml edit profile and the token of a host are not replaced.
const OWN_HEADERS = new Set(["content-type", "accept", "authorization", "x-convertigo-edit-profile"]);
function headerMap(value, origin) {
  if (value === undefined || value === null || value === "") return {};
  let map = value;
  if (typeof value === "string") {
    try { map = JSON.parse(value); } catch { map = null; }
  }
  if (!map || typeof map !== "object" || Array.isArray(map)) throw new Usage(origin + " needs a JSON object of header names and texts.");
  const out = {};
  for (const [name, text] of Object.entries(map)) {
    if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(name) || !["string", "number", "boolean"].includes(typeof text) || /[\r\n\0]/.test(String(text))) {
      throw new Usage(origin + ": " + name + " needs a header name and a text on one line.");
    }
    if (!OWN_HEADERS.has(name.toLowerCase())) out[name] = String(text);
  }
  return out;
}

function parseArgs(argv, spec) {
  const pos = [], kv = {}, flags = {};
  const plainKeys = new Set();
  let rest = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!rest && a === "--") { rest = true; continue; }
    if (!rest && a.startsWith("--")) {
      const name = a.slice(2);
      if (name === "json" || (spec.bool || []).includes(name)) { flags[name] = true; continue; }
      if (name === "project" || (spec.flags || []).includes(name)) {
        if (i + 1 >= argv.length || argv[i + 1].startsWith("--")) throw new Usage(a + " needs a value");
        flags[name] = argv[++i];
        continue;
      }
      throw new Usage("Unknown option " + a + ". See c8o help.");
    }
    const m = !rest && /^([A-Za-z_][\w.-]*)(:?=)([\s\S]*)$/.exec(a);
    if (m) {
      if (!spec.kv) throw new Usage(`${m[1]}${m[2]}… is not an argument of this command. See c8o help.`);
      if (m[2] === ":=") {
        try { kv[m[1]] = JSON.parse(m[3]); } catch { throw new Usage(`${m[1]}:= needs JSON, got: ${m[3]}`); }
        plainKeys.delete(m[1]);
      } else {
        kv[m[1]] = m[3];
        plainKeys.add(m[1]);
      }
      continue;
    }
    pos.push(a);
  }
  if (pos.length > spec.pos) throw new Usage(`Too many arguments: ${pos.slice(spec.pos).join(" ")}. See c8o help.`);
  if (pos.length < (spec.min || 0)) throw new Usage("Missing argument. See c8o help.");
  for (const k of ["input", "args"]) {
    if (flags[k] === undefined) continue;
    try { flags[k] = JSON.parse(flags[k]); } catch { throw new Usage(`--${k} needs JSON`); }
    if (!flags[k] || typeof flags[k] !== "object" || Array.isArray(flags[k])) throw new Usage(`--${k} needs a JSON object`);
  }
  return { pos, kv, flags, plainKeys };
}

// --- protocol --------------------------------------------------------------------------------------------------------

let rpcId = 0;
// timeout: {ms, hint}, the hint said when the engine does not answer in time (a sync, 04/12: a reload that never ends
// outlived the 120 s of the agent's shell, and the agent spent 10 minutes on the write it left held in the engine)
async function rpc(cfg, method, params, timeout = { ms: 900_000, hint: "" }) {
  const url = new URL(cfg.url);
  // the structured answer only (no text copy of it)
  url.searchParams.set("jsonOnly", "true");
  const headers = { ...cfg.headers, "Content-Type": "application/json", Accept: "application/json, text/event-stream",
    "X-Convertigo-Edit-Profile": "yaml" };
  if (cfg.token) headers.Authorization = "Bearer " + cfg.token;
  const id = ++rpcId;
  const late = () => new Protocol(`No answer from the engine in ${timeout.ms < 1000 ? timeout.ms + " ms" : Math.round(timeout.ms / 1000) + " s"}.` +
    (timeout.hint ? " " + timeout.hint : ""));
  let res;
  try {
    res = await fetch(url, { method: "POST", headers, redirect: "error",
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }), signal: AbortSignal.timeout(timeout.ms) });
  } catch (e) {
    if (e?.name === "TimeoutError") throw late();
    throw new Protocol("Cannot reach the engine (" + (e.cause?.code || e.name) + ").");
  }
  let text;
  try { text = await res.text(); } catch (e) {
    // the time limit also covers the body
    if (e?.name === "TimeoutError") throw late();
    throw new Protocol("The answer of the engine was cut (" + (e.cause?.code || e.name) + ").");
  }
  let data = null;
  try { data = JSON.parse(text); } catch {
    for (const line of text.split(/\r?\n/)) if (line.startsWith("data:")) { try { data = JSON.parse(line.slice(5)); } catch { /* next */ } }
  }
  // a refused or unknown tool is a JSON-RPC result with isError under HTTP 403 or 404: the answer is the result
  const valid = data && data.jsonrpc === "2.0" && (("result" in data) !== ("error" in data)) && (data.id === id || ("error" in data && data.id === null));
  if (!valid) throw new Protocol(`No JSON-RPC answer from the engine (HTTP ${res.status}).`);
  return data;
}

// A tool answer the endpoint cut in pages (js/mcp_answer_pages.js: {partialAnswer: {answerId, page, pages, text}}) is
// read whole: the texts of pages 1 to pages joined are the JSON of the answer.
async function call(cfg, name, args, timeout) {
  const data = await rpc(cfg, "tools/call", { name, arguments: args }, timeout);
  const partial = data?.result?.structuredContent?.partialAnswer;
  if (!partial || typeof partial.text !== "string" || name === "answer-page") return data;
  if (partial.kept === false || !partial.answerId) {
    throw new Protocol(`The answer of ${name} is too large to read whole: ${partial.howTo || "ask for less (a filter, a limit)."}`);
  }
  let text = partial.text;
  for (let page = 2; page <= partial.pages; page++) {
    const next = await rpc(cfg, "tools/call", { name: "answer-page", arguments: { answerId: partial.answerId, page } });
    const p = next?.result?.structuredContent?.partialAnswer;
    if (failed(next) || !p || p.page !== page || typeof p.text !== "string") {
      throw new Protocol(`Page ${page} of the answer of ${name} is missing: ${texts(next).join(" ") || "no page"}.`);
    }
    text += p.text;
  }
  let whole;
  try { whole = JSON.parse(text); } catch { throw new Protocol(`The pages of the answer of ${name} do not make one JSON.`); }
  return { ...data, result: { ...data.result, structuredContent: whole } };
}

// The tools of the profile, cached per endpoint and identity: tools/list is about 300 KB.
function cachePath(cfg) {
  const key = createHash("sha256").update([cfg.url, cfg.token, JSON.stringify(Object.entries(cfg.headers || {}).sort())].join("\n"))
    .digest("hex").slice(0, 16);
  return "legacy-tools-" + key + ".json";
}

async function tools(cfg, fresh) {
  const name = cachePath(cfg);
  if (!fresh) {
    try {
      const c = JSON.parse(readFileSync(join(privateDir(), name), "utf8"));
      if (Date.now() - c.at < 600_000 && Array.isArray(c.tools)) return c.tools;
    } catch { /* refresh */ }
  }
  const data = await rpc(cfg, "tools/list", {});
  if (data.error || !Array.isArray(data.result?.tools)) throw new Protocol("tools/list failed: " + (data.error?.message || "no list"));
  const list = data.result.tools.filter(t => !NO_SUBAGENTS.has(t.name))
    .map(t => ({ name: t.name, description: t.description || "", inputSchema: t.inputSchema }));
  try {
    const file = join(privateDir(), name);
    const tmp = file + "." + process.pid;
    writeFileSync(tmp, JSON.stringify({ at: Date.now(), tools: list }), { mode: 0o600 });
    renameSync(tmp, file);
  } catch { /* no cache */ }
  return list;
}

async function findTool(cfg, name) {
  return (await tools(cfg)).find(t => t.name === name) || (await tools(cfg, true)).find(t => t.name === name);
}

// --- rendering -------------------------------------------------------------------------------------------------------

function failed(data) {
  const r = data?.result;
  return !!(data?.error || r?.isError === true || (r?.structuredContent && typeof r.structuredContent.error === "object" && r.structuredContent.error));
}

// The message of a failed answer: a tool error ({code, message, details}), or a JSON-RPC error whose message only says
// that a step failed (its details name the cause: "Error: Resource not found: ...").
function errorText(data) {
  const e = data?.error || data?.result?.structuredContent?.error;
  if (!e) return "";
  if (typeof e !== "object") return String(e);
  let message = String(e.message || "");
  const cause = /(?:Error|Exception): ([^\n]*?)(?: \([\w./]+#\d+\))?$/m.exec(String(e.details || ""));
  if (cause && (!message || /exception occured while executing step/i.test(message))) message = cause[1];
  return message || JSON.stringify(e);
}

function texts(data) {
  const out = [];
  const error = errorText(data);
  if (error) out.push(error);
  for (const c of data?.result?.content || []) {
    if (c.type === "text" && c.text && !out.length) out.push(String(c.text));
  }
  return out;
}

function show(v) {
  return typeof v === "string" ? v : JSON.stringify(v);
}

function generic(data, indent = 2) {
  if (failed(data)) return texts(data).join("\n");
  const sc = data?.result?.structuredContent;
  if (sc !== undefined) return typeof sc === "string" ? sc : JSON.stringify(sc, null, indent);
  return (data?.result?.content || []).filter(c => c.type === "text").map(c => c.text).join("\n");
}

// A printed text over MAX_OUTPUT: its beginning, then where the rest is.
function bounded(text, more) {
  if (!text || text.length <= MAX_OUTPUT) return text;
  let cut = text.lastIndexOf("\n", MAX_OUTPUT - 200);
  if (cut < MAX_OUTPUT / 2) cut = MAX_OUTPUT - 200;
  return text.slice(0, cut) + `\n[c8o: shortened to ${cut} of ${text.length} characters; ${more || "--json prints the whole answer (pipe it to node or jq)"}]`;
}

// The engine's messages name the MCP calls; with c8o they are commands (07/12: an agent read "call
// project-source-sync again" and "project-changes {project:...}" in what c8o printed).
const CLI_WORDS = [
  [/call project-source-sync again/g, "run c8o sync again"],
  [/since the last project-source-sync/g, "since the last c8o sync"],
  // project-save is not a command of this mode (the yaml profile refuses it); the --force line follows
  [/Save them first \(project-save\), or call again with force=true to let the files win\./g, "Save them in the Studio first."],
  [/project-changes \{project:"([^"]*)"\}/g, "c8o project-changes --project $1"]
];
function cliWords(text) {
  return CLI_WORDS.reduce((t, [from, to]) => t.replace(from, to), String(text));
}

const SYNC_EXIT = { reloaded: 0, checked: 0, unchanged: 0 };

function issueLines(issue) {
  const where = issue.file ? issue.file + (issue.line ? ":" + issue.line : "") : "";
  const out = [`${where ? where + ": " : ""}${issue.severity || "error"}${issue.rule ? " " + issue.rule : ""}: ${issue.message || ""}`];
  if (issue.text !== undefined && issue.text !== null && String(issue.text).length) out.push("  | " + String(issue.text).replace(/\n/g, "\n  | "));
  return out;
}

// The answer of project-source-sync: a line per changed file, the faults under their file (file:line rule: message,
// then the line itself), the warnings, then the summary of the engine.
function renderSync(data, dry) {
  const sc = data?.result?.structuredContent;
  if (failed(data) || !sc || typeof sc.status !== "string") return { text: generic(data) || "No answer of project-source-sync.", bad: true };
  const errors = Array.isArray(sc.errors) ? sc.errors : [], warnings = Array.isArray(sc.warnings) ? sc.warnings : [];
  const ch = sc.changed || {};
  const kinds = new Map();
  for (const k of ["changed", "added", "removed"]) for (const f of Array.isArray(ch[k]) ? ch[k] : []) kinds.set(f, k);
  for (const e of errors) if (e.file && !kinds.has(e.file)) kinds.set(e.file, "unchanged");
  const out = [];
  const refusedFiles = new Set(errors.map(e => e.file).filter(Boolean));
  for (const [file, kind] of kinds) {
    if (kind === "removed") { out.push(`${file}: removed`); continue; }
    const state = refusedFiles.has(file) ? "REFUSED" : sc.status === "reloaded" ? "loaded" : sc.status === "checked" ? "valid" : "checked";
    out.push(`${file}: ${state} (${kind})`);
    for (const e of errors.filter(x => x.file === file)) out.push(...issueLines(e).map(l => "  " + l));
  }
  for (const e of errors.filter(x => !x.file)) out.push(...issueLines(e));
  const more = Number(sc.errorCount) > errors.length ? Number(sc.errorCount) - errors.length : 0;
  if (more) out.push(`… and ${more} more error(s): fix these, then check again.`);
  for (const w of warnings) out.push(...issueLines({ severity: "warning", ...w }));
  const times = [sc.checkMs ? "check " + sc.checkMs + " ms" : "", sc.reloadMs ? "load " + sc.reloadMs + " ms" : ""].filter(Boolean).join(", ");
  out.push(`${sc.project || ""}: ${sc.status}. ${cliWords(sc.message || "")}${times ? " (" + times + ")" : ""}`.trim());
  if (sc.status === "unsaved") out.push("c8o sync --force lets the files win: the changes in memory are lost.");
  if (sc.status === "notInStudio") out.push(`With c8o: c8o marketplace --topic starter, then c8o import <template> --name ${sc.project || "<Project>"}.`);
  if (sc.status === "template") out.push("With c8o: c8o import template_ngxBuilderIonic --name <Project>, then work in the folder it prints.");
  return { text: bounded(out.join("\n"), "--json prints every fault"), bad: !Object.hasOwn(SYNC_EXIT, sc.status) };
}

// The answer of marketplace-list: the libraries of a capability word first, then a line per entry (name, status,
// topics, what it is for), the suggestions and warnings of the engine.
function marketplaceLines(sc, args) {
  const out = [];
  const names = list => (Array.isArray(list) ? list : []).map(l => (l && typeof l === "object" ? l.name : l)).filter(Boolean);
  // a capability: {capability, words, libraries: ["<name>: <use>"], native}; the entries give the use, the warnings the native way
  for (const c of Array.isArray(sc.capabilities) ? sc.capabilities : []) {
    const libs = names(c.libraries).map(l => String(l).split(":")[0].trim()).filter(Boolean);
    out.push(`capability ${c.capability || c.name}: ${libs.join(", ") || "no library"}`);
  }
  for (const e of Array.isArray(sc.entries) ? sc.entries : []) {
    const topics = names(e.topics);
    out.push(`${e.name}${e.status ? " [" + e.status + "]" : ""}${topics.length ? " (" + topics.join(", ") + ")" : ""}${e.description ? ": " + e.description : ""}`);
    if (e.use) out.push("  use: " + e.use);
  }
  for (const s of Array.isArray(sc.suggestions) ? sc.suggestions : []) out.push(`suggestion: ${s.name}${s.reason ? " — " + s.reason : ""}`);
  for (const w of Array.isArray(sc.warnings) ? sc.warnings : []) out.push("warning: " + show(w));
  if (!out.length) out.push(`Nothing in the marketplace${args.search ? " for " + args.search : ""}${args.topics ? " (topic " + args.topics + ")" : ""}.`);
  if (sc.hasMore === true) out.push("More entries: a more precise word, or --json.");
  return out;
}

// The answer of marketplace-import: what was imported and where, the reference added, what to read again.
function importLines(data, into) {
  const sc = data?.result?.structuredContent;
  if (failed(data) || !sc || typeof sc.status !== "string") return { text: generic(data) || "No answer of marketplace-import.", bad: true };
  const out = [];
  const name = sc.importedProjectName || sc.project || "";
  const warn = (Array.isArray(sc.warnings) ? sc.warnings : []).map(w => "warning: " + show(w));
  if (sc.status !== "ready") {
    out.push(`${name}: ${sc.status}${sc.importMessage ? ". " + sc.importMessage : ""}`, ...warn);
    return { text: out.join("\n"), bad: true };
  }
  const how = sc.importStatus === "already-loaded" ? "already in the workspace" : "imported from the marketplace" + (sc.library && sc.library !== name ? " (" + sc.library + ")" : "");
  out.push(`${name}: ${how}${sc.importKind ? ", " + sc.importKind : ""}${sc.projectDir ? ", in " + sc.projectDir : ""}.`);
  if (into) {
    out.push(sc.referenceAdded ? `${into}: references ${name} now (${sc.referenceName || "reference added"}); the import saved ${into}: read c8oProject.yaml again before editing it.`
      : sc.referenceAlready ? `${into}: already references ${name}.` : `${into}: no reference added.`);
  } else if (sc.importKind === "starter" || sc.importStatus === "imported") {
    out.push(`Its files are the project: edit them in that folder (c8o finds the project there, or add --project ${name}), then c8o sync.`);
  }
  out.push(...warn);
  return { text: out.join("\n"), bad: false };
}

// --- output ----------------------------------------------------------------------------------------------------------

let secret = "";
function emit(stream, text) {
  if (!text) return;
  if (secret) text = text.split(secret).join("<token>");
  stream.write(text.endsWith("\n") ? text : text + "\n");
}
for (const s of [process.stdout, process.stderr]) s.on("error", e => { if (e.code === "EPIPE") process.exit(process.exitCode || 0); });

// --- sessions (c8o call) ---------------------------------------------------------------------------------------------

// The folder of the tool cache, the sessions and the generations: on POSIX, one in the temporary directory that only
// this user opens; on Windows (no uid) a folder of the user's profile (LOCALAPPDATA).
function privateDir() {
  const uid = userInfo().uid;
  if (uid < 0) {
    const dir = join(process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "c8o");
    mkdirSync(dir, { recursive: true });
    return dir;
  }
  const dir = join(tmpdir(), "c8o-" + uid);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const st = statSync(dir);
  if (st.uid !== uid || (st.mode & 0o077)) throw new Protocol("The folder " + dir + " is not private.");
  return dir;
}

function jarFile(cfg, name) {
  const key = createHash("sha256").update([cfg.app, cfg.project, name || "default"].join("\n")).digest("hex").slice(0, 16);
  return join(privateDir(), "session-" + key + ".json");
}

// { cookies: {name: value}, paths: {name: path}, generations: {project: generation at the session's opening} }
function readJar(file) {
  let j = {};
  try { j = JSON.parse(readFileSync(file, "utf8")) || {}; } catch { /* no session */ }
  if (typeof j !== "object") j = {};
  return { cookies: j.cookies && typeof j.cookies === "object" ? j.cookies : {}, paths: j.paths || {}, generations: j.generations || {} };
}

function writeJar(file, jar) {
  const tmp = file + "." + process.pid;
  writeFileSync(tmp, JSON.stringify(jar), { mode: 0o600 });
  renameSync(tmp, file);
}

// The generation of a project: changed by each c8o sync that loads the files. A server session keeps, per context, the
// project of its first call: a session opened before the current generation calls in a context named after it
// (__context), which takes the loaded project and keeps the HTTP session and its authentication.
function generationFile(cfg, projectName) {
  const key = createHash("sha256").update([cfg.app, projectName].join("\n")).digest("hex").slice(0, 16);
  return join(privateDir(), "generation-" + key + ".json");
}

function readGeneration(cfg, projectName) {
  try {
    const id = JSON.parse(readFileSync(generationFile(cfg, projectName), "utf8")).id;
    return typeof id === "string" && /^[\w-]+$/.test(id) ? id : "";
  } catch { return ""; }
}

function newGeneration(cfg, projectName) {
  const file = generationFile(cfg, projectName), tmp = file + "." + process.pid;
  writeFileSync(tmp, JSON.stringify({ id: Date.now().toString(36) + "-" + randomBytes(3).toString("hex") }), { mode: 0o600 });
  renameSync(tmp, file);
}

async function appPost(cfg, file, form) {
  if (!cfg.app) throw new Usage("No HTTP endpoint of the projects: set C8O_APP_URL or \"app\" in " + CONFIG_FILES + ".");
  const jar = file ? readJar(file) : null;
  const headers = { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json, */*" };
  const cookie = jar && Object.entries(jar.cookies).map(([k, v]) => k + "=" + v).join("; ");
  if (cookie) headers.Cookie = cookie;
  // a session opened by this request starts with the current project version
  else if (jar && cfg.project) jar.generations = { [cfg.project]: readGeneration(cfg, cfg.project) };
  let res;
  try {
    res = await fetch(cfg.app.replace(/\/$/, "") + "/" + encodeURIComponent(cfg.project) + "/.json",
      { method: "POST", headers, body: new URLSearchParams(form).toString(), redirect: "manual", signal: AbortSignal.timeout(900_000) });
  } catch (e) {
    throw new Protocol("Cannot reach the project endpoint (" + (e.cause?.code || e.name) + ").");
  }
  // Node 18 can expose a combined header. Split at cookie pairs, keeping Expires dates intact.
  const received = res.headers.getSetCookie?.() ?? (res.headers.get("set-cookie") || "").split(/,(?=\s*[^=;,\s]+=)/);
  const setCookie = [];
  for (const c of received) {
    const [pair, ...attrs] = c.split(";");
    const at = pair.indexOf("=");
    if (at < 1) continue;
    const k = pair.slice(0, at).trim();
    if (!k) continue;
    setCookie.push(k);
    if (!jar) continue;
    const v = pair.slice(at + 1).trim();
    const gone = attrs.some(a => /^\s*max-age=0\s*$/i.test(a) || (/^\s*expires=/i.test(a) && Date.parse(a.split("=")[1]) < Date.now()));
    const path = attrs.map(a => /^\s*path=(.*)$/i.exec(a)).find(Boolean);
    if (gone || !v) { delete jar.cookies[k]; delete jar.paths[k]; }
    else { jar.cookies[k] = v; jar.paths[k] = path ? path[1].trim() || "/" : "/"; }
  }
  if (jar) writeJar(file, jar);
  return { status: res.status, setCookie, sentCookies: Boolean(cookie), text: await res.text() };
}

// --- commands --------------------------------------------------------------------------------------------------------

// The project of a directory: the c8oProject.yaml nearest above it, named by its "↓<name> [core.Project]" line.
function projectOf(dir) {
  for (let d = resolve(dir); ; d = dirname(d)) {
    const file = join(d, "c8oProject.yaml");
    if (existsSync(file)) {
      const name = /^↓([^\s[]+) \[core\.Project\]/m.exec(readFileSync(file, "utf8").slice(0, 4096));
      if (name) return { name: name[1], dir: d };
    }
    if (dirname(d) === d) return null;
  }
}

// The Mobile Builder templates: folders of the workspace that look like projects, never one to work on.
const TEMPLATE_PROJECT = /^mobilebuilder_tpl_/;

// The only project folder right under dir (a workspace root), but the libraries (lib_*) and the templates; else null.
function onlyChildProject(dir) {
  let found = null;
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return null; }
  for (const e of entries) {
    if (!e.isDirectory() || /^lib_/.test(e.name) || TEMPLATE_PROJECT.test(e.name)) continue;
    const file = join(dir, e.name, "c8oProject.yaml");
    if (!existsSync(file)) continue;
    const name = /^↓([^\s[]+) \[core\.Project\]/m.exec(readFileSync(file, "utf8").slice(0, 4096));
    if (!name || TEMPLATE_PROJECT.test(name[1])) continue;
    if (found) return null;
    found = name[1];
  }
  return found;
}

function notTemplate(p) {
  if (p && TEMPLATE_PROJECT.test(p)) {
    throw new Usage(`${p} is a template of the Mobile Builder, not a project: work in your project's folder (cd <Project>); a new one starts with c8o import template_ngxBuilderIonic --name <Project>.`);
  }
  return p;
}

// The option, then the project the working directory is in, then the configuration (C8O_PROJECT, the project of the
// conversation), then the only project folder under the working directory (a workspace root). Never a template.
// optional: "" when there is none.
function project(cfg, flags, optional) {
  const p = notTemplate(flags.project || projectOf(process.cwd())?.name || cfg.project || onlyChildProject(process.cwd()));
  if (!p && !optional) throw new Usage("No project: work in the project's folder (cd <Project>), or add --project <name>; a new project starts with c8o import template_ngxBuilderIonic --name <Project>.");
  return p || "";
}

// The project of the paths of a check or a sync: the c8oProject.yaml above each (one project per sync; a removed file
// is named by its folder), else the project of the command for a relative path. The engine checks every file of the
// project: the paths only name it.
function sourceProject(cfg, flags, pos) {
  let owner = null;
  for (const p of pos) {
    const found = projectOf(dirname(resolve(p)));
    if (!found) {
      if (isAbsolute(p)) throw new Usage(p + " is in no project (no c8oProject.yaml above it).");
      continue;
    }
    if (owner && owner !== found.name) throw new Usage("One project per sync: " + owner + " and " + found.name + ".");
    owner = found.name;
  }
  if (owner && flags.project && flags.project !== owner) throw new Usage(pos.join(" ") + " is in " + owner + ", not " + flags.project + ".");
  return notTemplate(owner) || project(cfg, flags);
}

// --- where -------------------------------------------------------------------------------------------------------------

// Every object of a project's files, read from the files alone (no engine): {qname, cls, file, start, end, ref}, lines
// 1-based. An object held by its own file (🗏) spans that file, and ref is the line that references it. An object ends
// before the next line indented as much as it or less (blank lines are a | block's).
const BEAN_LINE = /^( *)↓([^\s[]+) \[([\w.]+?)(?:-\d+)?\]: ?(?:🗏 (.+))?$/;
function objectsOf(dir) {
  const out = [];
  const read = rel => { try { return readFileSync(join(dir, rel), "utf8").split(/\r?\n/); } catch { return null; } };
  const walk = (rel, parent, depth) => {
    const lines = read(rel);
    if (!lines || depth > 20) return;
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    const stack = [{ indent: -1, qname: parent }];
    lines.forEach((line, i) => {
      const m = BEAN_LINE.exec(line);
      if (!m) return;
      const indent = m[1].length;
      while (stack[stack.length - 1].indent >= indent) stack.pop();
      const above = stack[stack.length - 1].qname;
      const qname = above ? above + "." + m[2] : m[2];
      stack.push({ indent, qname });
      if (m[4]) {
        const body = "_c8oProject/" + m[4].trim();
        const bodyLines = read(body);
        out.push({ qname, cls: m[3], file: body, start: 1, end: bodyLines ? bodyLines.length - (bodyLines[bodyLines.length - 1] === "" ? 1 : 0) : 0, ref: rel + ":" + (i + 1), missing: !bodyLines });
        walk(body, qname, depth + 1);
        return;
      }
      let end = i;
      for (let j = i + 1; j < lines.length; j++) {
        if (!lines[j].trim()) continue;
        if (lines[j].length - lines[j].trimStart().length <= indent) break;
        end = j;
      }
      out.push({ qname, cls: m[3], file: rel, start: i + 1, end: end + 1 });
    });
  };
  walk("c8oProject.yaml", "", 0);
  return out;
}

// c8o where <name|path>: the file and lines of the objects whose path ends with it.
function where(query, flags) {
  const found = projectOf(process.cwd());
  if (!found || (flags.project && flags.project !== found.name)) throw new Usage("c8o where reads the project's files: run it in the project's folder (cd <Project>).");
  notTemplate(found.name);
  // the standard YAML of 8.5 has no ↓ lines: its objects would look absent
  if (!/^[↑↓]/.test(readFileSync(join(found.dir, "c8oProject.yaml"), "utf8"))) {
    emit(process.stderr, `${found.name} is in the standard YAML format of Convertigo 8.5, which c8o where does not read: search its files (rg).`);
    return 1;
  }
  const all = objectsOf(found.dir);
  const q = String(query).replace(/^\.+|\.+$/g, "");
  const hits = all.filter(o => o.qname === q || o.qname.endsWith("." + q));
  if (flags.json) { emit(process.stdout, JSON.stringify(hits, null, 2)); return hits.length ? 0 : 1; }
  if (!hits.length) {
    const word = q.split(".").pop().toLowerCase();
    const close = all.filter(o => o.qname.split(".").pop().toLowerCase().includes(word)).slice(0, 10).map(o => o.qname);
    emit(process.stderr, `No object ${q} in ${found.name}.` + (close.length ? " Close: " + close.join(", ") + "." : ""));
    return 1;
  }
  emit(process.stdout, bounded(hits.map(o => o.missing ? `${o.file} (missing file) ${o.qname} [${o.cls}] (its line: ${o.ref})`
    : `${o.file}:${o.start}-${o.end} ${o.qname} [${o.cls}]${o.ref ? " (its line: " + o.ref + ")" : ""}`).join("\n"),
    "give more of its path (chercher.ExtractUser), or --json prints every object"));
  return 0;
}

// A guide: a path of convertigo://guides as c8o guides prints it (yaml-editing, yaml-editing/sequence...), a path
// under resources/ or skills/, or a whole URI.
function guideUri(arg) {
  if (!arg) return "convertigo://guides/yaml-editing";
  if (/^[a-z][\w+.-]*:\/\//.test(arg)) return arg;
  const path = arg.replace(/\.md$/, "").replace(/^\/+/, "");
  return "convertigo://" + (/^(guides|resources|skills)\//.test(path) ? path : "guides/" + path);
}

function schemaLines(t, schema) {
  const req = new Set(schema?.required || []);
  const out = [`${t.name}: ${t.description || ""}`];
  for (const [k, p] of Object.entries(schema?.properties || {})) {
    const qualifiers = [p.type || "any"];
    if (req.has(k)) qualifiers.push("required");
    if (Object.hasOwn(p, "default")) qualifiers.push("default: " + JSON.stringify(p.default));
    out.push(`  ${k} (${qualifiers.join(", ")})${p.description ? ": " + p.description : ""}`);
  }
  return out.join("\n");
}

function typedValue(key, value, type) {
  if (Array.isArray(type) && type.length === 2 && type.includes("null")) type = type.find(item => item !== "null");
  if (type === "boolean") {
    if (value === "true" || value === "false") return value === "true";
  } else if (type === "integer") {
    const number = Number(value);
    if (/^[+-]?\d+$/.test(value) && Number.isSafeInteger(number)) return number;
  } else if (type === "number") {
    if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value)) {
      const number = Number(value);
      if (Number.isFinite(number)) return number;
    }
  } else {
    return value;
  }
  throw new Usage(`${key}= expects a ${type} value. Use ${key}:=<json> to supply an explicit JSON value.`);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main(argv) {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === "-h" || cmd === "--help" || (cmd === "help" && !rest.length)) { emit(process.stdout, USAGE); return 0; }
  if (cmd === "--version") { emit(process.stdout, VERSION); return 0; }
  if (cmd === "version") {
    emit(process.stdout, VERSION);
    let cfg;
    // no endpoint: the CLI alone; a file named by C8O_CONFIG that cannot be read is an error of the host
    try { cfg = config(); } catch (e) { if (e instanceof Usage && !process.env.C8O_CONFIG) return 0; throw e; }
    secret = cfg.token;  // masked before the first call: an engine error may quote what it received
    const init = await rpc(cfg, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "c8o", version: VERSION } });
    const info = init.result?.serverInfo;
    if (!info?.version) throw new Protocol("The engine did not give its version" + (init.error?.message ? ": " + init.error.message : "."));
    emit(process.stdout, "engine " + (info.name || "") + " " + info.version);
    return 0;
  }
  const { pos, kv, flags, plainKeys } = parseArgs(rest, COMMANDS[cmd] || GENERIC);
  const json = data => emit(process.stdout, JSON.stringify(data?.result ?? data, null, 2));
  if (cmd === "help" && Object.hasOwn(COMMANDS, pos[0])) {
    const lines = COMMAND_USAGE.split(/\n(?=  c8o )/).filter(usage => usage.startsWith(`  c8o ${pos[0]} `));
    const usage = lines.join("\n") + "\n\n" + COMMON_OPTIONS;
    if (flags.json) json({ name: pos[0], usage });
    else emit(process.stdout, usage);
    return 0;
  }
  if (cmd === "where") return where(pos[0], flags);  // the files alone: no endpoint needed
  const cfg = config();
  secret = cfg.token;
  switch (cmd) {
    case "check":
    case "sync": {
      const projectName = sourceProject(cfg, flags, pos);
      const args = { project: projectName };
      if (cmd === "check") args.dryRun = true;
      if (flags.force) args.force = true;
      // under the 120 s a shell of the agent gives a command
      let data;
      try {
        data = await call(cfg, "project-source-sync", args, { ms: Number(process.env.C8O_SYNC_TIMEOUT_MS) || 100_000,
          hint: "The engine may still be loading the project, and it holds its writes meanwhile: do not start another sync at once. " +
            `Wait a minute, then run c8o ${cmd} again; if it does not answer either, stop and report it with what c8o log-view level=ERROR gives.` });
      } catch (e) {
        // the engine may load the files after the client gave up, and the next sync then answers unchanged: sessions
        // opened before take the next generation anyway
        if (cmd === "sync" && e instanceof Protocol) newGeneration(cfg, projectName);
        throw e;
      }
      if (data?.result?.structuredContent?.status === "reloaded") newGeneration(cfg, projectName);
      const r = renderSync(data, cmd === "check");
      if (flags.json) json(data); else emit(process.stdout, r.text);
      return r.bad ? 1 : 0;
    }
    case "run": {
      const projectName = project(cfg, flags);
      const name = pos[0].includes(".") ? pos[0] : projectName + "." + pos[0];
      const data = await call(cfg, "requestable-execute", { requestable: name, variables: Object.assign({}, flags.input || {}, kv) });
      const result = data?.result?.structuredContent?.result;
      const bad = failed(data) || !result || (result.status && result.status !== "ok");
      if (flags.json) { json(data); return bad ? 1 : 0; }
      if (failed(data) || !result) { emit(process.stderr, generic(data) || "No answer of requestable-execute."); return 1; }
      // the payload whole: a shell reads what it asks for
      const document = result.payload?.document;
      let printed = result.payload ?? null;
      if (document && typeof document === "object" && !Array.isArray(document)) {
        const { attr, ...rest } = document;
        printed = rest;
      }
      emit(process.stdout, JSON.stringify(printed, null, 2));
      const notes = Object.entries(result).filter(([k]) => !["payload", "requestable"].includes(k)).map(([k, v]) => `${k}: ${show(v)}`);
      emit(process.stderr, notes.join("\n"));
      return bad ? 1 : 0;
    }
    case "call": {
      const form = { __sequence: pos[0] };
      for (const [k, v] of Object.entries(Object.assign({}, flags.input || {}, kv)))
        form[k] = v !== null && typeof v === "object" ? JSON.stringify(v) : String(v);
      if (flags.end || (flags.anonymous && !Object.hasOwn(form, "__removeSession"))) form.__removeSession = "true";
      const projectName = project(cfg, flags);
      const file = flags.anonymous ? null : jarFile({ ...cfg, project: projectName }, flags.as);
      if (file && !Object.hasOwn(form, "__context")) {
        const jar = readJar(file), generation = readGeneration(cfg, projectName);
        if (generation && Object.keys(jar.cookies).length && jar.generations[projectName] !== generation) form.__context = "c8o-" + generation;
      }
      const r = await appPost({ ...cfg, project: projectName }, file, form);
      if (file && flags.end) writeJar(file, { cookies: {}, paths: {} });
      let body = r.text, output = r.text, bad = r.status >= 400;
      try {
        body = JSON.parse(r.text);
        if (!flags.json) output = JSON.stringify(body, null, 2);
        bad = bad || (body && typeof body === "object" && !Array.isArray(body) && ("error" in body || "errors" in body));
      } catch { /* not JSON: printed as is */ }
      if (flags.json) json({ status: r.status, setCookie: r.setCookie, body });
      else emit(bad ? process.stderr : process.stdout, (r.status >= 400 ? "HTTP " + r.status + "\n" : "") + output);
      return bad ? 1 : 0;
    }
    case "session": {
      const projectName = project(cfg, flags);
      const file = jarFile({ ...cfg, project: projectName }, flags.as);
      const jar = readJar(file);
      if (pos[0] === "show") {
        const names = Object.keys(jar.cookies);
        emit(process.stdout, names.length ? "session cookies: " + names.join(", ") : "no session");
        return 0;
      }
      if (pos[0] === "cookie") {
        if (!Object.keys(jar.cookies).length) {
          emit(process.stderr, "c8o: no session" + (flags.as ? " --as " + flags.as : "") + ": open one first (c8o call <sign-in sequence>).");
          return 1;
        }
        let origin;
        try { origin = new URL(flags.url || cfg.browser); } catch {
          throw new Usage("Where does the browser reach the server? Add --url <viewer URL> (the first line of c8o view).");
        }
        const cookies = Object.entries(jar.cookies).map(([name, value]) => ({ name, value, domain: origin.hostname,
          path: jar.paths[name] || "/", httpOnly: true, secure: origin.protocol === "https:", sameSite: "Lax" }));
        emit(process.stdout, JSON.stringify(cookies));
        emit(process.stderr, "c8o: in the browser, run (browser_run_code_unsafe): async (page) => { await page.context().addCookies(<this JSON>); }, then open or reload the page.");
        return 0;
      }
      if (pos[0] !== "end") throw new Usage("c8o session end|show|cookie [--as <name>]");
      if (!Object.keys(jar.cookies).length) { emit(process.stdout, "no session"); return 0; }
      // the engine removes the session at the end of any request that carries __removeSession
      await appPost({ ...cfg, project: projectName }, file, { __removeSession: "true" });
      writeJar(file, { cookies: {}, paths: {} });
      emit(process.stdout, "session ended");
      return 0;
    }
    case "view": {
      const args = { project: project(cfg, flags), wait: true };
      if (flags.restart) args.forceRestart = true;
      // the engine waits 45 s at most per call (capAgentWait): while the builder compiles without errors, c8o calls
      // again, under the 120 s of an agent's shell (a first build may take longer than one call)
      const deadline = Date.now() + (Number(process.env.C8O_VIEW_WAIT_MS) || 95_000);
      const once = () => {
        const timeoutSec = Math.max(1, Math.min(45, Math.floor((deadline - Date.now()) / 1000) - 5));
        return call(cfg, "mobile-builder-open", { ...args, timeoutSec },
          { ms: (timeoutSec + 20) * 1000, hint: "The builder may still be starting: run c8o view again in a moment." });
      };
      let data = await once();
      delete args.forceRestart;
      const building = d => { const s = d?.result?.structuredContent || {};
        return !failed(d) && s.ready === false && (s.viewerHomeUrl || s.viewerBaseUrl || s.viewerUrl) && !(Array.isArray(s.compileErrors) && s.compileErrors.length); };
      while (building(data) && deadline - Date.now() > 15_000) data = await once();
      if (flags.json) { json(data); return failed(data) || !data?.result?.structuredContent?.ready ? 1 : 0; }
      const sc = data?.result?.structuredContent || {};
      const url = sc.viewerHomeUrl || sc.viewerBaseUrl || sc.viewerUrl;
      const errors = Array.isArray(sc.compileErrors) ? sc.compileErrors : [];
      const errorLines = errors.map(e => typeof e === "string" ? e : [e.file && e.file + (e.line ? ":" + e.line : ""), e.message || JSON.stringify(e)].filter(Boolean).join(": "));
      if (failed(data) || !url) {
        emit(process.stderr, [generic(data) && failed(data) ? generic(data) : sc.message || "No viewer URL.", ...errorLines,
          sc.browserControlHint || ""].filter(Boolean).join("\n"));
        return 1;
      }
      // one line says what to do next: fix the YAML, wait, or nothing (an agent ran view twice to be sure, e4r-A-cli)
      const lines = [url];
      if (errorLines.length) lines.push("compile errors (fix the YAML that generates them, then c8o sync and c8o view):", ...errorLines.map(l => "  " + l));
      else if (sc.ready !== true) lines.push(`not ready: ${sc.readyReason || sc.compileState || sc.status || "building"} (c8o view again in a moment)`);
      // the viewer may be up before any compile was seen (readyReason viewer_ready): no error reported, no more
      else lines.push("ready, no compile error reported");
      emit(process.stdout, bounded(lines.join("\n"), "--json prints every compile error"));
      return errors.length || sc.ready !== true ? 1 : 0;
    }
    case "build": {
      const projectName = project(cfg, flags);
      // a build goes on in the engine between calls, and a call without buildId waits for the running one: c8o waits
      // under the 120 s of an agent's shell, then says to run it again
      const deadline = Date.now() + (Number(process.env.C8O_BUILD_WAIT_MS) || 95_000);
      const waitSec = () => Math.max(1, Math.min(40, Math.floor((deadline - Date.now()) / 1000) - 5));
      const step = buildId => {
        const sec = waitSec();
        return call(cfg, "mobile-builder-build", { project: projectName, ...(buildId ? { buildId } : {}), waitSec: sec },
          { ms: (sec + 20) * 1000, hint: "The build may go on in the engine: run c8o build again to wait for it." });
      };
      let data = await step();
      while (!failed(data) && data?.result?.structuredContent?.status === "running" && deadline - Date.now() > 10_000) {
        data = await step(data.result.structuredContent.buildId);
      }
      const sc = data?.result?.structuredContent || {};
      const ok = !failed(data) && sc.status === "success";
      if (flags.json) { json(data); return ok ? 0 : 1; }
      if (failed(data)) { emit(process.stderr, generic(data)); return 1; }
      if (sc.status === "running") {
        emit(process.stderr, `running${sc.buildId ? " (" + sc.buildId + ")" : ""}: the build goes on in the engine; c8o build again waits for it.`);
        return 1;
      }
      const errors = (Array.isArray(sc.errors) ? sc.errors : []).map(e => typeof e === "string" ? e : JSON.stringify(e));
      const lines = [`${sc.status}${sc.applicationPath ? ": " + sc.applicationPath : ""}${sc.durationMs ? " (" + Math.round(sc.durationMs / 1000) + " s)" : ""}`,
        ...(ok ? [] : [sc.message, sc.next].filter(Boolean)), ...errors.map(e => "  " + e)];
      emit(ok ? process.stdout : process.stderr, bounded(lines.join("\n"), "--json prints every error"));
      return ok ? 0 : 1;
    }
    case "lint": {
      const data = await call(cfg, "project-lint", { project: project(cfg, flags), checkTexts: false });
      if (flags.json) { json(data); return failed(data) ? 1 : 0; }
      if (failed(data)) { emit(process.stderr, generic(data)); return 1; }
      const sc = data?.result?.structuredContent || {};
      const findings = Array.isArray(sc.findings) ? sc.findings : [];
      const lines = [];
      for (const f of findings) {
        lines.push(`${f.severity || "info"} ${f.rule || ""} ${f.qname || ""}: ${cliWords(f.message || "")}`.replace(/\s+:/, ":"));
        if (f.fix) lines.push("  fix: " + f.fix);
      }
      const by = sc.counts?.bySeverity || {};
      lines.push(`${findings.length} finding(s): ${by.error || 0} error(s), ${by.warning || 0} warning(s), ${by.info || 0} info${sc.truncated ? " (truncated: --json)" : ""}.`);
      if (sc.textReview?.skipped) lines.push(sc.textReview.skipped);
      emit(process.stdout, bounded(lines.join("\n"), "--json prints every finding"));
      return by.error ? 1 : 0;
    }
    case "palette": {
      const args = { target: flags.target || project(cfg, flags), limit: 500 };
      if (pos.length) args.filter = pos[0];
      const data = await call(cfg, "palette-list", args);
      if (flags.json) { json(data); return failed(data) ? 1 : 0; }
      if (failed(data)) { emit(process.stderr, generic(data)); return 1; }
      const sc = data?.result?.structuredContent || {};
      const lines = [];
      for (const c of Array.isArray(sc.categories) ? sc.categories : []) {
        lines.push(c.name + ":");
        for (const i of Array.isArray(c.items) ? c.items : []) lines.push(`  ${i.className}: ${i.name}${i.shortDescription ? " — " + i.shortDescription : ""}`);
      }
      if (!lines.length) lines.push("Nothing matches under " + args.target + ".");
      emit(process.stdout, bounded(lines.join("\n"), "add a word to filter, or --json"));
      return 0;
    }
    case "describe": {
      const data = await call(cfg, "palette-describe", { className: pos[0] });
      if (flags.json) json(data);
      else emit(failed(data) ? process.stderr : process.stdout, bounded(generic(data, 0)));
      return failed(data) ? 1 : 0;
    }
    case "marketplace": {
      const args = { limit: 20 };
      if (pos.length) args.search = pos[0];
      if (flags.topic) args.topics = flags.topic;
      const data = await call(cfg, "marketplace-list", args);
      if (flags.json) { json(data); return failed(data) ? 1 : 0; }
      if (failed(data)) { emit(process.stderr, generic(data)); return 1; }
      emit(process.stdout, bounded(marketplaceLines(data?.result?.structuredContent || {}, args).join("\n"), "--json prints every entry"));
      return 0;
    }
    case "import": {
      const args = { project: pos[0] };
      let into = "";
      if (flags.name) {
        if (flags.into) throw new Usage("--name imports a template as a new project, --into references a library: give one of them.");
        args.importedProjectName = flags.name;
      } else {
        into = notTemplate(flags.into) || project(cfg, flags, true);
      }
      if (into) {
        // the import saves the project that references the library, from memory: file edits not loaded yet would be lost
        const state = await call(cfg, "project-source-sync", { project: into, dryRun: true });
        const status = state?.result?.structuredContent?.status;
        if (status !== "unchanged") {
          emit(process.stderr, `${into}: ${status === "checked" || status === "invalid" ? "its files differ from the last c8o sync" : status === "unsaved" ? "it has changes in memory not saved" : "its state is unknown (" + (status || errorText(state) || "no answer") + ")"}. ` +
            `The import saves ${into} from memory, which would overwrite them: c8o sync first, then c8o import ${pos[0]}.`);
          return 1;
        }
        args.targetProject = into;
      }
      // under the 120 s of an agent's shell: an import cut by the shell would go on in the engine, and a second one fail
      const data = await call(cfg, "marketplace-import", args, { ms: 100_000,
        hint: "The import may go on in the engine: c8o project-list lists the projects; wait until it lists yours, never import it again." });
      if (flags.json) { json(data); return failed(data) || data?.result?.structuredContent?.status !== "ready" ? 1 : 0; }
      const r = importLines(data, into);
      emit(r.bad ? process.stderr : process.stdout, r.text);
      return r.bad ? 1 : 0;
    }
    case "guide": {
      const data = await rpc(cfg, "resources/read", { uri: guideUri(pos[0]) });
      if (flags.json) { json(data); return failed(data) ? 1 : 0; }
      if (failed(data)) { emit(process.stderr, texts(data).join("\n") + "\nc8o guides lists the guides."); return 1; }
      emit(process.stdout, bounded((data.result?.contents || []).map(c => c.text || "").join("\n\n"), "--json prints the whole guide"));
      return 0;
    }
    case "guides": {
      const list = [];
      let cursor;
      for (let i = 0; i < 50; i++) {
        const data = await rpc(cfg, "resources/list", cursor ? { cursor } : {});
        if (failed(data)) { emit(process.stderr, texts(data).join("\n")); return 1; }
        const page = data.result?.resources;
        if (!Array.isArray(page)) throw new Protocol("Invalid resource list page.");
        list.push(...page);
        const next = data.result.nextCursor;
        if (!next || next === cursor || !page.length) break;
        cursor = String(next);
      }
      // the guides alone (a section of a guide, guides/<guide>/<section>, only when a word asks for it)
      const word = (pos[0] || "").toLowerCase();
      const shown = list.filter(r => word ? (r.uri + " " + (r.title || r.name || "")).toLowerCase().includes(word)
        : !/^convertigo:\/\/guides\/[^/]+\//.test(String(r.uri)));
      if (flags.json) { json(shown); return 0; }
      emit(process.stdout, bounded(shown.map(r => `${String(r.uri).replace(/^convertigo:\/\/guides\//, "")}: ${r.title || r.name || ""}`).join("\n")
        || "No guide matches " + pos[0] + "."));
      return 0;
    }
    case "tools": {
      const word = (pos[0] || "").toLowerCase();
      const list = (await tools(cfg)).filter(t => !word || (t.name + " " + t.description).toLowerCase().includes(word));
      if (flags.json) json(list);
      else emit(process.stdout, bounded(list.map(t => `${t.name}: ${String(t.description || "").split(/(?<=\.)\s/)[0]}`).join("\n")));
      return 0;
    }
    case "help": {
      const t = await findTool(cfg, pos[0]);
      if (!t) throw new Usage(`Unknown command or tool: ${pos[0]}. See c8o help and c8o tools.`);
      if (flags.json) json({ name: t.name, description: t.description, inputSchema: t.inputSchema || null });
      else emit(process.stdout, bounded(schemaLines(t, t.inputSchema)));
      return 0;
    }
    case "skill": {
      // rendered by the engine (js/setup_common.js): the loop of c8o, then the rules of the guide yaml-editing
      const data = await rpc(cfg, "resources/read", { uri: "convertigo://skills/" + SKILL });
      if (failed(data)) { emit(process.stderr, texts(data).join("\n")); return 1; }
      let text = (data.result?.contents || []).map(c => c.text || "").join("\n\n");
      if (!new RegExp("^---\\r?\\nname: " + SKILL + "\\r?\\n").test(text)) throw new Protocol("The engine serves no " + SKILL + " skill.");
      if (!text.endsWith("\n")) text += "\n";
      if (!flags.install) { emit(process.stdout, text); return 0; }
      const dir = join(flags.install, SKILL);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "SKILL.md"), text);
      emit(process.stdout, join(dir, "SKILL.md"));
      return 0;
    }
    default: {
      if (NO_SUBAGENTS.has(cmd)) {
        emit(process.stderr, `${cmd}: no sub-agent with c8o. Build and prove the project yourself: c8o run, c8o call, c8o view, then the browser.`);
        return 1;
      }
      const t = await findTool(cfg, cmd);
      const args = Object.assign({}, flags.args || {}, kv);
      if (!t) {
        // Not a tool of the profile: the engine answers. The yaml profile does not list the tools that change a project,
        // and refuses them itself (exit 1, with what to do instead); a name it does not know stays a usage error (exit 2).
        // The refusal was "Unknown command or tool", exit 2 (c8o databaseobject-delete on 8.4.7, 04/12).
        if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/.test(cmd)) throw new Usage(`Unknown command or tool: ${cmd}. See c8o help and c8o tools.`);
        const data = await call(cfg, cmd, args);
        const message = texts(data).join("\n");
        if (failed(data) && /^Unknown tool /.test(message)) {
          throw new Usage(`Unknown command or tool: ${cmd}.${/Close tools: ([^.]+)\./.test(message) ? " Close tools: " + /Close tools: ([^.]+)\./.exec(message)[1] + "." : ""} See c8o help and c8o tools.`);
        }
        if (flags.json) json(data);
        else if (failed(data)) emit(process.stderr, bounded(message + (/yaml edit profile/.test(message) ? "\nWith c8o: edit the project files, then c8o sync (it checks and loads them)." : "")));
        else emit(process.stdout, bounded(generic(data)));
        return failed(data) ? 1 : 0;
      }
      const properties = t.inputSchema?.properties;
      for (const key of plainKeys) args[key] = typedValue(key, args[key], properties?.[key]?.type);
      if (properties?.project && args.project === undefined) {
        const p = project(cfg, flags, true);
        if (p) args.project = p;
      }
      const data = await call(cfg, cmd, args);
      if (flags.json) json(data); else emit(failed(data) ? process.stderr : process.stdout, bounded(generic(data)));
      return failed(data) ? 1 : 0;
    }
  }
}

main(process.argv.slice(2)).then(code => { process.exitCode = code; }, e => {
  emit(process.stderr, "c8o: " + (e?.message || e));
  process.exitCode = 2;
});

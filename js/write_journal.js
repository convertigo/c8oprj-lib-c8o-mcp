if (typeof C8O === "undefined") {
  var C8O = {};
}

// The journal of the writes made through the MCP, for project-changes.
//
// Agents ended runs with final reports the MCP could have contradicted: "nothing else was modified in the project" after
// changing two existing server objects nobody asked for, "seed verified" after the seed's last run answered an error.
// mcp_endpoint records here, after each tool answer that is not an error (journalAfterToolCall of
// js/mcp_endpoint_router.js), what a write tool of C8O.studioWriteConfirm.WRITE_TOOLS created, changed, renamed, moved or
// deleted, read from its answer, and the requestables run with requestable-execute; batch-call records each of its writes
// with the whole answer of its tool (its own compact answer keeps only a slot for a clean mutation). project-changes
// answers the journal of the caller grouped by object, so the final summary is built from facts.
//
// The journal of a conversation is kept under a digest of its X-Convertigo-Conversation-Id (the header the managed agent
// hosts send), without one under a digest of the bearer of the call (as js/mcp_answer_pages.js binds its answers), in the
// store the server shares between requests (context.server): a map of journals, each a deque of entries as JSON text.
// Bounded: MAX_ENTRIES entries and MAX_JOURNAL_CHARS characters per journal, MAX_JOURNALS journals, nothing older than
// KEEP_MS. An entry holds the time, the tool, the objects with their change and the status, or the run of a requestable
// with ok or not: QNames, names of the tools and statuses only, never an argument value (data, secrets).
(function () {
  var api = C8O.writeJournal = C8O.writeJournal || {};
  api.STORE_KEY = "lib_ConvertigoMCP.writeJournal";
  api.MAX_ENTRIES = 400;
  api.MAX_JOURNALS = 64;
  api.KEEP_MS = 24 * 3600000;
  api.MAX_JOURNAL_CHARS = 160000;
  api.MAX_ENTRY_CHARS = 2000;
  api.MAX_OBJECTS_PER_ENTRY = 40;
  // What project-changes answers, indented by 2 as a script gets it, stays under the 14,000 of js/mcp_answer_pages.js with
  // room for the notes of the endpoint.
  api.BUDGET = 12500;
  api.MAX_LINE = 400;
  api.TOOL = "project-changes";
  api.SEQUENCE = "tools_project_changes";
  api.HOW_TO_USE = "Build your final summary from this list: name every object, file and run it lists, say which objects " +
    "the user did not ask to change, and report the last status of each run; an empty list for a project means no object " +
    "of it was changed through the MCP (changes made outside the MCP are not recorded). Name every object of unproven as " +
    "not verified: never call it fixed, working or OK; or prove it first.";

  var CONVERSATION_ID = /^[A-Za-z0-9._-]{1,128}$/;
  var SAFE_ID = /^[A-Za-z0-9_.:-]{1,80}$/;
  var ERROR_STATUS = /^(error|failed|failure|refused|invalid|conflict|auth_required|unauthorized|forbidden|unavailable|awaiting_confirmation|not_found)$/i;
  var EXECUTE = "tools_requestable_execute";
  var BATCH = "tools_batch_call";

  function text(value) {
    return value === null || value === undefined ? "" : String(value).replace(/^\s+|\s+$/g, "");
  }

  // A Convertigo variable left empty can arrive as "null" or "undefined".
  function given(value) {
    var t = text(value);
    return t === "null" || t === "undefined" ? "" : t;
  }

  function truthy(value) {
    return value === true || text(value).toLowerCase() === "true";
  }

  // A Java string (typeof "object" in the engine's JavaScript) is read as text.
  function javaString(value) {
    try {
      return value !== null && typeof value === "object" && typeof value.getClass === "function" &&
        String(value.getClass().getName()) === "java.lang.String";
    } catch (_notJava) {
      return false;
    }
  }

  function parsed(value) {
    if (javaString(value)) {
      value = String(value);
    }
    if (typeof value !== "string") {
      return value;
    }
    var t = text(value);
    if (!t.length || (t.charAt(0) !== "{" && t.charAt(0) !== "[")) {
      return value;
    }
    try {
      return JSON.parse(t);
    } catch (_notJson) {
      return value;
    }
  }

  function list(value) {
    value = parsed(value);
    if (value === null || value === undefined || value === "") {
      return [];
    }
    return Array.isArray(value) ? value : [value];
  }

  function isObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value) && !javaString(value);
  }

  function filled(value) {
    if (value === null || value === undefined || value === false) {
      return false;
    }
    if (Array.isArray(value)) {
      return value.length > 0;
    }
    if (typeof value === "object" && !javaString(value)) {
      return Object.keys(value).length > 0;
    }
    return text(value).length > 0;
  }

  // A QName or a path: no space, bounded.
  function qnameOf(value) {
    var q = text(isObject(value) ? (value.qname || value.requestable || "") : value);
    return q.length && q.length <= 300 && !/\s/.test(q) ? q : "";
  }

  function projectOf(qname) {
    return text(qname).split(/[./]/)[0];
  }

  function parentOf(qname) {
    var at = qname.lastIndexOf(".");
    return at > 0 ? qname.substring(0, at) : "";
  }

  function under(qname, ancestor) {
    return qname.length > ancestor.length && qname.indexOf(ancestor + ".") === 0;
  }

  api.toolName = function (sequence) {
    var writes = api.writeTools();
    var known = writes && typeof writes[sequence] === "string" ? writes[sequence] : "";
    return known || text(sequence).replace(/^tools_/, "").replace(/_/g, "-");
  };

  // Java behind the engine; the tests give their own.
  api.host = api.host || {
    now: function () {
      return Number(java.lang.System.currentTimeMillis());
    },
    digest: function (value) {
      var bytes = java.security.MessageDigest.getInstance("SHA-256").digest(new java.lang.String(value).getBytes("UTF-8"));
      var hex = "";
      for (var i = 0; i < bytes.length; i++) {
        var n = Number(bytes[i]);
        if (n < 0) {
          n += 256;
        }
        hex += (n < 16 ? "0" : "") + n.toString(16);
      }
      return hex;
    },
    newMap: function () {
      return new java.util.concurrent.ConcurrentHashMap();
    },
    // Two calls of one conversation at once each add their entry: no read-modify-write of a shared text.
    newDeque: function () {
      return new java.util.concurrent.ConcurrentLinkedDeque();
    },
    // The QName of the child named name under parentQName, "" when there is none: a compact tree-apply answer names the
    // parent of what it created (its touched roots), not the object.
    childQName: function (parentQName, name) {
      try {
        var manager = Packages.com.twinsoft.convertigo.engine.Engine.theApp.databaseObjectsManager;
        var parent = manager.getDatabaseObjectByQName(String(parentQName));
        var children = parent != null && parent.getAllChildren ? parent.getAllChildren() : null;
        for (var i = 0; children != null && i < children.size(); i++) {
          if (String(children.get(i).getName()) === String(name)) {
            return String(children.get(i).getFullQName());
          }
        }
      } catch (_noChild) {}
      return "";
    },
    warn: function (message) {
      try {
        Packages.com.twinsoft.convertigo.engine.Engine.logEngine.warn("[lib_ConvertigoMCP] " + message);
      } catch (_ignoreLog) {}
    },
    // The project the Eclipse Studio's dev viewer serves at a local URL (its /env.json), "" when unknown.
    urlProject: function (url) {
      try {
        if (!/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|[a-z0-9-]+\.localhost)(:\d+)?(\/|$)/i.test(String(url))) {
          return "";
        }
        if ((typeof C8O.viewerSession === "undefined" || typeof C8O.viewerSession.devProject !== "function") && typeof include === "function") {
          include("js/viewer_session.js");
        }
        return String(C8O.viewerSession.devProject(String(url)) || "");
      } catch (_noDevProject) {
        return "";
      }
    }
  };

  // The writes recorded are the tools of C8O.studioWriteConfirm.WRITE_TOOLS (every tool is a write or a read there).
  api.writeTools = function () {
    if ((typeof C8O.studioWriteConfirm === "undefined" || !C8O.studioWriteConfirm.WRITE_TOOLS) && typeof include === "function") {
      include("js/studio_write_confirm.js");
    }
    return C8O.studioWriteConfirm && C8O.studioWriteConfirm.WRITE_TOOLS ? C8O.studioWriteConfirm.WRITE_TOOLS : null;
  };

  // ---- What a write answered -------------------------------------------------------------------------------------
  // Each handler returns {objects: [{q, c, p?, fp?, k?, pr?, d?}], run?} or null (nothing to record). c: created,
  // changed, renamed (p: the QName before), moved (fp: the parent before), deleted. k: file, project, job, form or other
  // for what is not a project object (pr: its project); d: a short detail.

  function objectOut(out, q, change, extra) {
    q = qnameOf(q);
    if (!q.length) {
      return;
    }
    var o = { q: q, c: change };
    for (var key in (extra || {})) {
      if (extra[key] !== undefined && extra[key] !== "") {
        o[key] = extra[key];
      }
    }
    out.push(o);
  }

  function projectOut(out, project, change, detail) {
    project = qnameOf(project);
    if (project.length && project.indexOf(".") < 0) {
      out.push(detail ? { q: project, c: change, k: "project", pr: project, d: detail } : { q: project, c: change, k: "project", pr: project });
    }
  }

  function fileOut(out, project, path, change) {
    project = qnameOf(project);
    path = text(path).replace(/\\/g, "/").replace(/^\/+/, "");
    if (project.length && path.length && !/^[A-Za-z]:/.test(path) && path.indexOf("..") < 0) {
      out.push({ q: project + "/" + path, c: change, k: "file", pr: project });
    }
  }

  function appliedOut(out, applied) {
    var a = applied || {};
    var action = text(a.action);
    if (action === "create") {
      objectOut(out, a.qname, "created");
    } else if (action === "delete") {
      objectOut(out, a.qname, "deleted");
    } else if (action === "move") {
      objectOut(out, a.qname, "moved", { fp: qnameOf(a.fromParent) });
    } else {
      // updateExisting, setProperties, importVariables, setHandlers, declareSqlVariables...
      objectOut(out, a.qname, "changed");
    }
  }

  function sumActions(operations) {
    var sum = {};
    operations.forEach(function (op) {
      var byAction = op && isObject(op.appliedByAction) ? op.appliedByAction : {};
      for (var action in byAction) {
        sum[action] = (sum[action] || 0) + (Number(byAction[action]) || 0);
      }
    });
    return sum;
  }

  function treeApply(r, args, ctx) {
    if (truthy(r.dryRun)) {
      return null;
    }
    var out = [];
    var operations = list(r.operations).filter(function (op) {
      return isObject(op) && !/^(failed|skipped|not_run|pending)$/.test(text(op.status));
    });
    var full = operations.some(function (op) { return Array.isArray(op.applied); });
    if (full) {
      operations.forEach(function (op) {
        list(op.applied).forEach(function (applied) { appliedOut(out, applied); });
      });
      return { objects: out };
    }
    // The default compact answer: touchedQNames are roots, appliedByAction counts per action.
    var at = text(args.at).toLowerCase();
    at = at === "inside" || at === "before" || at === "after" ? at : "self";
    var roots = list(r.touchedQNames).map(qnameOf).filter(function (q) { return q.length; });
    var byAction = sumActions(operations);
    var applied = 0;
    for (var action in byAction) {
      applied += byAction[action];
    }
    if (!applied && !roots.length) {
      return null;
    }
    var target = qnameOf(args.target) || qnameOf(r.targetQName);
    if (at === "self") {
      var root = roots.indexOf(target) >= 0 || roots.length !== 1 ? target : roots[0];
      objectOut(out, root, "changed", { d: byAction["delete"] ? byAction["delete"] + " deleted inside" : "" });
      roots.forEach(function (q) {
        if (q !== root && !under(q, root) && !under(root, q)) {
          objectOut(out, q, "changed");
        }
      });
      return { objects: out };
    }
    var tree = parsed(args.tree);
    var name = isObject(tree) ? text(tree.name) : "";
    var notes = [].concat(list(r.notes), operations.reduce(function (all, op) { return all.concat(list(op.notes)); }, [])).join("\n");
    // at:"inside" over an existing child of that name updates it in place (databaseobject_batch.js): a change.
    var updated = (byAction.updateExisting || 0) > 0 || /already exists[\s\S]*updated in place/.test(notes);
    var change = !updated && (byAction.create || 0) > 0 ? "created" : "changed";
    var parents = roots.length ? roots.slice() : [];
    if (at === "inside" && target.length && parents.indexOf(target) < 0) {
      parents.push(target);
    }
    var child = "";
    for (var i = 0; i < parents.length && !child.length && name.length; i++) {
      child = qnameOf(ctx.host.childQName(parents[i], name));
    }
    if (child.length) {
      objectOut(out, child, change);
      roots.forEach(function (q) {
        if (q !== child && !under(child, q) && !under(q, child)) {
          objectOut(out, q, "changed");
        }
      });
    } else {
      (roots.length ? roots : [target]).forEach(function (q) {
        objectOut(out, q, "changed", { d: name.length ? (change === "created" ? "created " : "updated ") + name + " inside" : "" });
      });
    }
    return { objects: out };
  }

  function rename(r) {
    var from = qnameOf(r.qname);
    var to = qnameOf(r.newQName);
    if (!truthy(r.renamed) || !to.length || to === from) {
      return null;
    }
    var out = [];
    objectOut(out, to, "renamed", { p: from });
    return { objects: out };
  }

  function move(r) {
    if (!(truthy(r.done) || truthy(r.moved) || truthy(r.reordered))) {
      return null;
    }
    var out = [];
    objectOut(out, r.qname, "moved", { fp: qnameOf(r.fromParent) });
    return { objects: out };
  }

  function remove(r) {
    if (r.removed !== undefined && !truthy(r.removed)) {
      return null;
    }
    var out = [];
    objectOut(out, r.qname, "deleted");
    return { objects: out };
  }

  // The generators answer the roots they created (created), a page or a sequence, and the transactions with their status.
  function generated(r) {
    var out = [];
    list(r.created).forEach(function (q) { objectOut(out, q, "created"); });
    list(r.transactionsCreated).forEach(function (t) { objectOut(out, t, "created"); });
    list(r.transactions).forEach(function (t) {
      var status = text(t && t.status).toLowerCase();
      if (status !== "kept") {
        objectOut(out, t, status === "replaced" ? "changed" : "created");
      }
    });
    return out;
  }

  function sequenceCreate(r) {
    var out = generated(r);
    objectOut(out, r.qname, "created");
    return { objects: out };
  }

  function sqlTransactionCreate(r) {
    return { objects: generated(r) };
  }

  function pageCreate(r, args) {
    var out = generated(r);
    objectOut(out, r.page, "changed");
    var project = text(args.project) || projectOf(r.page);
    var details = [];
    var style = text(r.style);
    if (style.length && !/ kept$/.test(style)) {
      details.push(style.substring(0, 60));
    }
    var theme = text(r.theme);
    if (theme.length && !/^(none|AppTheme kept)/.test(theme)) {
      details.push("theme applied");
    }
    if (details.length) {
      projectOut(out, project, "changed", details.join(", "));
    }
    return { objects: out };
  }

  function themeApply(r, args) {
    var out = [];
    projectOut(out, text(r.project) || text(args.project), "changed", "theme" + (text(r.style).length ? " (" + text(r.style).substring(0, 40) + ")" : ""));
    return { objects: out };
  }

  // upsert-crud answers created, updated and deleted (25 each at most, with their counts).
  function crud(r, args) {
    var out = [];
    list(r.created).forEach(function (q) { objectOut(out, q, "created"); });
    list(r.updated).forEach(function (q) { objectOut(out, q, "changed"); });
    list(r.deleted).forEach(function (q) { objectOut(out, q, "deleted"); });
    var more = 0;
    ["created", "updated", "deleted"].forEach(function (key) {
      more += Math.max(0, (Number(r[key + "Count"]) || 0) - list(r[key]).length);
    });
    if (!out.length) {
      projectOut(out, text(r.project) || text(args.project), "changed", "data access");
    }
    return { objects: out, more: more };
  }

  function jsSet(r, args) {
    var out = [];
    // relativePath is relative to the js/ folder of the project
    var relative = text(r.relativePath) || (text(r.filename) || text(args.filename)).replace(/\\/g, "/").replace(/^\/+/, "").replace(/^js\//, "");
    fileOut(out, args.project, "js/" + relative.replace(/\\/g, "/").replace(/^\/+/, ""), truthy(r.created) ? "created" : "changed");
    return { objects: out };
  }

  function notesWrite(r, args) {
    var out = [];
    fileOut(out, text(r.project) || text(args.project), r.path, text(r.status) === "created" ? "created" : "changed");
    return { objects: out };
  }

  function stubSet(r) {
    var out = [];
    fileOut(out, r.project, r.relativePath, truthy(r.created) ? "created" : "changed");
    return { objects: out };
  }

  function projectDelete(r, args) {
    if (!truthy(r.deleted)) {
      return null;
    }
    var out = [];
    projectOut(out, text(r.project) || text(args.project), "deleted");
    return { objects: out };
  }

  function marketplaceImport(r, args) {
    var out = [];
    if (String(r.loadedBefore) !== "true" && truthy(r.loadedAfter)) {
      projectOut(out, r.project, "created", text(r.library) && text(r.library) !== text(r.project) ? "from " + text(r.library) : "");
    }
    var target = text(args.targetProject);
    if (target.length && (truthy(r.referenceAdded) || truthy(r.referenceUpdated))) {
      projectOut(out, target, "changed", "reference to " + (text(r.library) || text(r.project)));
    }
    return out.length ? { objects: out } : null;
  }

  function schedulerApply(r, args) {
    var status = text(r.status).toLowerCase();
    var change = status === "created" ? "created" : status === "deleted" ? "deleted" : status === "updated" ? "changed" : "";
    var name = qnameOf(r.name) || qnameOf(args.name);
    if (!change.length || !name.length) {
      return null;
    }
    return { objects: [{ q: name, c: change, k: "job", pr: text(args.project) }] };
  }

  function tagsApply(r, args) {
    var out = [];
    var project = text(r.project) || text(args.project);
    if (project.length) {
      projectOut(out, project, "changed", "tags");
    } else {
      out.push({ q: "workspace project tags", c: "changed", k: "other" });
    }
    return { objects: out };
  }

  // No Code: a form or an application of C8Oforms, by its id; never a value of the form.
  function form(change, detail) {
    return function (r, args) {
      // running: a large form written in a thread of its own (js/nocode_form_write_job.js); the answer of the call that
      // waits for it is recorded, once. repeated: a creation sent again, answered with the form made before (recorded then).
      // alreadyOnline: a publication of the revision already online, which publishes nothing (js/nocode_pm_tools.js).
      if (text(args.mode).toLowerCase() === "plan" || text(r.mode).toLowerCase() === "plan" || truthy(r.dryRun) || r.saved === false ||
        text(r.status).toLowerCase() === "running" || filled(r.repeated) || r.alreadyOnline === true) {
        return null;
      }
      var response = isObject(r.response) ? r.response : {};
      var candidates = [r.formId, r.id, isObject(r.form) ? r.form._id : "", response._id, response.id, args.id];
      var id = "";
      for (var i = 0; i < candidates.length && !id.length; i++) {
        id = SAFE_ID.test(text(candidates[i])) ? text(candidates[i]) : "";
      }
      var o = { q: id.length ? "form " + id : "a form", c: change, k: "form", pr: "C8Oforms" };
      if (detail) {
        o.d = detail;
      }
      return { objects: [o] };
    };
  }

  function baserowSchema(r, args) {
    // running: recorded from the answer of the call that waits for the apply (js/nocode_form_write_job.js)
    if (text(args.mode).toLowerCase() === "plan" || text(r.mode).toLowerCase() === "plan" || truthy(r.dryRun) || text(r.status).toLowerCase() === "running") {
      return null;
    }
    return { objects: [{ q: "Baserow schema", c: "changed", k: "other", pr: "C8Oforms" }] };
  }

  function nothing() {
    return null;
  }

  // databaseobject-copy: the copy is a new object, with its source named.
  function copy(r) {
    var out = [];
    objectOut(out, r.qname, "created", { d: qnameOf(r.source).length ? "copy of " + qnameOf(r.source) : "" });
    return out.length ? { objects: out } : null;
  }

  // A write tool with no handler of its own (a tool added later): what its answer names.
  function generic(r, args, ctx) {
    var out = generated(r);
    list(r.updated).forEach(function (q) { objectOut(out, q, "changed"); });
    list(r.deleted).forEach(function (q) { objectOut(out, q, "deleted"); });
    if (!out.length && qnameOf(r.newQName).length && qnameOf(r.qname).length && qnameOf(r.newQName) !== qnameOf(r.qname)) {
      objectOut(out, r.newQName, "renamed", { p: qnameOf(r.qname) });
    }
    if (!out.length && qnameOf(r.qname).length) {
      objectOut(out, r.qname, /(create|copy|add|import)/.test(ctx.tool) ? "created" : "changed");
    }
    if (!out.length) {
      projectOut(out, text(r.project) || text(args.project), "changed", ctx.tool);
    }
    return out.length ? { objects: out } : null;
  }

  // requestable-execute: a run of the application, ok or not. A write tool of this MCP run that way is that write.
  function runFailed(res) {
    if (text(res.status).toLowerCase() === "error" || filled(res.error)) {
      return true;
    }
    var payload = isObject(res.payload) ? res.payload : null;
    if (!payload) {
      return false;
    }
    if (isObject(payload.document)) {
      payload = payload.document;
    }
    return filled(payload.error) || payload.success === false || text(payload.success) === "false" ||
      (Array.isArray(payload.errors) && payload.errors.length > 0) || ERROR_STATUS.test(text(payload.status));
  }

  function execute(r, args, ctx) {
    var res = isObject(r.result) && (r.result.requestable !== undefined || r.result.status !== undefined) ? r.result : r;
    var requestable = qnameOf(res.requestable) || qnameOf(args.requestable);
    if (!requestable.length) {
      return null;
    }
    var parts = requestable.split(".");
    if (parts[0] === "lib_ConvertigoMCP") {
      var sequence = (parts[1] || "").replace(/^sq:/, "");
      var writes = api.writeTools() || {};
      if (parts.length !== 2 || writes[sequence] === undefined || sequence === EXECUTE || sequence === BATCH || runFailed(res)) {
        // the guides, the prompts and the reads of this MCP are not runs of an application
        return null;
      }
      var inner = isObject(res.payload) ? res.payload : null;
      inner = inner && isObject(inner.result) ? inner.result : inner;
      var innerArgs = parsed(args.variables);
      return inner ? api.entryOf(sequence, inner, isObject(innerArgs) ? innerArgs : {}, { via: "requestable-execute", host: ctx.host }) : null;
    }
    return { run: { r: requestable, ok: !runFailed(res) } };
  }

  // ---- Proofs ------------------------------------------------------------------------------------------------------
  // What proves a change (the proof ledger, api.proofState): the runs of requestable-execute (above), crud-proof and
  // seed-proof, and the verifier reports of browser-verify and subagent-run (profile verifier). Each is recorded ok or
  // not, with its project, never a value. {proof: {k: crud|seed|verifier, p: project, r?: requestable, ok, v?: verdict,
  // pages?: [path names of the passed checks of a partial report]}}

  api.PROOF_TOOLS = {
    tools_crud_proof: "crud-proof",
    tools_seed_proof: "seed-proof",
    tools_browser_verify: "browser-verify"
  };

  // <project>.<sequence> or <project>.<connector>.<transaction> (or their Studio QNames) as a QName.
  api.requestableQName = function (value) {
    var t = qnameOf(value);
    var parts = t.split(".");
    if (parts.length < 2) {
      return "";
    }
    if (parts.length === 2) {
      return parts[0] + ".sq:" + parts[1].replace(/^sq:/, "");
    }
    return parts[0] + ".cn:" + parts[1].replace(/^cn:/, "") + ".tr:" + parts.slice(2).join(".").replace(/^tr:/, "");
  };

  function crudProof(r, args) {
    var project = qnameOf(r.project) || qnameOf(args.project);
    if (!project.length || project.indexOf(".") >= 0) {
      return null;
    }
    return { proof: { k: "crud", p: project, ok: text(r.status).toLowerCase() === "success" } };
  }

  function seedProof(r, args) {
    var requestable = api.requestableQName(r.requestable || args.requestable);
    if (!requestable.length) {
      return null;
    }
    return { proof: { k: "seed", p: projectOf(requestable), r: requestable, ok: text(r.verdict).toLowerCase() === "replayable" } };
  }

  // The project a verifier report is about: given, the one of the viewer URL, else the dev viewer's (ctx.host.urlProject).
  function verifierProject(args, report, ctx) {
    var inputs = isObject(parsed(args.inputs)) ? parsed(args.inputs) : {};
    var named = qnameOf(args.project) || qnameOf(inputs.project);
    if (named.length && named.indexOf(".") < 0) {
      return named;
    }
    var urls = [text(args.url), text(inputs.url), text(report.finalUrl)];
    for (var i = 0; i < urls.length; i++) {
      var m = /\/projects\/([A-Za-z_][A-Za-z0-9_]*)\//.exec(urls[i]);
      if (m) {
        return m[1];
      }
    }
    for (var j = 0; j < urls.length; j++) {
      var dev = urls[j].length && typeof ctx.host.urlProject === "function" ? text(ctx.host.urlProject(urls[j])) : "";
      if (dev.length) {
        return dev;
      }
    }
    return "";
  }

  // A finished verifier report: passed is a proof; partial only for the pages its passed checks walked; failed or
  // not_checked is no proof. The path names of the passed checks are kept (80 characters, 10 at most), never evidence.
  function verifierOf(report, args, ctx, tool) {
    var verdict = text(report.verdict).toLowerCase();
    var proof = { k: "verifier", p: verifierProject(args, report, ctx), ok: verdict === "passed", v: verdict || "partial" };
    if (verdict === "partial") {
      var pages = [];
      list(report.checks).forEach(function (c) {
        if (isObject(c) && text(c.status).toLowerCase() === "passed" && pages.length < 10) {
          var name = text(c.path || c.check).substring(0, 80);
          if (name.length && pages.indexOf(name) < 0) {
            pages.push(name);
          }
        }
      });
      if (pages.length) {
        proof.pages = pages;
      }
    }
    return { proof: proof, tool: tool };
  }

  function browserVerify(r, args, ctx) {
    if (text(r.status).toLowerCase() !== "finished") {
      return null;
    }
    return verifierOf(r, args, ctx, "browser-verify");
  }

  // subagent-run: a verifier report is a proof; the writes of a constructor go through this MCP under the conversation of
  // the caller (recorded as they are made).
  function subagentRun(r, args, ctx) {
    var profile = text(r.profile || args.profile).toLowerCase();
    if (profile !== "verifier" || text(r.status).toLowerCase() !== "finished" || !isObject(r.report)) {
      return null;
    }
    return verifierOf(r.report, args, ctx, "subagent-run");
  }

  api.HANDLERS = {
    tools_databaseobject_tree_apply: treeApply,
    tools_databaseobject_rename: rename,
    tools_databaseobject_move: move,
    tools_databaseobject_delete: remove,
    tools_databaseobject_copy: copy,
    tools_business_sequence_create: sequenceCreate,
    tools_sql_transaction_create: sqlTransactionCreate,
    tools_upsert_crud: crud,
    tools_ngx_page_create: pageCreate,
    tools_ngx_theme_apply: themeApply,
    tools_project_js_set: jsSet,
    tools_project_notes_write: notesWrite,
    tools_requestable_stub_set: stubSet,
    tools_project_delete: projectDelete,
    tools_marketplace_import: marketplaceImport,
    tools_scheduler_apply: schedulerApply,
    tools_tags_apply: tagsApply,
    tools_requestable_execute: execute,
    tools_nocode_form_create: form("created"),
    tools_nocode_app_create: form("created"),
    tools_nocode_form_edit: form("changed"),
    tools_nocode_form_update: form("changed"),
    tools_nocode_form_publish: form("changed", "published"),
    // 2026-12-10-2 M2: the installed application of the form
    tools_nocode_form_pwa_update: form("changed", "installed application"),
    tools_nocode_baserow_schema_apply: baserowSchema,
    // batch-call records each of its writes itself (js/tools_batch_call.js), with the whole answer of its tool
    tools_batch_call: nothing,
    // a save or a reload changes no object, the production build writes generated files only
    tools_project_save: nothing,
    // a named version of an application: a version added to its history, the application does not change
    tools_nocode_form_version_create: nothing,
    // a group of No Code Studio and its members: no project object (js/nocode_groups.js)
    tools_nocode_group_create: nothing,
    tools_nocode_group_member_add: nothing,
    tools_project_reload: nothing,
    tools_project_source_sync: nothing,
    tools_mobile_builder_build: nothing,
    // a verifier report is a proof; the writes of a constructor go through this MCP under the conversation of the caller
    tools_subagent_run: subagentRun,
    tools_crud_proof: crudProof,
    tools_seed_proof: seedProof,
    tools_browser_verify: browserVerify
  };

  var RANK = { deleted: 0, moved: 1, renamed: 1, created: 2, changed: 3 };

  // Within an entry: one record per object, in the order of the call (deleted then created again is a change, created
  // then deleted is nothing, else the strongest change), nothing under an object the call created (it came with it),
  // the most telling first, MAX_OBJECTS_PER_ENTRY at most.
  function reduce(objects) {
    var byKey = {};
    var order = [];
    objects.forEach(function (o) {
      var key = (o.k || "") + "\n" + o.q;
      var known = byKey[key];
      if (!known) {
        byKey[key] = o;
        order.push(key);
      } else if (known.c === "deleted" && o.c === "created") {
        var replaced = {};
        for (var field in o) {
          replaced[field] = o[field];
        }
        replaced.c = "changed";
        byKey[key] = replaced;
      } else if (known.c === "created" && o.c === "deleted") {
        byKey[key] = null;
      } else if (known.c !== "created" && RANK[o.c] < RANK[known.c]) {
        byKey[key] = o;
      }
    });
    var kept = order.map(function (key) { return byKey[key]; }).filter(function (o) { return o !== null; });
    var created = kept.filter(function (o) { return !o.k && o.c === "created"; }).map(function (o) { return o.q; });
    kept = kept.filter(function (o) {
      return o.k || !created.some(function (q) { return under(o.q, q); });
    });
    kept.sort(function (a, b) { return RANK[a.c] - RANK[b.c]; });
    return kept;
  }

  // The entry of a call, or null: a read, an error, a call that changed nothing. {tool, via?, status, objects?, more?, run?}
  api.entryOf = function (sequence, answer, args, options) {
    var opts = options || {};
    var writes = api.writeTools();
    var proofTool = api.PROOF_TOOLS[sequence] !== undefined;
    if (!writes || (writes[sequence] === undefined && !proofTool) || !isObject(answer)) {
      return null;
    }
    if (sequence !== EXECUTE && !proofTool && (ERROR_STATUS.test(text(answer.status)) || filled(answer.error))) {
      return null;
    }
    var tool = api.PROOF_TOOLS[sequence] || api.toolName(sequence);
    var handler = api.HANDLERS[sequence] || generic;
    var found = handler(answer, isObject(args) ? args : {}, { host: opts.host || api.host, tool: tool });
    if (!found) {
      return null;
    }
    if (found.tool && !found.proof) {
      // a write of this MCP run through requestable-execute
      return found;
    }
    var entry = { tool: found.tool || tool };
    if (opts.via) {
      entry.via = String(opts.via);
    }
    if (found.proof) {
      entry.proof = found.proof;
      entry.status = found.proof.ok ? "ok" : "error";
      return entry;
    }
    entry.status = text(answer.status).toLowerCase() === "partial" ? "partial" : "ok";
    if (found.run) {
      entry.run = found.run;
      entry.status = found.run.ok ? "ok" : "error";
      return entry;
    }
    var objects = reduce(found.objects || []);
    if (!objects.length) {
      return null;
    }
    var more = Number(found.more) || 0;
    if (objects.length > api.MAX_OBJECTS_PER_ENTRY) {
      more += objects.length - api.MAX_OBJECTS_PER_ENTRY;
      objects = objects.slice(0, api.MAX_OBJECTS_PER_ENTRY);
    }
    entry.objects = objects;
    while (entry.objects.length > 1 && JSON.stringify(entry).length > api.MAX_ENTRY_CHARS) {
      entry.objects.pop();
      more++;
    }
    if (more > 0) {
      entry.more = more;
    }
    return entry;
  };

  // ---- The store -------------------------------------------------------------------------------------------------

  function header(contextObject, name) {
    try {
      var request = contextObject ? contextObject.httpServletRequest : null;
      return request ? text(request.getHeader(name)) : "";
    } catch (_noRequest) {
      return "";
    }
  }

  // {scope, key}: the conversation of the call, else its bearer, as a digest (the store never holds either).
  api.keyOf = function (contextObject, conversationId) {
    var id = text(conversationId);
    if (!CONVERSATION_ID.test(id)) {
      id = header(contextObject, "X-Convertigo-Conversation-Id");
    }
    if (CONVERSATION_ID.test(id)) {
      return { scope: "conversation", key: api.host.digest("write-journal 1\nconversation\n" + id) };
    }
    return { scope: "token", key: api.host.digest("write-journal 1\ntoken\n" + header(contextObject, "Authorization")) };
  };

  function timeOf(serialized) {
    var match = /^\{"t":(\d+)/.exec(String(serialized));
    return match ? Number(match[1]) : 0;
  }

  function keysOf(map) {
    var keys = map.keySet().toArray();
    var out = [];
    for (var i = 0; i < keys.length; i++) {
      out.push(String(keys[i]));
    }
    return out;
  }

  function itemsOf(deque) {
    var items = deque.toArray();
    var out = [];
    for (var i = 0; i < items.length; i++) {
      out.push(String(items[i]));
    }
    return out;
  }

  function trim(deque, now) {
    var items = itemsOf(deque);
    var total = 0;
    items.forEach(function (item) { total += item.length; });
    var count = items.length;
    var head = deque.peekFirst();
    while (head != null && (count > api.MAX_ENTRIES || total > api.MAX_JOURNAL_CHARS || now - timeOf(head) >= api.KEEP_MS)) {
      var dropped = deque.pollFirst();
      if (dropped == null) {
        break;
      }
      total -= String(dropped).length;
      count--;
      head = deque.peekFirst();
    }
  }

  // Journals expired or over MAX_JOURNALS (the least recently written first) leave the store; never the current one.
  function evict(journals, current, now) {
    var ages = [];
    keysOf(journals).forEach(function (key) {
      var deque = journals.get(key);
      var last = deque == null ? null : deque.peekLast();
      var at = last == null ? 0 : timeOf(last);
      if (key !== current && (last == null || now - at >= api.KEEP_MS)) {
        journals.remove(key);
      } else if (key !== current) {
        ages.push({ key: key, at: at });
      }
    });
    ages.sort(function (a, b) { return a.at - b.at; });
    while (ages.length && ages.length + 1 > api.MAX_JOURNALS) {
      journals.remove(ages.shift().key);
    }
  }

  // store: {get(key), set(key, value)} (context.server).
  api.append = function (store, key, entry, now) {
    // context.server has no putIfAbsent: of two first writes at once, one map is kept (as js/mcp_answer_pages.js)
    if (store.get(api.STORE_KEY) == null) {
      store.set(api.STORE_KEY, api.host.newMap());
    }
    var journals = store.get(api.STORE_KEY);
    var deque = journals.get(key);
    if (deque == null) {
      var fresh = api.host.newDeque();
      var prior = journals.putIfAbsent(key, fresh);
      deque = prior == null ? fresh : prior;
    }
    var serialized = { t: now };
    for (var field in entry) {
      if (field !== "t") {
        serialized[field] = entry[field];
      }
    }
    deque.addLast(JSON.stringify(serialized));
    trim(deque, now);
    evict(journals, key, now);
  };

  // {entries (oldest first), full: the journal holds MAX_ENTRIES and older ones may be gone}
  api.read = function (store, key, now) {
    var journals = store ? store.get(api.STORE_KEY) : null;
    var deque = journals == null ? null : journals.get(key);
    if (deque == null) {
      return { entries: [], full: false };
    }
    var entries = [];
    var items = itemsOf(deque);
    items.forEach(function (item) {
      if (now - timeOf(item) < api.KEEP_MS) {
        try {
          entries.push(JSON.parse(item));
        } catch (_unreadable) {}
      }
    });
    entries.sort(function (a, b) { return a.t - b.t; });
    return { entries: entries, full: items.length >= api.MAX_ENTRIES };
  };

  // The QNames this conversation (else this bearer) created through the MCP, for the tools that tell a new object from one
  // that existed before (js/requestable_contract.js). [] when unknown; never throws.
  api.createdQNames = function (contextObject) {
    try {
      var store = contextObject ? contextObject.server : null;
      if (store == null) {
        return [];
      }
      var read = api.read(store, api.keyOf(contextObject, "").key, api.host.now());
      var out = [];
      read.entries.forEach(function (entry) {
        (entry.objects || []).forEach(function (o) {
          if (o && o.c === "created" && typeof o.q === "string" && out.indexOf(o.q) < 0) {
            out.push(o.q);
          }
        });
      });
      return out;
    } catch (_unknownJournal) {
      return [];
    }
  };

  // How many distinct objects of a project this conversation (else this bearer) wrote: created, changed, moved, renamed or
  // deleted. 0 when unknown.
  api.changedCount = function (contextObject, project) {
    try {
      var store = contextObject ? contextObject.server : null;
      var name = text(project);
      if (store == null || !name.length) {
        return 0;
      }
      var seen = {};
      var count = 0;
      api.read(store, api.keyOf(contextObject, "").key, api.host.now()).entries.forEach(function (entry) {
        (entry.objects || []).forEach(function (o) {
          var q = o && typeof o.q === "string" ? o.q : "";
          if ((q === name || q.indexOf(name + ".") === 0) && !seen[q]) {
            seen[q] = true;
            count++;
          }
        });
      });
      return count;
    } catch (_unknownChanges) {
      return 0;
    }
  };

  // How many runs of a requestable this conversation (else this bearer) recorded, with requestable-execute. 0 when unknown.
  api.runCount = function (contextObject, requestable) {
    try {
      var store = contextObject ? contextObject.server : null;
      var wanted = text(requestable);
      if (store == null || !wanted.length) {
        return 0;
      }
      var count = 0;
      api.read(store, api.keyOf(contextObject, "").key, api.host.now()).entries.forEach(function (entry) {
        if (entry.run && text(entry.run.r) === wanted) {
          count++;
        }
      });
      return count;
    } catch (_unknownRuns) {
      return 0;
    }
  };

  // A mark of the last write of this conversation (else this bearer): the time and the number of its write entries, ""
  // when it wrote nothing or the journal is unknown. Another mark after a failure means something was written since
  // (js/repeated_failure.js lifts its refusal then). Never throws.
  api.writeMark = function (contextObject) {
    try {
      var store = contextObject ? contextObject.server : null;
      if (store == null) {
        return "";
      }
      var last = 0;
      var count = 0;
      api.read(store, api.keyOf(contextObject, "").key, api.host.now()).entries.forEach(function (entry) {
        if (entry.objects && entry.objects.length) {
          count++;
          last = Math.max(last, Number(entry.t) || 0);
        }
      });
      return count ? last + ":" + count : "";
    } catch (_unknownWrites) {
      return "";
    }
  };

  // mcp_endpoint after a tool answer (journalAfterToolCall) and batch-call after each of its writes. Never throws.
  // options: {conversationId (the router's, already checked), via}
  api.recordCall = function (contextObject, sequence, answer, args, options) {
    try {
      var opts = options || {};
      var entry = api.entryOf(String(sequence || ""), answer, args, { via: opts.via, host: api.host });
      var store = contextObject ? contextObject.server : null;
      if (!entry || store == null) {
        return null;
      }
      var now = api.host.now();
      var who = api.keyOf(contextObject, opts.conversationId);
      api.append(store, who.key, entry, now);
      // the proof state of the conversation, for the Agent Bridge (api.writeProofState); never fails the record
      try {
        var conversation = api.conversationIdOf(contextObject, opts.conversationId);
        if (conversation.length) {
          api.writeProofState(store, conversation, api.proofState(api.read(store, who.key, now).entries, now), now);
        }
      } catch (proofError) {
        api.host.warn("proof state: " + proofError);
      }
      return entry;
    } catch (journalError) {
      api.host.warn("write journal: " + journalError);
      return null;
    }
  };

  // ---- The proof ledger --------------------------------------------------------------------------------------------
  // Agents said "fixed" or "build OK" while the problem was still there: the rules were text only, and nothing recorded
  // whether a change had been proven after it was made. The journal now tells, per conversation, the objects changed and
  // not proven since their last change:
  // - backend objects (a QName with .sq: or .cn:; a step or a variable counts for its sequence, a transaction for itself,
  //   a change of a connector for any transaction of it): a requestable-execute of that sequence or transaction that
  //   answered ok after the change, or a crud-proof or seed-proof ok for its project, or a passed verifier report in its
  //   project;
  // - UI objects (the mobile application, its pages, shared components and actions, styles, i18n, the files of the
  //   Ionic app): a passed verifier report in their project only (a partial one for the pages its passed checks walked);
  // - project files (project-js-set and the like): any run of a requestable of their project that answered ok;
  // - deleted objects, and objects created then deleted, need none.
  // project-changes answers them in unproven; mcp_endpoint writes them for the Agent Bridge (api.writeProofState).

  api.PROOF_STORE_KEY = "lib_ConvertigoMCP.proofState";
  api.MAX_PROOF_CONVERSATIONS = 64;
  api.MAX_UNPROVEN = 40;
  api.UNPROVEN_NOTE = "Changed and not proven since: name every one of them in the final summary as not verified, and never " +
    "call them fixed, working or OK (nor the build); or prove them first: requestable-execute of the sequence or the " +
    "transaction, crud-proof or seed-proof, browser-verify for the pages.";

  // What a recorded object needs as a proof: {kind: backend|ui|file, project, requestable?, connector?, any?, page?}, or
  // null when it needs none (the project itself, a reference, a scheduler job, a No Code form...).
  api.proofScopeOf = function (o, tool) {
    var q = text(o && o.q);
    if (!q.length) {
      return null;
    }
    if (o.k === "file") {
      var fileProject = text(o.pr) || q.split("/")[0];
      var path = q.substring(fileProject.length + 1);
      // The project notes (project-notes-write: _private/docs/PROGRESS.md, docs/generated/...) and other documentation
      // are no code of the application: nothing to prove (a run ended with "PROGRESS.md not verified" under the answer).
      if (/\.(md|markdown|txt)$/i.test(path)) {
        return null;
      }
      if (/(^|\/)(_private\/ionic|DisplayObjects)\//.test(path) || /(^|\/)i18n\//.test(path) || /\.(scss|css|html)$/i.test(path)) {
        return { kind: "ui", project: fileProject };
      }
      return { kind: "file", project: fileProject };
    }
    if (o.k === "project") {
      if (tool === "ngx-theme-apply" || tool === "ngx-page-create") {
        return { kind: "ui", project: q };
      }
      if (tool === "upsert-crud") {
        return { kind: "backend", project: q, any: true };
      }
      return null;
    }
    if (o.k) {
      return null;
    }
    var parts = q.split(".");
    if (parts.length < 2) {
      return null;
    }
    var project = parts[0];
    if (/^sq:/.test(parts[1])) {
      return { kind: "backend", project: project, requestable: project + "." + parts[1] };
    }
    if (/^cn:/.test(parts[1])) {
      if (parts.length >= 3 && /^tr:/.test(parts[2])) {
        return { kind: "backend", project: project, requestable: parts.slice(0, 3).join(".") };
      }
      return { kind: "backend", project: project, connector: project + "." + parts[1] };
    }
    if (/^[A-Za-z]{1,4}:/.test(parts[1])) {
      // a reference, a URL mapper...: nothing to prove
      return null;
    }
    // the mobile application (its name has no prefix) and everything under it
    var page = "";
    for (var i = 2; i < parts.length && !page; i++) {
      var m = /^pg:(.+)$/.exec(parts[i]);
      if (m) {
        page = m[1];
      }
    }
    return { kind: "ui", project: project, page: page };
  };

  // The proof an entry brings: {tool, target, project, ok, k: run|crud|seed|verifier, requestable?, pages?}, or null.
  function proofOf(entry) {
    if (entry.run && entry.run.r) {
      var rq = api.requestableQName(entry.run.r);
      return rq.length ? { tool: entry.tool || "requestable-execute", target: rq, project: projectOf(rq), ok: entry.run.ok === true, k: "run", requestable: rq } : null;
    }
    var p = entry.proof;
    if (!p || !p.k) {
      return null;
    }
    return {
      tool: entry.tool, target: text(p.r) || text(p.p), project: text(p.p), ok: p.ok === true, k: p.k,
      requestable: text(p.r), pages: Array.isArray(p.pages) ? p.pages : []
    };
  }

  function namesPage(pages, page) {
    var wanted = text(page).toLowerCase();
    if (!wanted.length) {
      return false;
    }
    return pages.some(function (text_) {
      var words = String(text_).toLowerCase().split(/[^a-z0-9_]+/);
      return words.indexOf(wanted) >= 0;
    });
  }

  function proves(proof, item, uiProjects) {
    var s = item.scope;
    if (proof.k === "run") {
      if (s.kind === "backend") {
        return (s.requestable && s.requestable === proof.requestable) ||
          (s.connector && proof.requestable.indexOf(s.connector + ".tr:") === 0) ||
          (s.any === true && s.project === proof.project);
      }
      return s.kind === "file" && s.project === proof.project;
    }
    if (proof.k === "crud" || proof.k === "seed") {
      return (s.kind === "backend" || s.kind === "file") && s.project === proof.project;
    }
    if (proof.k === "verifier") {
      // a report whose project is unknown speaks for the only project with UI changes
      var project = proof.project || (uiProjects.length === 1 ? uiProjects[0] : "");
      if (!project.length || s.project !== project) {
        return false;
      }
      if (proof.ok) {
        return s.kind === "ui" || s.kind === "backend";
      }
      return s.kind === "ui" && namesPage(proof.pages || [], s.page);
    }
    return false;
  }

  // The proof state of a conversation from its journal entries (oldest first): {v, at, writes, unproven, lastProof}.
  // unproven: [{qname, project, kind, changedAt}], the most recent changes first, MAX_UNPROVEN at most; an object under
  // another one of the list (a step of a sequence) is given by that one.
  api.proofState = function (entries, now) {
    var items = {};
    var writes = 0;
    var lastProof = null;
    function keyOf(o) {
      return (o.k === "file" ? "file\n" : o.k === "project" ? "project\n" : "") + o.q;
    }
    function carry(from, to, t) {
      Object.keys(items).forEach(function (key) {
        var it = items[key];
        if (it.file || !(it.qname === from || under(it.qname, from))) {
          return;
        }
        delete items[key];
        var q = to + it.qname.substring(from.length);
        var scope = api.proofScopeOf({ q: q }, "");
        if (scope) {
          items[q] = { qname: q, scope: scope, changedAt: t, proven: false };
        }
      });
    }
    (entries || []).forEach(function (entry) {
      if (!entry || !(now - Number(entry.t) < api.KEEP_MS)) {
        return;
      }
      var t = Number(entry.t);
      var objects = Array.isArray(entry.objects) ? entry.objects : [];
      if (objects.length) {
        writes++;
      }
      objects.forEach(function (o) {
        if (!o || !o.q) {
          return;
        }
        if (o.c === "deleted") {
          Object.keys(items).forEach(function (key) {
            var it = items[key];
            if (key === keyOf(o) || (!o.k && !it.file && !it.project && under(it.qname, o.q))) {
              delete items[key];
            }
          });
          return;
        }
        if (o.c === "renamed" && o.p && o.p !== o.q) {
          carry(o.p, o.q, t);
        } else if (o.c === "moved" && o.fp && parentOf(o.q) !== o.fp) {
          carry(o.fp + "." + o.q.substring(o.q.lastIndexOf(".") + 1), o.q, t);
        }
        var scope = api.proofScopeOf(o, entry.tool);
        if (!scope) {
          return;
        }
        items[keyOf(o)] = { qname: o.q, scope: scope, changedAt: t, proven: false, file: o.k === "file", project: o.k === "project" };
      });
      var proof = proofOf(entry);
      if (!proof) {
        return;
      }
      lastProof = { tool: proof.tool, target: proof.target, at: t, ok: proof.ok };
      var uiProjects = [];
      Object.keys(items).forEach(function (key) {
        var it = items[key];
        if (!it.proven && it.scope.kind === "ui" && uiProjects.indexOf(it.scope.project) < 0) {
          uiProjects.push(it.scope.project);
        }
      });
      Object.keys(items).forEach(function (key) {
        var it = items[key];
        if (!it.proven && (proof.ok || proof.k === "verifier") && proves(proof, it, uiProjects)) {
          it.proven = true;
        }
      });
    });
    var open = Object.keys(items).map(function (key) { return items[key]; }).filter(function (it) { return !it.proven; });
    // an object under another unproven one that the same proof proves: the outer one stands for both, at the latest change
    var byQName = {};
    open.forEach(function (it) {
      if (!it.file && !it.project) {
        byQName[it.qname] = it;
      }
    });
    // the same proof for both: the same requestable, connector or page
    var sameProof = function (a, b) {
      return a.kind === b.kind && (a.requestable || "") === (b.requestable || "") && (a.connector || "") === (b.connector || "") &&
        (a.page || "") === (b.page || "") && (a.any === true) === (b.any === true);
    };
    var shown = open.filter(function (it) {
      if (it.file || it.project) {
        return true;
      }
      var parent = parentOf(it.qname);
      while (parent.indexOf(".") > 0) {
        var outer = byQName[parent];
        if (outer && sameProof(outer.scope, it.scope)) {
          outer.changedAt = Math.max(outer.changedAt, it.changedAt);
          return false;
        }
        parent = parentOf(parent);
      }
      return true;
    });
    shown.sort(function (a, b) { return b.changedAt - a.changedAt || (a.qname < b.qname ? -1 : 1); });
    return {
      v: 1,
      at: now,
      writes: writes,
      unproven: shown.slice(0, api.MAX_UNPROVEN).map(function (it) {
        return { qname: it.qname, project: it.scope.project, kind: it.scope.kind, changedAt: it.changedAt };
      }),
      lastProof: lastProof
    };
  };

  function hms(t) {
    var d = new Date(t);
    return pad(d.getUTCHours()) + ":" + pad(d.getUTCMinutes()) + ":" + pad(d.getUTCSeconds());
  }

  // "QName: changed at HH:MM:SS, no proof since" (UTC), for project-changes.
  api.unprovenLines = function (state, project) {
    var p = text(project);
    return (state && state.unproven ? state.unproven : []).filter(function (u) {
      return !p.length || u.project === p;
    }).map(function (u) {
      return line(u.qname + ": changed at " + hms(u.changedAt) + ", no proof since");
    });
  };

  // CONTRACT with lib_ConvertigoAgentBridge (and through it lib_ConvertigoAssistant): after every journal append of a
  // conversation that has an X-Convertigo-Conversation-Id, its proof state is written in the store the server shares
  // between requests (context.server, as the journal), under the key "lib_ConvertigoMCP.proofState": a
  // java.util.concurrent.ConcurrentHashMap from the RAW conversation id (the header value, checked with CONVERSATION_ID
  // /^[A-Za-z0-9._-]{1,128}$/) to a JSON string:
  //   {"v":1,"at":<ms>,"writes":<number of recorded writes in the conversation>,
  //    "unproven":[{"qname":"<QName>","project":"<project>","kind":"backend"|"ui"|"file","changedAt":<ms>}],
  //    "lastProof":{"tool":"<tool name>","target":"<QName or project>","at":<ms>,"ok":true|false}|null}
  // Bounded: 64 conversations at most (the oldest "at" leaves first), 40 unproven items at most (the most recent changes
  // first), nothing older than 24 h (entries past KEEP_MS are not counted, conversations not written for 24 h leave).
  // Never a data value: QNames, project and tool names, times and booleans only. Readers parse the JSON string and
  // ignore unknown fields; a missing key means no state (no write recorded through the MCP). docs/proof-state-contract.md.
  api.writeProofState = function (store, conversationId, state, now) {
    var id = text(conversationId);
    if (!store || !CONVERSATION_ID.test(id) || !state) {
      return false;
    }
    if (store.get(api.PROOF_STORE_KEY) == null) {
      store.set(api.PROOF_STORE_KEY, api.host.newMap());
    }
    var map = store.get(api.PROOF_STORE_KEY);
    map.put(id, JSON.stringify(state));
    var ages = [];
    keysOf(map).forEach(function (key) {
      if (key === id) {
        return;
      }
      var at = 0;
      try {
        at = Number(JSON.parse(String(map.get(key))).at) || 0;
      } catch (_unreadableState) {}
      if (!(now - at < api.KEEP_MS)) {
        map.remove(key);
      } else {
        ages.push({ key: key, at: at });
      }
    });
    ages.sort(function (a, b) { return a.at - b.at; });
    while (ages.length + 1 > api.MAX_PROOF_CONVERSATIONS) {
      map.remove(ages.shift().key);
    }
    return true;
  };

  // The raw conversation id of a call: the router's (already checked), else the header; "" without one.
  api.conversationIdOf = function (contextObject, conversationId) {
    var id = text(conversationId);
    if (!CONVERSATION_ID.test(id)) {
      id = header(contextObject, "X-Convertigo-Conversation-Id");
    }
    return CONVERSATION_ID.test(id) ? id : "";
  };

  // ---- project-changes -------------------------------------------------------------------------------------------

  function pad(n) {
    return (n < 10 ? "0" : "") + n;
  }

  function day(t) {
    var d = new Date(t);
    return d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate());
  }

  function clock(t) {
    var d = new Date(t);
    return pad(d.getUTCHours()) + ":" + pad(d.getUTCMinutes()) + ":" + pad(d.getUTCSeconds()) + "Z";
  }

  api.time = function (t) {
    return day(t) + " " + clock(t);
  };

  function span(first, last) {
    if (first === last) {
      return "at " + api.time(first);
    }
    return api.time(first) + " to " + (day(first) === day(last) ? clock(last) : api.time(last));
  }

  function line(value) {
    return value.length > api.MAX_LINE ? value.substring(0, api.MAX_LINE - 1) + "…" : value;
  }

  // The objects, as the calls left them: a rename or a move carries what was under the object to its new QName.
  function replay(entries) {
    var states = {};
    function keyOf(kind, q) {
      return kind + "\n" + q;
    }
    function state(o) {
      var key = keyOf(o.k || "", o.q);
      if (!states[key]) {
        states[key] = { k: o.k || "", q: o.q, pr: o.pr || "", entries: {}, details: [] };
      }
      return states[key];
    }
    function carry(from, to) {
      Object.keys(states).forEach(function (key) {
        var s = states[key];
        if (s.k || !(s.q === from || under(s.q, from))) {
          return;
        }
        var q = to + s.q.substring(from.length);
        delete states[key];
        var other = states[keyOf("", q)];
        if (other) {
          ["created", "changed", "deleted", "reordered"].forEach(function (flag) { other[flag] = other[flag] || s[flag]; });
          other.renamedFrom = other.renamedFrom || s.renamedFrom;
          other.movedFrom = other.movedFrom || s.movedFrom;
          for (var index in s.entries) {
            other.entries[index] = true;
          }
          other.details = other.details.concat(s.details);
        } else {
          s.q = q;
          states[keyOf("", q)] = s;
        }
      });
    }
    entries.forEach(function (entry, index) {
      (entry.objects || []).forEach(function (o) {
        var s;
        if (o.c === "renamed" && o.p && o.p !== o.q) {
          s = state({ q: o.p });
          if (!s.created && !s.renamedFrom) {
            s.renamedFrom = o.p;
          }
          carry(o.p, o.q);
          s = state(o);
        } else if (o.c === "moved") {
          var previous = o.fp && parentOf(o.q) !== o.fp ? o.fp + "." + o.q.substring(o.q.lastIndexOf(".") + 1) : "";
          if (previous.length) {
            s = state({ q: previous });
            if (!s.created && !s.movedFrom) {
              s.movedFrom = o.fp;
            }
            carry(previous, o.q);
            s = state(o);
          } else {
            s = state(o);
            s.reordered = true;
          }
        } else {
          s = state(o);
          if (o.c === "created") {
            if (s.deleted && !s.created) {
              // deleted, then made again: the object of the project was replaced
              s.deleted = false;
              s.changed = true;
            } else {
              s.created = true;
              s.deleted = false;
            }
          } else if (o.c === "deleted") {
            s.deleted = true;
            if (!o.k) {
              Object.keys(states).forEach(function (key) {
                if (!states[key].k && under(states[key].q, o.q)) {
                  states[key].deleted = true;
                }
              });
            }
          } else {
            s.changed = true;
          }
        }
        s.entries[index] = true;
        if (o.d && s.details.indexOf(o.d) < 0 && s.details.length < 4) {
          s.details.push(o.d);
        }
        if (!s.pr && o.pr) {
          s.pr = o.pr;
        }
      });
    });
    return Object.keys(states).map(function (key) {
      var s = states[key];
      s.project = s.pr || (s.k === "file" ? s.q.split("/")[0] : projectOf(s.q));
      return s;
    });
  }

  // An object folds into the nearest object listed above it when it is part of it: everything under a new object (but
  // what was moved there), what was deleted with its parent, a change under an object that changed. A deletion, a rename
  // or a move under an existing object keeps its own line.
  function fold(states) {
    var objects = states.filter(function (s) { return !s.k; });
    var byQName = {};
    objects.forEach(function (s) { byQName[s.q] = s; });
    objects.sort(function (a, b) { return a.q.length - b.q.length; });
    objects.forEach(function (s) {
      var parent = parentOf(s.q);
      var a = null;
      while (parent.length && parent.indexOf(".") > 0 && !a) {
        a = byQName[parent] || null;
        parent = parentOf(parent);
      }
      if (!a) {
        return;
      }
      var top = a.into || a;
      var onlyChanged = !s.created && !s.deleted && !s.renamedFrom && !s.movedFrom && !s.reordered;
      var folds = (a.deleted && s.deleted) ||
        (a.created && !a.deleted && !s.movedFrom) ||
        (!a.created && !a.deleted && !a.renamedFrom && !a.movedFrom && onlyChanged);
      if (folds) {
        s.into = top;
        top.inside = (top.inside || 0) + 1 + (s.inside || 0);
        for (var index in s.entries) {
          top.entries[index] = true;
        }
      }
    });
    return states.filter(function (s) { return !s.into; });
  }

  function stateText(s) {
    var parts = [];
    if (s.created && s.deleted) {
      parts.push("created then deleted");
    } else if (s.created) {
      parts.push("created");
    } else if (s.deleted) {
      parts.push("deleted");
    } else {
      // renamed back to its first name: no rename left
      if (s.renamedFrom && s.renamedFrom !== s.q) {
        parts.push("renamed from " + s.renamedFrom);
      }
      if (s.movedFrom && s.movedFrom !== parentOf(s.q)) {
        parts.push("moved from " + s.movedFrom);
      }
      if (s.reordered && !s.movedFrom) {
        parts.push("reordered");
      }
      if (s.changed || !parts.length) {
        parts.push("changed");
      }
    }
    var out = parts.join(", ");
    if (s.details.length) {
      out += " (" + s.details.join(", ") + ")";
    }
    if (s.inside) {
      out += " (+" + s.inside + " inside)";
    }
    return out;
  }

  function group(s) {
    if (s.created && s.deleted) {
      return 5;
    }
    if (s.deleted) {
      return 0;
    }
    if (s.created) {
      return 4;
    }
    if (s.renamedFrom || s.movedFrom || s.reordered) {
      return 1;
    }
    return s.k && s.k !== "file" ? 3 : 2;
  }

  function labelOf(s) {
    if (s.k === "project") {
      return s.q + " (project)";
    }
    if (s.k === "job") {
      return "scheduler job " + s.q + (s.pr ? " (" + s.pr + ")" : "");
    }
    if (s.k === "form") {
      return s.q + " (No Code)";
    }
    return s.q;
  }

  function usage(s, entries) {
    var counts = {};
    var order = [];
    var first = 0;
    var last = 0;
    Object.keys(s.entries).map(Number).sort(function (a, b) { return a - b; }).forEach(function (index) {
      var entry = entries[index];
      if (!counts[entry.tool]) {
        counts[entry.tool] = 0;
        order.push(entry.tool);
      }
      counts[entry.tool]++;
      first = first || entry.t;
      last = entry.t;
    });
    return order.map(function (tool) { return tool + " x" + counts[tool]; }).join(", ") + "; " + span(first, last);
  }

  // The answer of project-changes over the entries of a journal. options: {scope, project, since, full}
  // A name an agent gives to an object it means to delete: a probe, a test, a scratch copy. A run stopped at its time cap
  // left six probe transactions (zz_probe, zz_p_*) in an application's connector (17/11).
  api.TEMPORARY_NAME = /^(zz|tmp|temp|scratch|probe|test|essai)(_|\d|$)|(^|_)(probe|tmp|scratch)(_|\d|$)/i;

  api.summarize = function (entries, options) {
    var opts = options || {};
    var project = text(opts.project);
    var since = Number(opts.since) || 0;
    var considered = entries.filter(function (e) { return !since || e.t >= since; });
    var states = replay(considered.map(function (e) { return { tool: e.tool, objects: e.objects || [], t: e.t }; }));
    // the runs, per requestable
    var runs = {};
    considered.forEach(function (e) {
      if (!e.run || !e.run.r) {
        return;
      }
      var r = runs[e.run.r] || (runs[e.run.r] = { r: e.run.r, runs: 0, errors: 0, last: 0, ok: true });
      r.runs++;
      if (!e.run.ok) {
        r.errors++;
      }
      r.last = e.t;
      r.ok = e.run.ok === true;
    });
    var runList = Object.keys(runs).map(function (key) { return runs[key]; }).filter(function (r) {
      return !project.length || projectOf(r.r) === project;
    });
    states = states.filter(function (s) { return !project.length || s.project === project; });
    var shown = fold(states);
    var objects = shown.filter(function (s) { return s.k !== "file"; });
    var files = shown.filter(function (s) { return s.k === "file"; });
    var sortStates = function (a, b) {
      return group(a) - group(b) || (labelOf(a) < labelOf(b) ? -1 : labelOf(a) > labelOf(b) ? 1 : 0);
    };
    objects.sort(sortStates);
    files.sort(sortStates);
    runList.sort(function (a, b) { return b.errors - a.errors || (a.r < b.r ? -1 : 1); });
    var used = {};
    considered.forEach(function (e, index) {
      if (e.run ? (!project.length || projectOf(e.run.r) === project) : states.some(function (s) { return s.entries[index]; })) {
        used[index] = true;
      }
    });
    var times = Object.keys(used).map(function (index) { return considered[Number(index)].t; });

    var answer = { scope: opts.scope === "conversation" ? "conversation" : "token" };
    if (project.length) {
      answer.project = project;
    }
    if (since) {
      answer.since = api.time(since);
    }
    answer.calls = Object.keys(used).length;
    if (times.length) {
      answer.from = api.time(Math.min.apply(null, times));
      answer.to = api.time(Math.max.apply(null, times));
    }
    // Sequences and transactions that existed before this conversation and that it changed inside (steps, variables, SQL),
    // deleted or renamed: the app reads them, so the final report names them. Measured run (18/11): such a change was among
    // the objects of this answer, and the final report still said nothing else was changed.
    var createdHere = {};
    states.forEach(function (s) {
      if (!s.k && s.created) {
        createdHere[s.q] = true;
      }
    });
    var existing = {};
    states.forEach(function (s) {
      var m = s.k ? null : /^([^.]+\.(?:sq:[^.]+|cn:[^.]+\.tr:[^.]+))(?:\.|$)/.exec(String(s.q));
      if (!m || createdHere[m[1]] || (s.q === m[1] && !s.deleted && !s.renamedFrom)) {
        return;
      }
      existing[m[1]] = (existing[m[1]] || 0) + 1;
    });
    var existingNames = Object.keys(existing).sort();
    if (existingNames.length) {
      answer.existingChanged = existingNames.slice(0, 20).map(function (r) {
        return line(r + ": " + existing[r] + " object" + (existing[r] === 1 ? "" : "s") + " created, changed or deleted inside it or on it");
      });
      answer.existingChangedNote = "These sequences or transactions existed before this conversation and the app reads them: the " +
        "final report names each one and says whether the user asked for it. \"Nothing else was changed\" is false while this " +
        "list is not empty.";
    }
    answer.objects = objects.map(function (s) { return line(labelOf(s) + ": " + stateText(s) + "; " + usage(s, considered)); });
    answer.files = files.map(function (s) { return line(s.q + ": " + stateText(s) + "; " + usage(s, considered)); });
    // Objects this conversation created that are still there and named as a probe: delete them, or say why they stay.
    var temporary = objects.filter(function (s) {
      var last = String(s.q).split(".").pop().replace(/^[a-z]{2,3}:/, "");
      return s.created && !s.deleted && api.TEMPORARY_NAME.test(last);
    }).map(function (s) { return labelOf(s); });
    if (temporary.length) {
      answer.temporary = temporary.slice(0, 20);
      answer.temporaryNote = "Created by this conversation, still there, and named as a probe or a test: delete them with " +
        "databaseobject-delete before the final report, unless the user asked for them (an SQL expression is tried with sql-select, " +
        "not with a transaction created for it).";
    }
    // The objects changed and not proven since (the proof ledger), over the whole journal of the conversation.
    var proofNow = Number(opts.now) || entries.reduce(function (m, e) { return Math.max(m, Number(e.t) || 0); }, 0);
    var unproven = api.unprovenLines(api.proofState(entries, proofNow), project);
    if (unproven.length) {
      answer.unproven = unproven;
      answer.unprovenNote = api.UNPROVEN_NOTE;
    }
    answer.runs = runList.map(function (r) {
      return line(r.r + ": " + r.runs + (r.runs > 1 ? " runs, " + r.errors + (r.errors === 1 ? " error" : " errors") + ", the last " : " run, ") +
        (r.ok ? "ok" : "in error") + " at " + api.time(r.last));
    });
    var perProject = {};
    shown.concat(runList.map(function (r) { return { run: true, project: projectOf(r.r) }; })).forEach(function (s) {
      var p = perProject[s.project] || (perProject[s.project] = { objects: 0, files: 0, runs: 0 });
      if (s.run) {
        p.runs++;
      } else if (s.k === "file") {
        p.files++;
      } else {
        p.objects++;
      }
    });
    var plural = function (n, word) {
      return n + " " + word + (n === 1 ? "" : "s");
    };
    answer.projects = Object.keys(perProject).sort().map(function (p) {
      var c = perProject[p];
      return line(p + ": " + plural(c.objects, "object") + ", " + plural(c.files, "file") + ", " + plural(c.runs, "run"));
    });
    if (!answer.objects.length && !answer.files.length && !answer.runs.length && !(answer.unproven || []).length) {
      answer.note = "No write and no run recorded through the MCP" + (project.length ? " for " + project : "") +
        (since ? " since " + answer.since : "") + " in this " + (answer.scope === "conversation" ? "conversation" : "token's calls") + ".";
    }
    var unlisted = 0;
    Object.keys(used).forEach(function (index) {
      unlisted += Number(considered[Number(index)].more) || 0;
    });
    if (unlisted > 0) {
      answer.notListed = unlisted + " more object" + (unlisted === 1 ? "" : "s") + " of large calls (inside the objects they created " +
        "or changed) are not listed one by one.";
    }
    if (opts.full === true) {
      answer.kept = "Only the last " + api.MAX_ENTRIES + " writes are kept: older ones are not listed.";
    }
    answer.howToUse = api.HOW_TO_USE;
    return api.bound(answer);
  };

  function size(answer) {
    return JSON.stringify(answer, null, 2).length;
  }

  // Under BUDGET: the runs and the files first keep at most 40 and 30 lines, then the objects as many as fit (the most
  // telling first), then the others; what is left out is counted.
  api.bound = function (answer) {
    var omitted = {};
    var all = { objects: answer.objects, files: answer.files, runs: answer.runs, projects: answer.projects, unproven: answer.unproven || [] };
    function keep(name, count) {
      if (name === "unproven" && !all.unproven.length) {
        return;
      }
      answer[name] = all[name].slice(0, count);
      var left = all[name].length - answer[name].length;
      if (left > 0) {
        omitted[name] = left;
      } else {
        delete omitted[name];
      }
      answer.omitted = omitted;
      if (!Object.keys(omitted).length) {
        delete answer.omitted;
      }
    }
    function fit(name) {
      if (size(answer) <= api.BUDGET || !answer[name]) {
        return;
      }
      var low = 0;
      var high = answer[name].length;
      while (low < high) {
        var mid = Math.ceil((low + high) / 2);
        keep(name, mid);
        if (size(answer) <= api.BUDGET) {
          low = mid;
        } else {
          high = mid - 1;
        }
      }
      keep(name, low);
    }
    if (size(answer) > api.BUDGET) {
      answer.omitted = omitted;
      answer.more = "Lines left out to stay short (counted in omitted): call project-changes again with project or since.";
      keep("runs", Math.min(all.runs.length, 40));
      keep("files", Math.min(all.files.length, 30));
      keep("projects", Math.min(all.projects.length, 30));
      keep("unproven", Math.min(all.unproven.length, api.MAX_UNPROVEN));
      // what was not proven is cut last: the final summary must name it
      ["objects", "runs", "files", "projects", "unproven"].forEach(fit);
      if (!answer.omitted) {
        delete answer.more;
      }
    }
    // the help goes last, where a reader ends
    var howToUse = answer.howToUse;
    delete answer.howToUse;
    answer.howToUse = howToUse;
    return answer;
  };

  // project-changes: the journal of the caller's conversation, or of its bearer.
  api.execute = function (contextObject, params) {
    if (C8O.mcpAuth && typeof C8O.mcpAuth.authenticateRequest === "function") {
      var auth = C8O.mcpAuth.authenticateRequest(contextObject);
      if (!auth || auth.authenticated !== true) {
        throw new Error("A Convertigo MCP bearer token is required");
      }
    }
    var p = params || {};
    var project = given(p.project);
    var sinceText = given(p.since);
    var since = 0;
    if (sinceText.length) {
      since = /^\d+(\.0+)?$/.test(sinceText) ? Number(sinceText) : Date.parse(sinceText);
      if (!(since >= 0)) {
        throw new Error("since must be a time in milliseconds since 1970 (such as 1795000000000), or empty for the whole journal.");
      }
    }
    var who = api.keyOf(contextObject, "");
    var now = api.host.now();
    var journal = api.read(contextObject ? contextObject.server : null, who.key, now);
    var summary = api.summarize(journal.entries, { scope: who.scope, project: project, since: since, full: journal.full, now: now });
    // The pages copied from a model in this conversation that differ from it now (js/model_zones.js).
    try {
      if (typeof C8O.modelZones === "undefined" || typeof C8O.modelZones.summary !== "function") {
        include("js/model_zones.js");
      }
      var drifted = C8O.modelZones.summary(contextObject, project);
      if (drifted.length) {
        var howToUse = summary.howToUse;
        delete summary.howToUse;
        summary.modelDrift = drifted.slice(0, 10);
        summary.modelDriftNote = "These pages were copied from a model in this conversation and differ from it now: the final report " +
          "says what differs and whether the user asked for it.";
        summary.howToUse = howToUse;
      }
    } catch (_ignoreModelZones) {}
    return summary;
  };
})();

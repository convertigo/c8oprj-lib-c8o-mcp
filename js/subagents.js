// Shared storage contract across Tigo projects. Resolved only on the engine.
if (typeof C8O === "undefined") { var C8O = {}; }
if (typeof C8O.tigoAgentsDirectory !== "function") {
  C8O.tigoAgentsDirectory = function (workspaceRoot, FileClass) {
    var F = FileClass || Packages.java.io.File;
    var configured = "";
    try {
      var value = Packages.com.twinsoft.convertigo.engine.Engine.theApp.databaseObjectsManager.symbolsGetValue("assistant.agents.directory");
      configured = value == null ? "" : String(value).replace(/^\s+|\s+$/g, "");
    } catch (_noAgentsDirectorySymbol) {}
    if (!configured.length) { return new F(workspaceRoot, "agents"); }
    if (configured.indexOf("\u0000") !== -1) { throw new Error("Invalid assistant.agents.directory"); }
    var directory = new F(configured);
    if (!directory.isAbsolute()) { throw new Error("assistant.agents.directory must be an absolute path"); }
    if (directory.getParentFile() === null) { throw new Error("assistant.agents.directory must be a dedicated directory, not a filesystem root"); }
    return directory;
  };
}
// End shared storage contract.
// Shared gateway key contract (lib_ConvertigoAgentBridge configuredGatewayApiKey). Resolved only on the engine.
if (typeof C8O.tigoServerGatewayKey !== "function") {
  // The Convertigo gateway key of the server, for its own calls (never a user's key): the ciphered global symbol
  // agentbridge.gateway.apikey.secret when set (a value that cannot be a key gives none, never an older key), else the
  // first line of <agents>/convertigo/llm-api-key, else the CONVERTIGO_LLM_API_KEY environment variable. With
  // options.symbolOnly, the symbol's key alone. The key is never logged, put in an error or returned to a caller.
  C8O.tigoServerGatewayKey = function (workspaceRoot, options) {
    var trimmed = function (value) { return value == null ? "" : String(value).replace(/^\s+|\s+$/g, ""); };
    var symbol = "";
    try {
      symbol = trimmed(Packages.com.twinsoft.convertigo.engine.Engine.theApp.databaseObjectsManager.symbolsGetValue("agentbridge.gateway.apikey.secret"));
    } catch (_noKeySymbol) {}
    if (symbol.length) { return /^[A-Za-z0-9._~+\/=:-]{8,512}$/.test(symbol) ? symbol : ""; }
    if (options && options.symbolOnly) { return ""; }
    try {
      var F = Packages.java.io.File;
      var keyFile = new F(new F(C8O.tigoAgentsDirectory(workspaceRoot, F), "convertigo"), "llm-api-key");
      if (keyFile.isFile()) {
        var first = trimmed(String(new Packages.java.lang.String(Packages.java.nio.file.Files.readAllBytes(keyFile.toPath()), "UTF-8")).split(/\r?\n/)[0]);
        if (first.length && first.indexOf("#") !== 0) { return first; }
      }
    } catch (_noKeyFile) {}
    return trimmed(Packages.java.lang.System.getenv("CONVERTIGO_LLM_API_KEY"));
  };
}
// End shared gateway key contract.

// Shared sub-agent stop contract across Tigo projects (lib_ConvertigoMCP starts the runs, lib_ConvertigoAgentBridge stops
// the runs of a conversation it interrupts or closes). Keep this block identical in both. Resolved only on the engine.
// A run lives in <user workspace>/subagents/<runId>/run.json {conversationId, pid, lockFile}; the runner process started
// by the Studio is no child of the agent, so stopping the agent's turn or process left it building, and its project lock
// refused every other write (measured run, 17/11). tigoConversationSubagentRuns lists the live runs of a conversation (a
// quick read); tigoStopConversationSubagents stops them: stop.json written in the run folder (the runner reports why),
// SIGTERM to the runner (it stops its own agent and removes its lock), then a hard stop of what is left after 3 s and of
// the lock it still names. It returns the runIds stopped.
if (typeof C8O.tigoStopConversationSubagents !== "function") {
  C8O.tigoConversationSubagentRuns = function (conversationId) {
    var runs = [];
    var id = String(conversationId == null ? "" : conversationId).replace(/^\s+|\s+$/g, "");
    if (!/^[A-Za-z0-9._-]{1,128}$/.test(id)) { return runs; }
    var File = Packages.java.io.File;
    var Files = Packages.java.nio.file.Files;
    var root = new File(new File(String(Packages.com.twinsoft.convertigo.engine.Engine.USER_WORKSPACE_PATH)).getCanonicalFile(), "subagents");
    var dirs = root.isDirectory() ? root.listFiles() : null;
    for (var i = 0; dirs !== null && i < dirs.length; i++) {
      try {
        var runId = String(dirs[i].getName());
        var runFile = new File(dirs[i], "run.json");
        if (!/^(verify|build|sa)-\d{8}-\d{6}-[0-9a-f]{8}$/.test(runId) || !runFile.isFile()) { continue; }
        var meta = JSON.parse(String(new Packages.java.lang.String(Files.readAllBytes(runFile.toPath()), "UTF-8")));
        if (String(meta.conversationId || "") !== id) { continue; }
        var found = Packages.java.lang.ProcessHandle.of(Number(meta.pid || 0));
        if (found.isPresent() && found.get().isAlive()) {
          runs.push({ runId: runId, dir: dirs[i], root: root, lockFile: String(meta.lockFile || ""), process: found.get() });
        }
      } catch (_ignoreRun) {}
    }
    return runs;
  };
  C8O.tigoStopConversationSubagents = function (conversationId, reason) {
    var stopped = [];
    var Files = Packages.java.nio.file.Files;
    var System = Packages.java.lang.System;
    var runs = C8O.tigoConversationSubagentRuns(conversationId);
    for (var i = 0; i < runs.length; i++) {
      try {
        var run = runs[i];
        Files.write(new Packages.java.io.File(run.dir, "stop.json").toPath(), new Packages.java.lang.String(JSON.stringify({
          reason: String(reason || "its conversation was stopped"), at: Number(System.currentTimeMillis())
        })).getBytes("UTF-8"));
        var children = run.process.descendants().toArray();
        run.process.destroy();
        for (var deadline = System.currentTimeMillis() + 3000; run.process.isAlive() && System.currentTimeMillis() < deadline;) {
          Packages.java.lang.Thread.sleep(100);
        }
        for (var c = 0; c < children.length; c++) {
          if (children[c].isAlive()) { children[c].destroyForcibly(); }
        }
        if (run.process.isAlive()) { run.process.destroyForcibly(); }
        var lock = new Packages.java.io.File(run.lockFile);
        if (run.lockFile.length && lock.isFile() && String(lock.getCanonicalFile().getParent()) === String(run.root.getPath())) {
          var holder = {};
          try { holder = JSON.parse(String(new Packages.java.lang.String(Files.readAllBytes(lock.toPath()), "UTF-8"))); } catch (_badLock) {}
          if (String(holder.runId || "") === run.runId) { lock["delete"](); }
        }
        stopped.push(run.runId);
      } catch (_ignoreStop) {}
    }
    return stopped;
  };
}
// End shared sub-agent stop contract.

/*
 * Tigo sub-agents: the main agent hands a large piece of work to a sub-agent with a fresh context, its own model, its own
 * tools and its own limits, and gets back a short report; the sub-agent's context is then thrown away. The main agent
 * keeps the specification, the plan, the decisions and the reports, not the clicks or the tree reads of each piece.
 *
 * One service, several profiles. A profile names its runner (how the sub-agent runs), its default model, whether it may
 * write the project, its default limits (model turns, time, gateway cost) and the shape of its report:
 * - verifier: functional and visual browser proofs, read-only. Runner "vision-browser": a vision model of the gateway
 *   drives the Studio viewer through Playwright over CDP in a Node child process (node/browser_verify_agent.cjs).
 * - constructor: builds sequences, pages and tests through the Convertigo MCP. Runner "vibe-session" (stage 2).
 * A workspace file agents/convertigo/subagent-profiles.json may change a profile's model and limits. The verifier follows
 * the conversation's model when the Agent Bridge names one that reads images and that the gateway key may use
 * (js/conversation_model.js), and goes back to its own model when the gateway refuses that one or fails on it.
 * The verifier's gateway and model follow js/gateway_models.js (contract "Per-model gateway settings" with
 * lib_ConvertigoAgentBridge): agentbridge.gateway.url for the runner, the names above kept only when that gateway lists
 * them, the global symbol agentbridge.gateway.verifier_model (a model, or off) and agentbridge.gateway.default_model when
 * it reads images. Off or no model: an error side_model_off or side_model_unavailable, and no run.
 *
 * Every run lives in <user workspace>/subagents/<runId>/: run.json (profile, model, task, process, limits),
 * activity.jsonl (one line per step), agent-output.json (the final JSON line), agent.log, report.json, screenshots.
 * A call waits up to waitSec for the report: runs outlast some agent hosts' tool call limit (Vibe stops a call made from
 * its code after about one minute), so a longer run answers status "running" with its runId, and the same tool called
 * with that runId waits again. The report carries the usage of all the run's model calls, counted once by the Agent
 * Bridge per model and per sub-agent. The gateway key stays server side: it reaches the runner through its environment.
 */
if (typeof C8O === "undefined") { var C8O = {}; }
if (typeof include === "function") { include("js/user_key_server_policy.js"); include("js/conversation_model.js"); include("js/gateway_models.js"); }
C8O.subagents = C8O.subagents || {};

(function (api) {
  var GATEWAY_URL = "https://llm.convertigo.com/v1";
  var KEY_ENV = "CONVERTIGO_LLM_API_KEY";
  var DEFAULT_WAIT_SEC = 45;
  var MAX_WAIT_SEC = 280;
  // Vibe and Codex stop an MCP tool call after 60 s (mcp_timeout). In the PipelineCrm3 run of 13/11 every browser-verify
  // call died at 60.2 s: the 50 s wait came on top of the run's preparation, and a longer waitSec never answered at all,
  // so the agent recovered the runId from the folder and polled it with sleeps for minutes. A call now answers within
  // CALL_LIMIT_SEC of its own start, preparation included, whatever waitSec asks: "running" with the runId and the latest
  // activity, and the next call waits again.
  var CALL_LIMIT_SEC = 45;
  var LOCK_GRACE_MS = 90 * 1000;
  var RUN_ID = /^(verify|build|sa)-\d{8}-\d{6}-[0-9a-f]{8}$/;
  var ACTIVITY_SHOWN = 6;

  api.GATEWAY_URL = GATEWAY_URL;
  api.RUN_ID = RUN_ID;
  api.CALL_LIMIT_SEC = CALL_LIMIT_SEC;

  // Defaults; agents/convertigo/subagent-profiles.json may override model and limits per profile.
  api.PROFILES = {
    verifier: {
      label: "Vérificateur",
      description: "Functional and visual browser proofs on the Studio viewer, with a vision model. Read-only.",
      runner: "vision-browser",
      model: "mistral/mistral-large-4",
      followsConversation: true,
      readOnly: true,
      idPrefix: "verify",
      limits: { maxSteps: 40, timeBudgetSec: 150, maxCostUsd: 0.5 },
      bounds: { maxSteps: [6, 80], timeBudgetSec: [30, 540], maxCostUsd: [0.02, 5] }
    },
    constructor: {
      label: "Constructeur",
      description: "Builds a lot (sequences, a page, tests) in the project through the Convertigo MCP. One at a time per project.",
      runner: "vibe-session",
      model: "glm-5-3",
      readOnly: false,
      idPrefix: "build",
      limits: { maxSteps: 120, timeBudgetSec: 900, maxCostUsd: 1.5 },
      bounds: { maxSteps: [10, 400], timeBudgetSec: [60, 3600], maxCostUsd: [0.05, 10] }
    }
  };

  function str(value) {
    return value == null ? "" : String(value).trim();
  }

  function numberIn(value, fallback, min, max, name, integer) {
    var text = str(value);
    if (!text.length) {
      return fallback;
    }
    var parsed = integer ? parseInt(text, 10) : Number(text);
    if (isNaN(parsed)) {
      throw new Error(name + " must be a number.");
    }
    return Math.max(min, Math.min(max, parsed));
  }

  api.busyError = function (lockKey, runId) {
    var error = new Error("A sub-agent is already running on " + lockKey + ". Collect its report before starting another.");
    error.code = "SUBAGENT_BUSY";
    error.details = {lockKey: String(lockKey), runId: str(runId) || null};
    error.hint = str(runId) ? "Call subagent-run with runId alone: " + str(runId) + "."
      : "Read the current sub-agent activity to recover runId, then call subagent-run with runId alone.";
    return error;
  };

  api.str = str;

  // An object argument as a plain JS object: the MCP router passes it to the sequence as JSON text (a Java string in
  // Rhino, whose typeof is not "string").
  api.objectArg = function (value) {
    if (value === null || value === undefined) {
      return {};
    }
    if (Object.prototype.toString.call(value) === "[object Object]") {
      return value;
    }
    var text = str(value);
    if (text.charAt(0) === "{") {
      try {
        var parsed = JSON.parse(text);
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
      } catch (_notJson) {}
    }
    return {};
  };
  api.numberIn = numberIn;

  api.normalizeWaitSec = function (value) {
    return numberIn(value, DEFAULT_WAIT_SEC, 5, MAX_WAIT_SEC, "waitSec", true);
  };

  // A verifier walks its paths in about 25 s each: the default budget (150 s, 40 steps) stopped a 7-path check before the
  // last one, and the agent ran the whole check again (usage tests 29/10). The defaults grow with the paths asked; the
  // profile bounds and the call's own limits still win.
  api.scaledLimits = function (key, limits, params) {
    var scaled = { maxSteps: limits.maxSteps, timeBudgetSec: limits.timeBudgetSec, maxCostUsd: limits.maxCostUsd };
    if (key !== "verifier") {
      return scaled;
    }
    var design = params && (params.design === true || /^(true|1|yes)$/i.test(str(params.design)));
    var raw = design ? params.pages : (params && params.paths !== undefined && params.paths !== null ? params.paths : api.objectArg(params && params.inputs).paths);
    if (!Array.isArray(raw) && str(raw).charAt(0) === "[") {
      try {
        raw = JSON.parse(str(raw));
      } catch (_notJson) {}
    }
    var count = Array.isArray(raw) ? raw.length : (str(raw).length ? str(raw).split(/\r?\n/).filter(function (line) { return str(line).length; }).length : 0);
    // A design review opens each page at two widths (a few seconds) and reviews three pages at a time (about a minute each).
    scaled.timeBudgetSec = Math.max(limits.timeBudgetSec, design ? 90 + 25 * count : 40 * count);
    scaled.maxSteps = Math.max(limits.maxSteps, 9 * count);
    return scaled;
  };

  // The profile with the workspace overrides, then the call's own model and limits within the profile bounds. The model:
  // the call's, else the workspace's, else for a profile that follows the conversation the vision model the Agent Bridge
  // published for it (params.conversationModel, set by the tool from the server store, never an argument), else the
  // profile's. Only a model taken from the conversation has a fallbackModel: the profile's, when the gateway refuses the
  // conversation's model or fails on it before it answers (node/browser_verify_agent.cjs).
  // gateway: the verifier's context on the engine's gateway (js/gateway_models.js), or none (the rules of before): each
  // name kept only when that gateway lists it, then the global symbols; off or no model throws an error with its code.
  // The profile then carries gatewayUrl and the context (gateway) for the runner's configuration.
  api.resolveProfile = function (name, params, settings, gateway) {
    var key = str(name).toLowerCase() || "verifier";
    var base = api.PROFILES[key];
    if (!base) {
      throw new Error("Unknown profile " + name + ": use one of " + Object.keys(api.PROFILES).join(", ") + ".");
    }
    var override = (settings && settings.profiles && settings.profiles[key]) || {};
    var defaults = api.scaledLimits(key, base.limits, params);
    var limits = {};
    ["maxSteps", "timeBudgetSec", "maxCostUsd"].forEach(function (limit) {
      var bounds = base.bounds[limit];
      var fallback = numberIn(override[limit], Math.max(bounds[0], Math.min(bounds[1], defaults[limit])), bounds[0], bounds[1], limit,
        limit !== "maxCostUsd");
      limits[limit] = numberIn(params && params[limit], fallback, bounds[0], bounds[1], limit, limit !== "maxCostUsd");
    });
    var chosen = str(params && params.model) || str(override.model);
    var conversation = !chosen.length && base.followsConversation === true ? str(params && params.conversationModel) : "";
    var gm = C8O.gatewayModels;
    if (gateway && gm && key === "verifier") {
      var candidates = { explicit: [str(params && params.model), str(override.model)],
        chain: [base.followsConversation === true ? str(params && params.conversationModel) : "", base.model] };
      var side = gm.resolveSideModel("verifier", candidates, gateway);
      if (side.off) {
        var offError = new Error(side.code + ": " + side.message);
        offError.code = side.code;
        throw offError;
      }
      var fromConversation = side.source === "builtin" && side.index === 0 && str(candidates.chain[0]).length > 0;
      return {
        name: key,
        label: base.label,
        runner: base.runner,
        model: side.model,
        fallbackModel: fromConversation ? gm.refusalFallback("verifier", side.model, base.model, candidates, gateway) : "",
        readOnly: base.readOnly,
        idPrefix: base.idPrefix,
        limits: limits,
        gatewayUrl: gateway.url,
        gateway: gateway
      };
    }
    return {
      name: key,
      label: base.label,
      runner: base.runner,
      model: chosen || conversation || base.model,
      fallbackModel: conversation.length && conversation !== base.model ? base.model : "",
      readOnly: base.readOnly,
      idPrefix: base.idPrefix,
      limits: limits
    };
  };

  // The last JSON line of the runner output, or null while the run goes on.
  api.parseOutput = function (text) {
    var lines = str(text).split(/\r?\n/);
    for (var i = lines.length - 1; i >= 0; i--) {
      if (str(lines[i]).charAt(0) === "{") {
        try {
          return JSON.parse(lines[i]);
        } catch (_notJsonLine) {}
      }
    }
    return null;
  };

  api.relativePath = function (root, file) {
    var r = str(root).replace(/\\/g, "/").replace(/\/+$/, "");
    var f = str(file).replace(/\\/g, "/");
    if (r.length && f.indexOf(r + "/") === 0) {
      return f.substring(r.length + 1);
    }
    return f;
  };

  // The usage block the Agent Bridge sums per model and per sub-agent (counted once by runId).
  api.usageOf = function (usage, run, tool) {
    usage = usage || {};
    var cost = usage.cost === null || usage.cost === undefined || !isFinite(Number(usage.cost)) ? null : Number(usage.cost);
    return {
      tool: tool || "subagent-run",
      callId: str(usage.callId) || run.runId,
      runId: run.runId,
      profile: run.profile,
      model: str(usage.model) || run.model,
      requests: Number(usage.requests) || 0,
      inputTokens: Number(usage.inputTokens) || 0,
      cachedTokens: Number(usage.cachedTokens) || 0,
      outputTokens: Number(usage.outputTokens) || 0,
      reasoningTokens: Number(usage.reasoningTokens) || 0,
      totalTokens: Number(usage.totalTokens) || 0,
      cost: cost,
      // gateway: the cost the gateway charged; journal: the agent's estimate from its configured prices.
      costSource: cost === null ? "" : (usage.costSource === "journal" ? "journal" : "gateway"),
      currency: cost === null ? "" : "USD",
      durationMs: Number(usage.durationMs) || 0
    };
  };

  // The latest steps of a running sub-agent for the calling agent: its actions and what it says it is doing (kind
  // "thought"), without the successful network lines nor the model's reasoning text (Tigo shows those to the user).
  function activityOf(run) {
    var lines = (run.activity || []).filter(function (entry) {
      return entry && !(/^N\d+$/.test(str(entry.id)) && /: HTTP [23]\d\d$/.test(str(entry.text)));
    });
    return lines.slice(Math.max(0, lines.length - ACTIVITY_SHOWN)).map(function (entry) {
      // Only the fields of its output schema (subagentActivitySchema), each with its declared type.
      var shown = { at: Number(entry.at) || 0, turn: Number(entry.turn) || 0, text: str(entry.text).substring(0, 300) };
      if (str(entry.id).length) {
        shown.id = str(entry.id);
      }
      if (entry.kind === "thought") {
        shown.kind = "thought";
      }
      return shown;
    });
  }

  // Waits up to waitSec for the run's report, and never past CALL_LIMIT_SEC after the call started (callStartedAt).
  // toResult(output, run, root) shapes a finished run's answer.
  api.collect = function (runId, waitSec, host, runners, callStartedAt) {
    var run = host.readRun(runId);
    if (!run.exists) {
      throw new Error("Unknown runId " + runId + ": start a sub-agent with a profile and a task first.");
    }
    var deadline = Math.min(host.now() + waitSec * 1000, (Number(callStartedAt) || host.now()) + CALL_LIMIT_SEC * 1000);
    var runner = runners[run.runner];
    while (true) {
      var output = api.parseOutput(run.output);
      if (str(run.stopReason).length && (output === null || output.ok !== true) && !run.alive) {
        throw new Error("The " + run.profile + " sub-agent was stopped: " + str(run.stopReason) + ". It writes nothing more " +
          "and its project lock is released; start it again if the work is still needed.");
      }
      if (output !== null) {
        if (output.ok !== true) {
          throw new Error("The " + run.profile + " sub-agent failed: " + str(output.error));
        }
        output.reportFile = run.outDir + "/report.json";
        return runner.toResult(output, run, host.workspaceRoot());
      }
      if (!run.alive) {
        throw new Error("The " + run.profile + " sub-agent ended without a report; its log is in " +
          api.relativePath(host.workspaceRoot(), run.outDir) + "/agent.log.");
      }
      if (host.now() >= deadline) {
        return {
          status: "running",
          runId: runId,
          profile: run.profile,
          model: run.model,
          task: run.task,
          elapsedMs: Math.max(0, host.now() - run.startedAt),
          activity: activityOf(run),
          // A constructor of one side of a project (pack flow) lets the other side run at the same time.
          message: "The sub-agent is still working (a call waits at most " + CALL_LIMIT_SEC + " s). Call the same tool again " +
            "with this runId alone to wait for its report: that call waits for you, so never poll the run folder with shell " +
            "commands or sleeps; " +
            (str(run.scope).length
              ? "do not start another constructor on the " + str(run.scope) + " of this project meanwhile."
              : "do not start another sub-agent on the same browser or project meanwhile.")
        };
      }
      host.sleep(1000);
      run = host.readRun(runId);
    }
  };

  // runner: { prepare(params, profile, ctx, host) -> {command[], env, stdin, lockKey, task, meta, config}, toResult(output, run,
  // root) }; meta (pack, scope) goes to run.json. host: readKey(), readSettings(), newRun(prefix) -> {runId, outDir}, lock(key, runId, budgetMs) -> lockFile,
  // unlock(file), start(command[], env, stdinText, outDir, meta), readRun(runId), workspaceRoot(), now(), sleep(ms).
  api.run = function (params, host, runners, options) {
    params = params || {};
    options = options || {};
    // A server with per-user Tigo keys: no sub-agent outside the Bridge's confinement, whoever calls (user_key_server_policy.js)
    if (C8O.userKeyServerPolicy) {
      C8O.userKeyServerPolicy.assertAllows(options.usageTool === "browser-verify" ? "tools_browser_verify" : "tools_subagent_run");
    }
    var callStartedAt = host.now();
    var waitSec = api.normalizeWaitSec(params.waitSec);
    var resume = str(params.runId);
    if (resume.length) {
      if (!RUN_ID.test(resume)) {
        throw new Error("runId must be the id a previous call returned.");
      }
      return api.collect(resume, waitSec, host, runners, callStartedAt);
    }
    // the verifier's gateway and model (js/gateway_models.js); the key only when its list must be read
    var gateway = typeof host.gateway === "function" && C8O.gatewayModels ? host.gateway("verifier", function () { return str(host.readKey()); }) : null;
    var profile = api.resolveProfile(options.profile || params.profile, params, host.readSettings(), gateway);
    var runner = runners[profile.runner];
    if (!runner) {
      throw new Error("The " + profile.name + " profile is not available in this version of the Convertigo MCP.");
    }
    var key = str(host.readKey());
    if (!key.length) {
      throw new Error("No Convertigo agent key in this Studio: set it from the Tigo assistant (the same key the agent uses), " +
        "or define " + KEY_ENV + " for the Studio process. On a server, set the global symbol agentbridge.gateway.apikey.secret.");
    }
    var gatewayUrl = profile.gatewayUrl || GATEWAY_URL;
    var prepared = runner.prepare(params, profile, { gatewayUrl: gatewayUrl }, host);
    var run = host.newRun(profile.idPrefix);
    var config = prepared.config;
    config.outDir = run.outDir;
    config.callId = run.runId;
    config.profile = profile.name;
    config.usageTool = options.usageTool || "subagent-run";
    // The runner removes the lock when it exits; a lock older than its budget is stale. A refused lock (another run is
    // busy) leaves no empty run folder behind: an agent that listed the folders took one for a run and got Unknown runId.
    try {
      config.lockFile = host.lock(prepared.lockKey, run.runId, profile.limits.timeBudgetSec * 1000);
    } catch (lockError) {
      if (typeof host.discardRun === "function") {
        try { host.discardRun(run); } catch (_keepFolder) {}
      }
      throw lockError;
    }
    var env = {};
    env[KEY_ENV] = key;
    for (var name in prepared.env || {}) {
      env[name] = prepared.env[name];
    }
    var meta = {
      runId: run.runId,
      profile: profile.name,
      runner: profile.runner,
      model: profile.model,
      task: str(prepared.task).substring(0, 500),
      limits: profile.limits,
      conversationId: str(params.conversationId),
      lockFile: config.lockFile
    };
    ["pack", "scope"].forEach(function (key) {
      if (prepared.meta && str(prepared.meta[key]).length) {
        meta[key] = str(prepared.meta[key]);
      }
    });
    try {
      host.start(prepared.command, env, JSON.stringify(config), run.outDir, meta, gatewayUrl);
    } catch (e) {
      host.unlock(config.lockFile);
      throw e;
    }
    return api.collect(run.runId, waitSec, host, runners, callStartedAt);
  };

  // The tools that write a project. While a constructor builds a project, the MCP router refuses their calls on that
  // project from anyone but the constructor's own session (header X-Convertigo-Subagent-Run).
  api.WRITE_SEQUENCES = {
    tools_databaseobject_tree_apply: true, tools_databaseobject_delete: true, tools_databaseobject_move: true,
    tools_databaseobject_rename: true, tools_databaseobject_copy: true, tools_batch_call: true, tools_project_save: true, tools_project_reload: true, tools_project_source_sync: true,
    tools_project_js_set: true, tools_upsert_crud: true, tools_sql_transaction_create: true,
    tools_business_sequence_create: true, tools_facade_create: true, tools_ngx_page_create: true, tools_ngx_theme_apply: true, tools_marketplace_import: true, tools_requestable_stub_set: true,
    tools_scheduler_apply: true, tools_mobile_builder_build: true
  };

  function projectOfArguments(args) {
    args = args || {};
    var named = str(args.project || args.targetProject || args.projectName);
    if (named.length) {
      return named;
    }
    var spec = args.spec;
    if (typeof spec === "string" && str(spec).charAt(0) === "{") {
      try { spec = JSON.parse(spec); } catch (_notJson) { spec = null; }
    }
    if (spec && typeof spec === "object" && str(spec.project).length) {
      return str(spec.project);
    }
    var qname = str(args.target || args.qname || args.parentQName || args.source || args.requestable);
    return qname.length ? qname.split(".")[0] : "";
  }

  // The projects a tool call writes: its own arguments, or each call of a batch.
  api.projectsOfCall = function (sequence, args) {
    if (api.WRITE_SEQUENCES[sequence] !== true) {
      return [];
    }
    var projects = [];
    var add = function (p) {
      if (p.length && projects.indexOf(p) < 0) {
        projects.push(p);
      }
    };
    if (sequence === "tools_batch_call") {
      var calls = args && args.calls;
      if (typeof calls === "string" && str(calls).charAt(0) === "[") {
        try { calls = JSON.parse(calls); } catch (_notJson) { calls = []; }
      }
      (Array.isArray(calls) ? calls : []).forEach(function (call) {
        var nested = call && call.arguments;
        if (typeof nested === "string" && str(nested).charAt(0) === "{") {
          try { nested = JSON.parse(nested); } catch (_notJsonArgs) { nested = {}; }
        }
        add(projectOfArguments(nested));
      });
      add(projectOfArguments(args));
      return projects;
    }
    add(projectOfArguments(args));
    return projects;
  };

  // A constructor holding the project's lock, unless the call comes from that constructor: {runId, message} or null.
  api.projectWriteBlocked = function (project, runHeader, host) {
    var holder = host.readLock("project:" + project);
    if (!holder || !RUN_ID.test(str(holder.runId)) || Number(holder.expiresAt || 0) < host.now()) {
      return null;
    }
    if (str(runHeader) === str(holder.runId)) {
      return null;
    }
    var run = host.readRun(str(holder.runId));
    if (!run.exists || !run.alive) {
      // The runner is gone (stopped hard, Studio restarted): its lock goes with it.
      if (typeof host.dropLock === "function") {
        host.dropLock("project:" + project, str(holder.runId));
      }
      return null;
    }
    return {
      runId: holder.runId,
      message: "A constructor sub-agent (" + holder.runId + ") is building project " + project + ": wait for its report " +
        "(subagent-run with runId " + holder.runId + ") before writing to this project."
    };
  };

  // The engine owns the single process relay. Discover it without invoking it or using NativeJavaClass.class.
  api.engineProcessProxyAvailable = function () {
    try {
      var methods = Packages.java.lang.Class.forName("com.twinsoft.convertigo.engine.util.ProcessUtils").getMethods();
      for (var i = 0; i < methods.length; i++) {
        var parameters = methods[i].getParameterTypes();
        if (String(methods[i].getName()) === "configureProxyEnvironment" && parameters.length === 1 &&
            String(parameters[0].getName()) === "java.util.Map") { return true; }
      }
    } catch (_olderEngineProxyApi) {}
    return false;
  };

  // targetUrl: the main address the process reaches (the gateway), read by engines without the relay only.
  api.configureProcessProxy = function (environment, targetUrl) {
    var engine = Packages.com.twinsoft.convertigo.engine;
    var manager = engine.Engine.theApp.proxyManager;
    if (api.engineProcessProxyAvailable()) {
      // Call last: caller overrides must not replace the engine's destination-aware relay.
      engine.util.ProcessUtils.configureProxyEnvironment(environment);
      if (manager && manager.isEnabled()) {
        var relay = str(environment.get("HTTPS_PROXY") || environment.get("HTTP_PROXY"));
        if (!relay.length) { throw new Error("The engine proxy relay did not provide a subprocess proxy URL."); }
        ["npm_config_proxy", "npm_config_https_proxy", "NPM_CONFIG_PROXY", "NPM_CONFIG_HTTPS_PROXY", "PIP_PROXY"].forEach(function (key) { environment.put(key, relay); });
      }
      return;
    }
    // Engines without the relay (before 8.4.8): the manual proxy, or the route the PAC gives for the main address of the
    // process, one route for all of it.
    if (!manager || !manager.isEnabled()) { return; }
    var mode = str(manager.proxyMode).toLowerCase();
    if (mode !== "manual" && mode !== "auto") { throw new Error("Unable to resolve the Convertigo engine proxy settings."); }
    var route = mode === "auto" ? pacRoute(manager, str(targetUrl)) : { host: String(manager.getProxyServer()), port: Number(manager.getProxyPort()) };
    var relayUrl = "";
    if (route === null) {
      // direct access: no proxy, the bypass list only
    } else if (str(manager.proxyMethod).toLowerCase() === "ntlm") {
      relayUrl = String(engine.proxy.ntlm.NtlmConnectProxyBridge.getLocalProxyUrl());
    } else {
      var credentials = "";
      if (str(manager.proxyMethod).toLowerCase() === "basic" && str(manager.getProxyUser()).length) {
        credentials = encodeURIComponent(String(manager.getProxyUser())) + ":" + encodeURIComponent(String(manager.getProxyPassword() || "")) + "@";
      }
      relayUrl = "http://" + credentials + route.host + ":" + route.port;
    }
    if (relayUrl.length) {
      ["HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy", "npm_config_proxy", "npm_config_https_proxy", "NPM_CONFIG_PROXY", "NPM_CONFIG_HTTPS_PROXY", "PIP_PROXY"].forEach(function (key) { environment.put(key, relayUrl); });
    }
    var bypass = [], domains = manager.getBypassDomains();
    for (var d = 0; domains && d < domains.length; d++) { if (str(domains[d]).length) { bypass.push(str(domains[d])); } }
    ["localhost", "127.0.0.1", "::1"].forEach(function (host) { if (bypass.indexOf(host) < 0) { bypass.push(host); } });
    environment.put("NO_PROXY", bypass.join(","));
    environment.put("no_proxy", bypass.join(","));
  };

  // The proxy the PAC gives for an address, null for a direct access, which these engines also answer for a PAC script
  // that fails. An answer they cannot read (several choices) and a proxy with NTLM throw: no process starts then.
  function pacRoute(manager, targetUrl) {
    if (!targetUrl.length) { return null; }
    var route = null;
    try {
      var pac = manager.getPacInfos(targetUrl, String(new Packages.java.net.URI(targetUrl).getHost()));
      route = pac === null ? null : { host: str(pac.getServer()), port: Number(pac.getPort() || 0) };
    } catch (_pacError) {
      throw new Error("Unable to resolve the Convertigo engine proxy settings (auto). Check the proxy configuration and PAC script before starting the agent. " +
        "A PAC script that answers several choices (PROXY host:port; DIRECT) needs Convertigo 8.4.8 or later.");
    }
    if (route === null || !route.host.length || !(route.port > 0)) { return null; }
    if (str(manager.proxyMethod).toLowerCase() === "ntlm") {
      // The NTLM relay of these engines follows the manual proxy only.
      throw new Error("PAC proxy support with NTLM for agents requires an updated Convertigo engine (8.4.8 or later). Update the engine before starting the runtime.");
    }
    return route;
  }

  // The Studio side of the host: run folders, process start and state, locks, settings and the gateway key.
  api.javaHost = function () {
    var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
    var File = java.io.File;
    var Files = java.nio.file.Files;
    var workspace = new File(String(Engine.USER_WORKSPACE_PATH)).getCanonicalFile();
    var runsRoot = new File(workspace, "subagents");

    function readText(file) {
      return String(new java.lang.String(Files.readAllBytes(file.toPath()), "UTF-8"));
    }

    function writeText(file, text) {
      Files.write(file.toPath(), new java.lang.String(text).getBytes("UTF-8"));
    }

    var host = {
      // the server's key: the symbol agentbridge.gateway.apikey.secret, else the key file, else KEY_ENV
      readKey: function () {
        return str(C8O.tigoServerGatewayKey(workspace));
      },
      // the context of a side function on this engine's gateway (js/gateway_models.js)
      gateway: function (role, keyFn) {
        return C8O.gatewayModels && typeof C8O.gatewayModels.engineContext === "function" ? C8O.gatewayModels.engineContext(role, keyFn) : null;
      },
      readSettings: function () {
        try {
          var file = new File(new File(C8O.tigoAgentsDirectory(workspace, File), "convertigo"), "subagent-profiles.json");
          return file.isFile() ? JSON.parse(readText(file)) : {};
        } catch (_badSettings) {
          return {};
        }
      },
      workspaceRoot: function () {
        return String(workspace.getPath());
      },
      newRun: function (prefix) {
        var stamp = new java.text.SimpleDateFormat("yyyyMMdd-HHmmss").format(new java.util.Date());
        var runId = (prefix || "sa") + "-" + stamp + "-" + String(java.util.UUID.randomUUID().toString()).substring(0, 8);
        var dir = new File(runsRoot, runId);
        dir.mkdirs();
        return { runId: runId, outDir: String(dir.getPath()) };
      },
      // The folder of a run that could not start (lock refused), while still empty.
      discardRun: function (run) {
        var dir = new File(String(run && run.outDir || ""));
        var files = dir.isDirectory() ? dir.listFiles() : null;
        if (files !== null && files.length === 0 && RUN_ID.test(String(dir.getName()))) {
          dir["delete"]();
        }
      },
      // One run at a time per lock key (the browser of a verifier, the project of a constructor). The lock names the
      // running sub-agent; the runner deletes it when it exits, and it expires after the run's budget.
      lock: function (lockKey, runId, timeBudgetMs) {
        runsRoot.mkdirs();
        var lockFile = new File(runsRoot, ".lock-" + String(lockKey).replace(/[^0-9A-Za-z]+/g, "_"));
        if (lockFile.isFile()) {
          var holder = {};
          try {
            holder = JSON.parse(readText(lockFile));
          } catch (_badLock) {}
          var holderRun = RUN_ID.test(str(holder.runId)) ? host.readRun(str(holder.runId)) : { exists: false };
          if (Number(holder.expiresAt || 0) < java.lang.System.currentTimeMillis() || !holderRun.exists || !holderRun.alive) {
            lockFile["delete"]();
          } else {
            throw api.busyError(lockKey, holder.runId);
          }
        }
        var content = JSON.stringify({ runId: runId, expiresAt: java.lang.System.currentTimeMillis() + timeBudgetMs + LOCK_GRACE_MS });
        try {
          Files.write(lockFile.toPath(), new java.lang.String(content).getBytes("UTF-8"),
            java.nio.file.StandardOpenOption.CREATE_NEW, java.nio.file.StandardOpenOption.WRITE);
        } catch (_busy) {
          var starting = host.readLock(lockKey);
          throw api.busyError(lockKey, starting && starting.runId);
        }
        return String(lockFile.getPath());
      },
      readLock: function (lockKey) {
        var lockFile = new File(runsRoot, ".lock-" + String(lockKey).replace(/[^0-9A-Za-z]+/g, "_"));
        try {
          return lockFile.isFile() ? JSON.parse(readText(lockFile)) : null;
        } catch (_badLock) {
          return null;
        }
      },
      // The lock of a key while it still names this run.
      dropLock: function (lockKey, runId) {
        var lockFile = new File(runsRoot, ".lock-" + String(lockKey).replace(/[^0-9A-Za-z]+/g, "_"));
        try {
          if (lockFile.isFile() && str(JSON.parse(readText(lockFile)).runId) === str(runId)) {
            lockFile["delete"]();
          }
        } catch (_ignoreDropLock) {}
      },
      unlock: function (lockPath) {
        try {
          new File(String(lockPath))["delete"]();
        } catch (_ignoreUnlock) {}
      },
      // The runner process goes on after this call returns: its output, log, activity and process id stay in its folder.
      start: function (command, env, stdinText, outDir, meta, targetUrl) {
        var list = new java.util.ArrayList();
        for (var i = 0; i < command.length; i++) {
          list.add(String(command[i]));
        }
        var builder = new java.lang.ProcessBuilder(list);
        var environment = builder.environment();
        for (var name in env) {
          if (Object.prototype.hasOwnProperty.call(env, name)) {
            environment.put(String(name), String(env[name]));
          }
        }
        api.configureProcessProxy(environment, targetUrl);
        builder.directory(workspace);
        builder.redirectOutput(new File(outDir, "agent-output.json"));
        builder.redirectError(new File(outDir, "agent.log"));
        var process = builder.start();
        meta.pid = Number(process.pid());
        meta.startedAt = Number(java.lang.System.currentTimeMillis());
        writeText(new File(outDir, "run.json"), JSON.stringify(meta));
        var stdin = process.getOutputStream();
        try {
          stdin.write(new java.lang.String(stdinText).getBytes("UTF-8"));
        } finally {
          stdin.close();
        }
      },
      readRun: function (runId) {
        var dir = new File(runsRoot, runId);
        var runFile = new File(dir, "run.json");
        if (!runFile.isFile()) {
          return { exists: false };
        }
        var meta = {};
        try {
          meta = JSON.parse(readText(runFile));
        } catch (_badRun) {}
        var alive = false;
        try {
          var handle = java.lang.ProcessHandle.of(Number(meta.pid || 0));
          alive = handle.isPresent() && handle.get().isAlive();
        } catch (_noHandle) {}
        var outFile = new File(dir, "agent-output.json");
        var activity = [];
        var activityFile = new File(dir, "activity.jsonl");
        if (activityFile.isFile()) {
          var lines = readText(activityFile).split(/\r?\n/);
          for (var i = Math.max(0, lines.length - 40); i < lines.length; i++) {
            try {
              if (str(lines[i]).length) {
                activity.push(JSON.parse(lines[i]));
              }
            } catch (_partialLine) {}
          }
        }
        var shots = [];
        var files = dir.listFiles();
        for (var f = 0; files !== null && f < files.length; f++) {
          if (/\.png$/.test(String(files[f].getName()))) {
            shots.push(String(files[f].getPath()));
          }
        }
        shots.sort();
        return {
          exists: true,
          runId: runId,
          outDir: String(dir.getPath()),
          profile: str(meta.profile),
          runner: str(meta.runner),
          model: str(meta.model),
          task: str(meta.task),
          limits: meta.limits || {},
          pack: str(meta.pack),
          scope: str(meta.scope),
          output: outFile.isFile() ? readText(outFile) : "",
          stopReason: (function () {
            try {
              var stopFile = new File(dir, "stop.json");
              return stopFile.isFile() ? str(JSON.parse(readText(stopFile)).reason) : "";
            } catch (_badStop) {
              return "";
            }
          })(),
          alive: alive,
          startedAt: Number(meta.startedAt || 0),
          activity: activity,
          screenshots: shots
        };
      },
      now: function () {
        return Number(java.lang.System.currentTimeMillis());
      },
      sleep: function (ms) {
        java.lang.Thread.sleep(ms);
      }
    };
    return host;
  };
})(C8O.subagents);

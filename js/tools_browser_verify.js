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

/*
 * The verifier sub-agent (profile "verifier" of js/subagents.js, runner "vision-browser") and its browser-verify tool.
 * A vision model of the Convertigo LLM gateway (default mistral/mistral-large-4) drives the Studio browser of the
 * conversation (the JxBrowser viewer, through the same CDP endpoint as the agent's Playwright MCP), walks the paths it
 * is given in plain language, looks at its own screenshots and returns a short report: each check passed or failed
 * with its evidence, the visual defects seen, the screenshots saved in the Studio workspace.
 *
 * The calling agent keeps a small context: one tool call instead of one model step per click, evaluate or find.
 * The sub-agent only observes: it has no project, file or Convertigo tool, only the page.
 *
 * It runs as a Node child process (node/browser_verify_agent.cjs, the Studio Node.js and the playwright-core package
 * the Agent Bridge installs for the managed Playwright MCP). browser-verify is the verifier profile of subagent-run with
 * flat arguments (paths, checks...) and a flat report; both share the run store, the locks and the usage block.
 * The gateway and the model come from the verifier profile (js/subagents.js with js/gateway_models.js): the runner gets
 * gatewayUrl, model, fallbackModel and noReasoningModels, the models that must get no reasoning_effort (a reasoning: false
 * setting, or a model of another gateway that none of our tables knows and with no level known to work).
 */
if (typeof C8O === "undefined") { var C8O = {}; }
C8O.browserVerify = C8O.browserVerify || {};

(function (api) {
  var MAX_PATHS = 8;
  var MAX_CHECKS = 20;
  // The finishing pass (design: true): pages per call, automatic rounds per project, the window the rounds are counted in,
  // and the global symbol that turns it off for a Studio or a server.
  var MAX_DESIGN_PAGES = 8;
  var DESIGN_ROUNDS = 2;
  var DESIGN_WINDOW_MS = 6 * 3600 * 1000;
  var DESIGN_SYMBOL = "convertigo.mcp.design.review";

  function sa() {
    return C8O.subagents;
  }

  function str(value) {
    return value == null ? "" : String(value).trim();
  }

  // A JSON array (of strings or {name, steps}) or one item per line; bullets and numbers are dropped.
  api.parseList = function (value, name, max) {
    var items;
    if (Array.isArray(value)) {
      items = value;
    } else {
      var text = str(value);
      if (!text.length) {
        return [];
      }
      items = null;
      if (text.charAt(0) === "[") {
        try {
          items = JSON.parse(text);
        } catch (_notJson) {
          items = null;
        }
      }
      if (!Array.isArray(items)) {
        items = text.split(/\r?\n/).map(function (line) {
          return line.replace(/^\s*(?:[-*]|\d+[.)])\s*/, "").trim();
        });
      }
    }
    var out = [];
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      if (item && typeof item === "object") {
        var steps = str(item.steps || item.description || item.path || item.check);
        if (steps.length) {
          out.push(str(item.name).length ? { name: str(item.name), steps: steps } : steps);
        }
      } else if (str(item).length) {
        out.push(str(item));
      }
    }
    if (out.length > max) {
      throw new Error(name + ": at most " + max + " items per call; split the verification in several calls.");
    }
    return out;
  };

  // Only a loopback CDP endpoint: the sub-agent must drive the Studio browser, never a remote one.
  api.normalizeCdpEndpoint = function (port, endpoint) {
    var p = parseInt(str(port) || "0", 10);
    if (!isNaN(p) && p >= 1024 && p <= 65535) {
      return "http://127.0.0.1:" + p;
    }
    var text = str(endpoint).replace(/\/json(?:\/version)?\/?$/, "").replace(/\/+$/, "");
    if (!text.length) {
      return "";
    }
    if (!/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d{4,5}$/.test(text)) {
      throw new Error("cdpEndpoint must be a loopback address such as http://127.0.0.1:<port>.");
    }
    return text;
  };

  api.relativePath = function (root, file) {
    return sa().relativePath(root, file);
  };

  // The window the verifier works in. The Studio viewer pane can be very narrow (197 px seen in run 6), which made
  // layouts look broken: the verification emulates this size and the pane gets its own back when the verifier
  // disconnects. "desktop" (default) 1280x800, "mobile" 390x844, "<width>x<height>" or {width, height}.
  api.parseViewport = function (value) {
    var text = str(value).toLowerCase();
    if (value && typeof value === "object" && value.width && value.height) {
      return { width: Math.max(320, Math.min(3840, Number(value.width) || 1280)), height: Math.max(320, Math.min(2160, Number(value.height) || 800)) };
    }
    if (text === "mobile") {
      return { width: 390, height: 844 };
    }
    var m = /^(\d{3,4})\s*x\s*(\d{3,4})$/.exec(text);
    if (m) {
      return api.parseViewport({ width: Number(m[1]), height: Number(m[2]) });
    }
    return { width: 1280, height: 800 };
  };

  // The facts for the sub-agent as text: a text as it is, {name: value} facts and lists one per line. An agent sent
  // {demoAccount, expectedKpis, note} and the call was refused before it started (PipelineCrm 12/11).
  api.hintsText = function (value) {
    if (value === null || value === undefined) {
      return "";
    }
    var data = value;
    if (typeof value !== "object" || (typeof value.getClass === "function")) {
      var text = str(value).trim();
      if (!/^[\[{]/.test(text)) {
        return text;
      }
      try {
        data = JSON.parse(text);
      } catch (_notJson) {
        return text;
      }
    }
    var lines = [];
    (function walk(v, prefix) {
      if (Array.isArray(v)) {
        v.forEach(function (x) { walk(x, prefix); });
      } else if (v !== null && typeof v === "object") {
        Object.keys(v).forEach(function (k) { walk(v[k], prefix.length ? prefix + "." + k : k); });
      } else if (str(v).length) {
        lines.push(prefix.length ? prefix + ": " + str(v) : str(v));
      }
    })(data, "");
    return lines.join("\n");
  };

  // The agent browser of the Electron Studio: its CDP port in the system property convertigo.studio.cdp.port (only the
  // Electron Studio sets it). It is the one browser the sub-agent can drive there, whatever port the conversation asked.
  api.studioAgentBrowserPort = function (readProperty) {
    var raw = "";
    try {
      raw = str(readProperty ? readProperty("convertigo.studio.cdp.port") : java.lang.System.getProperty("convertigo.studio.cdp.port"));
    } catch (_noProperty) {
      raw = "";
    }
    var port = /^\d+$/.test(raw.trim()) ? parseInt(raw.trim(), 10) : 0;
    return port >= 1024 && port <= 65535 ? port : 0;
  };

  // subagent-run passes its inputs in `inputs` (url, paths, checks, hints); browser-verify passes them flat. Without
  // paths, the task itself is the path to walk.
  function verifierInputs(params) {
    var inputs = sa().objectArg(params.inputs);
    var pick = function (key) {
      return params[key] !== undefined && params[key] !== null && str(params[key]).length ? params[key] : inputs[key];
    };
    var paths = api.parseList(pick("paths"), "paths", MAX_PATHS);
    if (!paths.length && str(params.task).length) {
      paths = [str(params.task)];
    }
    // checks alone are the paths to walk: the first call of a measured run gave only checks and was refused (17/11)
    var checks = api.parseList(pick("checks"), "checks", MAX_CHECKS);
    if (!paths.length && checks.length) {
      paths = checks.slice(0, MAX_PATHS);
    }
    var design = api.isDesign(params) || api.isDesign(inputs);
    return {
      url: str(pick("url")),
      project: str(pick("project")),
      design: design,
      pages: design ? api.parseList(pick("pages"), "pages", MAX_DESIGN_PAGES) : [],
      maxPages: Math.max(1, Math.min(MAX_DESIGN_PAGES, parseInt(str(pick("maxPages")) || "6", 10) || 6)),
      viewport: api.parseViewport(pick("viewport")),
      paths: paths,
      checks: checks,
      hints: [api.hintsText(pick("hints")), str(params.reportFormat).length ? "Report format asked: " + str(params.reportFormat) : ""]
        .filter(function (x) { return x.length; }).join("\n")
    };
  }

  api.isDesign = function (params) {
    var value = params ? params.design : null;
    return value === true || /^(true|1|yes)$/i.test(str(value));
  };

  // The project a design review is about: given, the one of the viewer URL, else the viewer's own address (the Studio's
  // dev viewer serves each project on its own port: two apps shared one count of rounds, 16/11).
  api.designProject = function (url, project) {
    var named = str(project) || (/\/projects\/([A-Za-z_][A-Za-z0-9_]*)\//.exec(str(url)) || [])[1] || "";
    if (named.length) {
      return named;
    }
    var origin = /^https?:\/\/([^\/?#]+)/i.exec(str(url));
    return origin ? origin[1].toLowerCase() : "";
  };

  // The rounds of the finishing pass for a project: two automatic ones (the review, then the re-check of the failed pages)
  // in DESIGN_WINDOW_MS; a third only when the user asked for it. Returns {round, roundsLeft} once recorded, or {skip}.
  api.designRound = function (ledger, project, userAsked, now) {
    var data = ledger.read() || {};
    var key = project || "(app)";
    var kept = (data[key] || []).filter(function (t) { return now - Number(t) < DESIGN_WINDOW_MS; });
    if (kept.length >= DESIGN_ROUNDS && !userAsked) {
      return { skip: "The finishing pass of " + key + " already ran " + kept.length + " times: its rounds are used up (a review, then one re-check of " +
        "the failed pages). Leave the remaining points in the final answer, or run it again with userAsked:true only if the user asks for another pass." };
    }
    kept.push(now);
    data[key] = kept;
    ledger.write(data);
    return { round: kept.length, roundsLeft: Math.max(0, DESIGN_ROUNDS - kept.length) };
  };

  // The answer of a verifier that cannot start because the Studio browser does not answer (js/browser_reach.js): the
  // cause and that browser proof is impossible in this turn. The agent waited and retried 5 minutes on such a browser.
  api.unreachable = function (endpoint, cause) {
    if (typeof C8O.browserReach === "undefined" && typeof include === "function") {
      try {
        include("js/browser_reach.js");
      } catch (_noReach) {}
    }
    if (typeof C8O.browserReach !== "undefined") {
      return C8O.browserReach.refusal(endpoint, cause);
    }
    return "browserControlReady false: the Studio browser does not answer on " + String(endpoint).replace(/^[a-z]+:\/\//i, "") +
      ": " + (str(cause) || "no answer") + ". Browser proof is impossible in this turn: retry at most once, after about 10 s; " +
      "then prove the backend with requestable-execute and report every page and visual check as NOT verified.";
  };

  // The runner of the verifier profile: the browser to drive, the Node agent and its configuration.
  api.runner = {
    prepare: function (params, profile, ctx, host) {
      var inputs = verifierInputs(params);
      if (inputs.design && !inputs.pages.length) {
        throw new Error("pages is required with design: the addresses of the pages to review, relative to url (the viewerHomeUrl of " +
          "mobile-builder-open), for example [\"dashboard\", \"items\", \"item-form\"].");
      }
      if (inputs.design && !inputs.url.length) {
        throw new Error("url is required with design: the viewerHomeUrl of mobile-builder-open, which the page addresses are relative to.");
      }
      if (!inputs.paths.length && !inputs.design) {
        throw new Error("paths is required: the paths to walk and check, in plain language, for example " +
          "[\"Log in as the demo user, open the orders list, check that 3 orders are shown\"].");
      }
      if (/\/gw\//.test(inputs.url)) {
        if (!inputs.project.length || typeof host.ensureDev !== "function") {
          throw new Error("A Flow dev viewer requires inputs.project (the application project) to run dev.ensure before verification.");
        }
        var ensured = host.ensureDev(inputs.project, params);
        if (!ensured || ensured.ok !== true || ensured.pending === true) {
          throw new Error("visualiseur arrêté: dev.ensure did not make the application ready. " + str(ensured && ensured.message));
        }
        inputs.url = str(ensured.openUrl) || inputs.url;
      }
      var reasoning = str(params.reasoning).toLowerCase();
      if (reasoning.length && reasoning !== "none" && reasoning !== "high") {
        throw new Error("reasoning must be none or high.");
      }
      var cdpEndpoint = host.cdpEndpoint(params);
      if (!cdpEndpoint.length) {
        throw new Error("No Studio browser for this conversation: open the application with mobile-builder-open first " +
          "(it starts the viewer this sub-agent drives), then call again.");
      }
      // The probe answers the loopback address where the viewer shows a page (true keeps the given one). A browser that
      // does not answer is said at once, before a run, a lock or a model call: no time budget is spent on it.
      var live = host.probe(cdpEndpoint);
      if (!live) {
        throw new Error(api.unreachable(cdpEndpoint, host.lastProbeCause));
      }
      if (typeof live === "string") {
        cdpEndpoint = live;
      }
      return {
        command: [host.nodePath(), host.scriptPath()],
        env: { PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: "1" },
        lockKey: cdpEndpoint,
        task: str(params.task) || (inputs.design ? "Design review: " + inputs.pages.map(function (p) { return typeof p === "string" ? p : p.name + " " + p.steps; }).join(", ")
          : inputs.paths.map(function (p) { return typeof p === "string" ? p : p.name + ": " + p.steps; }).join(" / ")),
        config: {
          mode: inputs.design ? "design" : "walk",
          pages: inputs.pages.map(function (p) { return typeof p === "string" ? p : { name: p.name, path: p.steps }; }),
          maxPages: inputs.maxPages,
          gatewayUrl: ctx.gatewayUrl,
          model: profile.model,
          fallbackModel: profile.fallbackModel || "",
          noReasoningModels: api.noReasoningModels(profile, reasoning || "none"),
          reasoning: reasoning || "none",
          cdpEndpoint: cdpEndpoint,
          url: inputs.url,
          viewport: inputs.viewport,
          paths: inputs.paths,
          checks: inputs.checks,
          context: inputs.hints.substring(0, 2000),
          maxSteps: profile.limits.maxSteps,
          timeBudgetMs: profile.limits.timeBudgetSec * 1000,
          maxCostUsd: profile.limits.maxCostUsd,
          playwrightModule: host.playwrightModule()
        }
      };
    },
    // A finished verification: the report with workspace-relative screenshots, the run figures and the usage. The step
    // trace stays in report.json next to the screenshots.
    toResult: function (output, run, root) {
      var report = output.report || {};
      // A partial report (cut by the time budget) carries its last steps in the summary: bounded with the rest.
      var rel = function (file) { return file ? sa().relativePath(root, file) : ""; };
      var mapShot = function (entry) {
        var copy = {};
        for (var k in entry) {
          if (Object.prototype.hasOwnProperty.call(entry, k)) {
            copy[k] = entry[k];
          }
        }
        copy.screenshot = rel(entry.screenshot);
        return copy;
      };
      var usage = output.usage || {};
      return {
        status: "finished",
        runId: run.runId,
        profile: run.profile,
        model: str(usage.model) || run.model,
        task: run.task,
        report: {
          verdict: str(report.verdict) || "partial",
          summary: cut(report.summary, SUMMARY_MAX),
          // A report cut by the time budget (or a gateway failure): what the verifier collected until then.
          partial: report.partial === true ? true : undefined,
          partialReason: report.partial === true ? str(report.partialReason) : undefined,
          checks: (report.checks || []).map(mapShot),
          network: report.network || [],
          visualDefects: (report.visualDefects || []).map(mapShot),
          // Found by the script on each page, without the model: overflowing texts, generic titles, console errors,
          // failed requests.
          autoDefects: (report.autoDefects || []).slice(0, 40).map(function (d) {
            return { kind: str(d.kind), description: str(d.description), location: str(d.location) };
          }),
          designSuggestions: (report.designSuggestions || []).map(mapShot),
          design: report.design ? api.designOf(report.design, rel) : undefined,
          screenshots: (output.screenshots || []).map(function (s) {
            return { name: str(s.name), path: rel(s.file), url: str(s.url) };
          }),
          finalUrl: str(output.finalUrl)
        },
        reportFile: rel(output.reportFile),
        stopReason: str(output.stopReason),
        modelCalls: Number(usage.requests) || 0,
        actions: Number(output.toolCalls) || 0,
        durationMs: Number(output.durationMs) || 0,
        // the conversation's model gave way to the profile's (refused or failed before it answered)
        modelFallback: output.modelFallback && str(output.modelFallback.from).length ? {
          from: str(output.modelFallback.from), to: str(output.modelFallback.to), reason: str(output.modelFallback.reason).substring(0, 300)
        } : undefined,
        usage: sa().usageOf(usage, run, usage.tool)
      };
    }
  };

  // The design review as the calling agent needs it, under the answer budget (C8O.mcpAnswerPages, 14k indented
  // characters) for 8 pages: the failed points major first, each finding and fix cut at DESIGN_TEXT, at most DESIGN_FIXES
  // of them; per page its summary, the points passed and its screenshots. Every check and measure stays in report.json.
  var DESIGN_FIXES = 14;
  var DESIGN_TEXT = 200;
  var SUMMARY_MAX = 4000;
  function cut(text, max) {
    var t = str(text);
    return t.length > max ? t.substring(0, max - 1) + "…" : t;
  }
  api.designOf = function (design, rel) {
    var pages = (design.pages || []).map(function (p) {
      var checks = p.checks || [];
      return { name: str(p.name), summary: cut(p.summary, 120),
        passed: checks.filter(function (c) { return str(c.status) === "passed"; }).map(function (c) { return str(c.id); }),
        failed: checks.filter(function (c) { return str(c.status) === "failed"; }).length,
        screenshots: { desktop: rel(p.screenshots && p.screenshots.desktop), phone: rel(p.screenshots && p.screenshots.phone) } };
    });
    var toFix = (design.toFix || []).map(function (f, i) {
      return { page: str(f.page), id: str(f.id), severity: str(f.severity), finding: cut(f.finding, DESIGN_TEXT), fix: cut(f.fix, DESIGN_TEXT), order: i };
    });
    toFix.sort(function (a, b) { return ((a.severity === "major" ? 0 : 1) - (b.severity === "major" ? 0 : 1)) || (a.order - b.order); });
    var more = Math.max(0, toFix.length - DESIGN_FIXES);
    toFix = toFix.slice(0, DESIGN_FIXES).map(function (f) { delete f.order; return f; });
    var out = { toFix: toFix, pages: pages, skipped: (design.skipped || []).map(str), errors: (design.errors || []).slice(0, 3).map(function (e) { return cut(e, 160); }),
      consoleErrors: (design.consoleErrors || []).slice(0, 3).map(function (e) { return cut(e, 160); }) };
    if (more) {
      out.moreInReport = more;
    }
    return out;
  };

  api.runners = function () {
    return { "vision-browser": api.runner };
  };

  // browser-verify keeps its flat shape: the report fields at the top, verificationId for the runId.
  api.flatten = function (result) {
    if (result.status === "running") {
      return {
        status: "running",
        verificationId: result.runId,
        elapsedMs: result.elapsedMs,
        activity: result.activity,
        message: "The verification is still running (a call waits at most " + sa().CALL_LIMIT_SEC + " s). Call browser-verify " +
          "again with this verificationId (and nothing else) to wait for its report: that call waits for you, so never poll " +
          "the run folder with shell commands or sleeps, and do not start another verification meanwhile."
      };
    }
    var report = result.report || {};
    return {
      status: "finished",
      verificationId: result.runId,
      verdict: report.verdict,
      // A report cut by the time budget or a gateway failure: what the verifier collected until then, and why it stopped.
      partial: report.partial === true ? true : undefined,
      partialReason: report.partial === true ? report.partialReason : undefined,
      summary: report.summary,
      checks: report.checks,
      visualDefects: report.visualDefects,
      autoDefects: report.autoDefects || [],
      designSuggestions: report.designSuggestions || [],
      design: report.design,
      // A design review gives its screenshots per page.
      screenshots: report.design ? undefined : report.screenshots,
      reportFile: result.reportFile,
      finalUrl: report.finalUrl,
      stopReason: result.stopReason,
      modelCalls: result.modelCalls,
      browserActions: result.actions,
      durationMs: result.durationMs,
      modelFallback: result.modelFallback,
      usage: result.usage
    };
  };

  api.run = function (params, host) {
    params = params || {};
    var call = {};
    for (var k in params) {
      if (Object.prototype.hasOwnProperty.call(params, k)) {
        call[k] = params[k];
      }
    }
    call.runId = params.verificationId;
    // The finishing pass: turned off by the global symbol, or its rounds used up for this project. Only a new review counts.
    var round = null;
    if (api.isDesign(params) && !str(params.verificationId).length) {
      var setting = typeof host.designSetting === "function" ? str(host.designSetting()).toLowerCase() : "";
      if (/^(off|false|no|0|disabled)$/.test(setting)) {
        return { status: "skipped", reason: "The finishing pass is turned off in this Studio or server (global symbol " + DESIGN_SYMBOL + "=" + setting + "): do not run it." };
      }
      // A call that would be refused (no pages, no url) uses no round.
      if (!api.parseList(params.pages, "pages", MAX_DESIGN_PAGES).length || !str(params.url).length) {
        throw new Error("design needs url (the viewerHomeUrl of mobile-builder-open) and pages (their addresses relative to it, for example [\"dashboard\", \"items\"]).");
      }
      // A browser that does not answer uses no round: the check of the runner, before the round is counted.
      var designEndpoint = typeof host.cdpEndpoint === "function" ? str(host.cdpEndpoint(params)) : "";
      if (designEndpoint.length && typeof host.probe === "function" && !host.probe(designEndpoint)) {
        throw new Error(api.unreachable(designEndpoint, host.lastProbeCause));
      }
      if (host.designLedger) {
        round = api.designRound(host.designLedger, api.designProject(params.url, params.project), params.userAsked === true || /^true$/i.test(str(params.userAsked)), host.now());
        if (round.skip) {
          return { status: "skipped", reason: round.skip };
        }
      }
    }
    var result = api.flatten(sa().run(call, host, api.runners(), { profile: "verifier", usageTool: "browser-verify" }));
    if (round && result && result.design) {
      result.design.round = round.round;
      result.design.roundsLeft = round.roundsLeft;
    } else if (round && result && result.status === "running") {
      result.message = result.message + " This is round " + round.round + " of the finishing pass (" + round.roundsLeft + " left).";
    }
    return result;
  };

  // The verifier's part of the Studio host: the conversation's viewer, Node.js, playwright-core and the agent script.
  api.javaHost = function () {
    var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
    var File = java.io.File;
    var host = sa().javaHost();
    var workspace = new File(String(Engine.USER_WORKSPACE_PATH)).getCanonicalFile();
    var windows = String(java.lang.System.getProperty("os.name")).toLowerCase().indexOf("win") >= 0;

    host.ensureDev = function (projectName, params) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(projectName)) throw new Error("Invalid inputs.project.");
      var project = Engine.theApp.databaseObjectsManager.getOriginalProjectByName(projectName, false);
      if (project == null || project.getFlowEngine() == null) throw new Error("No Flow engine for inputs.project " + projectName + ".");
      var options = {project: projectName, origin: "mcp", wait: true,
        action: {id: "frontbuilder.svelte.dev.start"},
        targetObject: {kind: "frontendBuilder", type: "svelte", path: "frontends.svelte"}};
      var port = parseInt(str(params.browserDebugPort), 10);
      if (port >= 1024 && port <= 65535) options.browserDebugPort = port;
      var bridge = new Packages.com.twinsoft.convertigo.engine.flow.FlowEngineBridge();
      return JSON.parse(String(bridge.contextAction(project.getFlowEngine(),
        new Packages.org.codehaus.jettison.json.JSONObject(JSON.stringify(options)))));
    };

    // The managed agent hosts send their conversation's viewer debug port in X-Convertigo-Viewer-Debug-Port; the MCP
    // router passes it as browserDebugPort. An explicit cdpEndpoint (loopback only) is the fallback.
    host.cdpEndpoint = function (params) {
      var agentBrowserPort = api.studioAgentBrowserPort();
      if (agentBrowserPort > 0) {
        return "http://127.0.0.1:" + agentBrowserPort;
      }
      return api.normalizeCdpEndpoint(params.browserDebugPort, params.cdpEndpoint);
    };
    // A port can be held twice, on 127.0.0.1 and on [::1], by a stale browser and by the live viewer: the address
    // whose target list shows a page wins, else the first that answers.
    host.probe = function (endpoint) {
      var Http = java.net.http;
      var client = Http.HttpClient.newBuilder().connectTimeout(java.time.Duration.ofSeconds(3)).build();
      var port = (/:(\d+)$/.exec(endpoint) || [])[1];
      var candidates = [endpoint];
      if (port) {
        ["http://127.0.0.1:", "http://[::1]:"].forEach(function (base) {
          if (candidates.indexOf(base + port) < 0) {
            candidates.push(base + port);
          }
        });
      }
      var answering = "";
      host.lastProbeCause = "";
      for (var i = 0; i < candidates.length; i++) {
        try {
          var request = Http.HttpRequest.newBuilder(java.net.URI.create(candidates[i] + "/json/list"))
            .timeout(java.time.Duration.ofSeconds(5)).GET().build();
          var response = client.send(request, Http.HttpResponse.BodyHandlers.ofString());
          if (Number(response.statusCode()) !== 200) {
            host.lastProbeCause = host.lastProbeCause || "HTTP " + Number(response.statusCode()) + " on /json/list";
            continue;
          }
          answering = answering || candidates[i];
          var targets = JSON.parse(String(response.body()));
          if (targets.some(function (t) { return t && t.type === "page"; })) {
            return candidates[i];
          }
        } catch (noBrowser) {
          // the cause the first address gave (connection refused, no answer): the one the agent's Playwright uses
          if (!host.lastProbeCause) {
            try {
              if (typeof C8O.browserReach === "undefined") {
                include("js/browser_reach.js");
              }
              host.lastProbeCause = C8O.browserReach.causeOf(noBrowser, 5000);
            } catch (_noCause) {
              host.lastProbeCause = "no answer";
            }
          }
        }
      }
      return answering;
    };
    host.nodePath = function () {
      var dirs = [];
      try {
        dirs.push(Packages.com.twinsoft.convertigo.engine.util.ProcessUtils.getDefaultNodeDir());
      } catch (_noDefaultNode) {}
      var nodes = new File(workspace, "nodes");
      var children = nodes.isDirectory() ? nodes.listFiles() : null;
      if (children !== null) {
        var sorted = [];
        for (var i = 0; i < children.length; i++) {
          sorted.push(children[i]);
        }
        sorted.sort(function (a, b) { return String(b.getName()).localeCompare(String(a.getName())); });
        dirs = dirs.concat(sorted);
      }
      for (var d = 0; d < dirs.length; d++) {
        if (!dirs[d]) {
          continue;
        }
        var candidates = windows
          ? [new File(dirs[d], "node.exe")]
          : [new File(new File(dirs[d], "bin"), "node"), new File(dirs[d], "node")];
        for (var c = 0; c < candidates.length; c++) {
          if (candidates[c].isFile()) {
            return String(candidates[c].getPath());
          }
        }
      }
      throw new Error("No Node.js in this Studio (" + nodes.getPath() + "): open the NGX builder once so the Studio installs it.");
    };
    // playwright-core comes with the Playwright MCP the Agent Bridge installs for each agent runtime.
    host.playwrightModule = function () {
      var runtimes = ["vibe", "codex", "claude"];
      for (var i = 0; i < runtimes.length; i++) {
        var dir = new File(new File(new File(C8O.tigoAgentsDirectory(workspace, File), runtimes[i]), "npm"), "node_modules/playwright-core");
        if (new File(dir, "package.json").isFile()) {
          return String(dir.getPath());
        }
      }
      throw new Error("Playwright is not installed in this Studio's agent runtimes (" + workspace.getPath() +
        "/agents/*/npm): start a Tigo conversation once so the Agent Bridge installs the Playwright MCP.");
    };
    host.designSetting = function () {
      try {
        var value = Engine.theApp.databaseObjectsManager.symbolsGetValue(DESIGN_SYMBOL);
        return value == null ? "" : String(value);
      } catch (_noSymbol) {
        return "";
      }
    };
    var ledgerFile = function () {
      return new File(new File(C8O.tigoAgentsDirectory(workspace, File), "convertigo"), "design-rounds.json");
    };
    host.designLedger = {
      read: function () {
        try {
          var file = ledgerFile();
          return file.isFile() ? JSON.parse(String(new java.lang.String(java.nio.file.Files.readAllBytes(file.toPath()), "UTF-8"))) : {};
        } catch (_unreadable) {
          return {};
        }
      },
      write: function (data) {
        try {
          var file = ledgerFile();
          file.getParentFile().mkdirs();
          java.nio.file.Files.write(file.toPath(), new java.lang.String(JSON.stringify(data)).getBytes("UTF-8"));
        } catch (_unwritable) {}
      }
    };
    host.scriptPath = function () {
      var project = Engine.theApp.databaseObjectsManager.getOriginalProjectByName("lib_ConvertigoMCP");
      return String(new File(new File(new File(String(project.getDirPath())), "node"), "browser_verify_agent.cjs").getPath());
    };
    return host;
  };

  // signInAs: the browser signs in as that account before the walk (js/viewer_session.js), so the verifier never meets
  // the sign-in page and nobody hands it a password. Only a new verification (not the collection of a running one).
  api.signInFirst = function (contextObject, params) {
    var account = str(params.signInAs);
    if (!account.length || account === "null" || str(params.verificationId).length) {
      return "";
    }
    var url = str(params.url);
    var project = (/\/projects\/([A-Za-z_][A-Za-z0-9_]*)\/DisplayObjects\//.exec(url) || [])[1] || "";
    if (!C8O.viewerSession || typeof C8O.viewerSession.signIn !== "function") {
      include("js/viewer_session.js");
    }
    if (!project.length && url.length && typeof C8O.viewerSession.devProject === "function") {
      // The Eclipse Studio's viewer, http://localhost:<port>/...: its dev server names the project in /env.json.
      project = C8O.viewerSession.devProject(url);
    }
    if (!project.length) {
      throw new Error("signInAs needs url: the viewerHomeUrl of mobile-builder-open, which names the project.");
    }
    var signIn = C8O.viewerSession.signIn(contextObject, {
      project: project, user: account, url: url, browserDebugPort: params.browserDebugPort, cdpEndpoint: params.cdpEndpoint
    });
    if (!signIn.signedIn) {
      throw new Error("signInAs " + account + " failed (" + signIn.status + "): " + signIn.message);
    }
    var note = "The browser is already signed in as " + account + ": never type a password; if a sign-in form shows, open the page by its address or the menu.";
    var hints = params.hints;
    var hintsText = hints == null ? "" : (typeof hints === "string" || hints instanceof java.lang.String ? String(hints) : JSON.stringify(hints));
    params.hints = hintsText.length && hintsText !== "null" ? note + "\n" + hintsText : note;
    return signIn.sessionUser || account;
  };

  // Private alone is not an HTTP authentication boundary in Eclipse Studio, and this tool spends gateway credits:
  // the full MCP bearer is checked again here, as image-describe does.
  // The models of a run that must get no reasoning_effort at that level (js/gateway_models.js reasoningFor): none without
  // a gateway context (the rules of before).
  api.noReasoningModels = function (profile, level) {
    var gm = C8O.gatewayModels;
    var ctx = profile && profile.gateway;
    if (!gm || !ctx) { return []; }
    return [str(profile.model), str(profile.fallbackModel)].filter(function (model, index, all) {
      return model.length && all.indexOf(model) === index && !gm.reasoningFor(model, level, ctx, ctx.ours || gm.knownModel(model)).length;
    });
  };

  // js/browser_reach.js, loaded on demand: the viewer address of the conversation and the count of refusals.
  api.reach = function () {
    if ((typeof C8O.browserReach === "undefined" || typeof C8O.browserReach.lastViewer !== "function") && typeof include === "function") {
      try {
        include("js/browser_reach.js");
      } catch (_noReach) {}
    }
    return typeof C8O.browserReach !== "undefined" && typeof C8O.browserReach.lastViewer === "function" ? C8O.browserReach : null;
  };

  // The refusals that say the Studio browser cannot be driven here: its address, no browser, a browser that does not answer.
  api.isBrowserRefusal = function (message) {
    return /url must be the viewerHomeUrl|No Studio browser for this conversation|browserControlReady false|The Studio browser does not (answer|show the application)/.test(str(message));
  };

  api.execute = function (contextObject, params) {
    var auth = C8O.mcpAuth.authenticateRequest(contextObject);
    if (!auth.authenticated || auth.kind === "nocode" || auth.scope !== "mcp:full") {
      throw new Error("A full Convertigo MCP bearer token is required");
    }
    // a server with per-user Tigo keys starts no sub-agent, before any host is built (user_key_server_policy.js)
    if (C8O.userKeyServerPolicy) {
      C8O.userKeyServerPolicy.assertAllows("tools_browser_verify", contextObject);
    }
    params = params || {};
    var reach = api.reach();
    // Without url, the address mobile-builder-open gave in this conversation (js/browser_reach.js), where a url is needed:
    // the finishing pass and signInAs (a new verification only). A walk without url stays on the page the viewer shows.
    var needsUrl = api.isDesign(params) || str(params.signInAs).length > 0 && str(params.signInAs) !== "null";
    if (reach && needsUrl && !str(params.url).length && !str(params.verificationId).length) {
      var viewer = reach.lastViewer(contextObject, params.project);
      if (viewer) {
        params.url = viewer.url;
        if (!str(params.project).length) {
          params.project = viewer.project;
        }
      }
    }
    var signedIn = "";
    var result = null;
    try {
      signedIn = api.signInFirst(contextObject, params);
      // the vision model the Agent Bridge published for the conversation, if any (js/conversation_model.js)
      if (C8O.conversationModel) {
        params.conversationModel = C8O.conversationModel.ofContext(contextObject, params.conversationId);
      }
      result = api.run(params, api.javaHost());
    } catch (error) {
      // A refusal of the browser or of its address counts toward "browser verification is unavailable here" (once).
      var message = str(error && error.message ? error.message : error);
      if (reach && !(error && error.browserRefusalCounted === true) && api.isBrowserRefusal(message)) {
        throw new Error(reach.refused(contextObject, message));
      }
      throw error;
    }
    if (signedIn && result && typeof result === "object") {
      result.signedInAs = signedIn;
    }
    return result;
  };
})(C8O.browserVerify);

#!/usr/bin/env node
/*
 * browser-verify sub-agent: a vision model of the Convertigo LLM gateway (default mistral/mistral-large-4) drives the
 * Studio browser through Playwright over CDP, walks the paths it is given, looks at its own screenshots and returns a
 * short report. It runs as a child process of the MCP tool browser-verify (js/tools_browser_verify.js), with a small
 * fresh context of its own, so the main agent spends one tool call instead of one model step per click.
 *
 * It only observes: no project, file or Convertigo tool, only the page. Screenshots go to config.outDir.
 *
 * Input: one JSON object on stdin (see normalizeConfig). The gateway key comes from CONVERTIGO_LLM_API_KEY and is
 * never written anywhere. gatewayUrl is the gateway the MCP resolved (agentbridge.gateway.url, js/gateway_models.js), and
 * noReasoningModels the models that get no reasoning_effort there. Any 400 or 422 answer to a request that carried
 * reasoning_effort is asked again once without it (a server other than LiteLLM refuses it without naming it). Output: one JSON line on stdout {report, usage, ...}; diagnostics go to stderr.
 */
"use strict";

var fs = require("fs");
var path = require("path");

var DEFAULTS = {
  gatewayUrl: "https://llm.convertigo.com/v1",
  model: "mistral/mistral-large-4",
  reasoning: "none",
  maxSteps: 40,
  timeBudgetMs: 240000,
  actionTimeoutMs: 6000,
  maxTokens: 3000,
  keepImages: 2,
  keepSnapshots: 3,
  keepResults: 6
};

var SNAPSHOT_LIMIT = 7000;
var AUTO_SNAPSHOT_LIMIT = 3500;
var FINISH_RESERVE_MS = 30000;
// One model request may take REQUEST_TIMEOUT_MS. The run is stopped WATCHDOG_GRACE_MS after its time budget (main), so
// the gateway client gives up GATEWAY_GRACE_MS after the budget: each request (and each wait on a 429) gets only what is
// left until then, a request is not sent with less than MIN_REQUEST_MS left, and the loop still has time to return the
// partial report before the watchdog.
var REQUEST_TIMEOUT_MS = 120000;
// A model taken from the conversation (config.fallbackModel set) gets FALLBACK_REQUEST_TIMEOUT_MS and FALLBACK_ATTEMPTS
// per request until it has answered: a provider that hangs or fails leaves time for the fallback model.
var FALLBACK_REQUEST_TIMEOUT_MS = 45000;
var FALLBACK_ATTEMPTS = 2;
var GATEWAY_GRACE_MS = 40000;
var WATCHDOG_GRACE_MS = 60000;
var MIN_REQUEST_MS = 5000;
// A partial report lists the last DIGEST_STEPS steps of the walk in its summary; the whole trace stays in report.json.
var DIGEST_STEPS = 10;
// The text of an observation kept for the citation check, and the longest excerpt a recovered citation may be.
var OBSERVED_LIMIT = 20000;
var CITATION_MAX = 300;

function str(value) {
  return value == null ? "" : String(value).trim();
}

function clampInt(value, fallback, min, max) {
  var parsed = parseInt(str(value), 10);
  if (isNaN(parsed)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, parsed));
}

function asList(value) {
  if (value == null || value === "") {
    return [];
  }
  if (Array.isArray(value)) {
    return value;
  }
  if (typeof value === "string") {
    var text = value.trim();
    if (text.charAt(0) === "[") {
      try {
        var parsed = JSON.parse(text);
        if (Array.isArray(parsed)) {
          return parsed;
        }
      } catch (_notJson) {}
    }
    return text.split(/\r?\n/).map(function (line) { return line.replace(/^\s*(?:[-*]|\d+[.)])\s*/, "").trim(); })
      .filter(function (line) { return line.length > 0; });
  }
  return [value];
}

function normalizeConfig(raw) {
  raw = raw || {};
  var paths = asList(raw.paths).map(function (item, index) {
    if (item && typeof item === "object") {
      return { name: str(item.name) || "Path " + (index + 1), steps: str(item.steps || item.description || item.path) };
    }
    return { name: "Path " + (index + 1), steps: str(item) };
  }).filter(function (item) { return item.steps.length > 0; });
  var design = str(raw.mode) === "design";
  if (!paths.length && !design) {
    throw new Error("paths is required: at least one path to check, in plain language.");
  }
  if (!str(raw.cdpEndpoint).length && !(raw.launch && typeof raw.launch === "object")) {
    throw new Error("No browser: cdpEndpoint is required.");
  }
  if (!str(raw.outDir).length) {
    throw new Error("outDir is required.");
  }
  var reasoning = str(raw.reasoning).toLowerCase() || DEFAULTS.reasoning;
  if (reasoning !== "none" && reasoning !== "high") {
    throw new Error("reasoning must be none or high.");
  }
  return {
    gatewayUrl: str(raw.gatewayUrl) || DEFAULTS.gatewayUrl,
    model: str(raw.model) || DEFAULTS.model,
    // the model to go on with when the conversation's model (model) is refused or fails before it answers, else ""
    fallbackModel: str(raw.fallbackModel) !== (str(raw.model) || DEFAULTS.model) ? str(raw.fallbackModel) : "",
    // the models that must get no reasoning_effort (a reasoning: false setting, a model no table knows on another gateway)
    noReasoningModels: asList(raw.noReasoningModels).map(str).filter(function (name) { return name.length > 0; }),
    reasoning: reasoning,
    cdpEndpoint: str(raw.cdpEndpoint),
    launch: raw.launch && typeof raw.launch === "object" ? raw.launch : null,
    url: str(raw.url),
    mode: design ? "design" : "walk",
    pages: design ? (Array.isArray(raw.pages) ? raw.pages : asList(raw.pages)) : [],
    maxPages: clampInt(raw.maxPages, 6, 1, 8),
    paths: paths,
    checks: asList(raw.checks).map(str).filter(function (c) { return c.length > 0; }),
    context: str(raw.context),
    language: str(raw.language),
    outDir: path.resolve(str(raw.outDir)),
    outPrefix: str(raw.outPrefix),
    callId: str(raw.callId) || "verify-" + Date.now().toString(36),
    maxSteps: clampInt(raw.maxSteps, DEFAULTS.maxSteps, 4, 80),
    timeBudgetMs: clampInt(raw.timeBudgetMs, DEFAULTS.timeBudgetMs, 30000, 900000),
    actionTimeoutMs: clampInt(raw.actionTimeoutMs, DEFAULTS.actionTimeoutMs, 1000, 30000),
    maxTokens: clampInt(raw.maxTokens, DEFAULTS.maxTokens, 300, 8000),
    maxCostUsd: isFinite(Number(raw.maxCostUsd)) && Number(raw.maxCostUsd) > 0 ? Number(raw.maxCostUsd) : 0,
    usageTool: str(raw.usageTool) || "browser-verify",
    profile: str(raw.profile) || "verifier",
    viewport: raw.viewport && raw.viewport.width && raw.viewport.height
      ? { width: clampInt(raw.viewport.width, 1280, 320, 3840), height: clampInt(raw.viewport.height, 800, 320, 2160) }
      : null,
    playwrightModule: str(raw.playwrightModule) || "playwright-core"
  };
}

// Loads of the same page in a row (same address and content) before the walk stops: the verifier gets a note before that.
var RELOAD_LOOP_LIMIT = 4;

var SYSTEM_PROMPT = [
  "You are a browser verification agent. Another agent built a web application and asks you to prove that given paths work and look right. You drive the browser with the tools, you look at your screenshots, and you finish with a short factual report. You report; you never fix.",
  "",
  "Rules:",
  "- You only observe and use the application like a user (log in, click, fill forms, as the paths say). You never change its code, configuration or files, and you never read its source: no fetch of scripts, bundles or routes, no study of how it is built.",
  "- When a step's precondition already holds (for example the app is already signed in and shows its home page), say so in the evidence and go on. When a step stays blocked after two attempts, mark its checks not_checked with what you saw and go to the next path: every path must get its turn. Each tool result ends with the time and turns used so far.",
  "- Requested business actions (send, refuse, cancel, download) must actually run, including their confirmation and resulting state. Seeing a button is not a proof. For downloads use download and cite its filename and byte count. An expired wait is not a successful check; mark it not_checked unless a later successful observation proves that same condition.",
  "- After the first page, move like a user: through the application's menu, tabs, buttons and links. Loading an address restarts the whole application: it can come back to its first page, redirect elsewhere or lose a sign-in it keeps in memory. Use navigate again only when nothing in the application leads to the page; when navigate lands on another page than asked, go there through the application.",
  "- Stay inside the application URL and its gateway path. Never search the Convertigo dashboard, administration console or alternative deployments. A gateway 404 means visualiseur arrêté: stop immediately.",
  "- Walk each path once, exactly as written. Never repeat an action that changes data (save, declare, delete, submit...) to get a better result: the first outcome is the result. Retry only an action that did not happen (the tool returned an error), once, another way.",
  "- A figure or text in a check, and in the summary, is the one read on the page that check is about: name that page, and never carry a value read on another page (an admin dashboard's counts are not the home page's).",
  "- Read the result right after the action that should produce it, and quote it exactly. A check passes only on evidence you saw: the exact text or value read, or what a screenshot shows. Anything different from what the path or check expects is a failure, even if it looks minor.",
  "- With the tool calls of each turn, write one short sentence, in the language of the paths, saying what you check now and why (for example: The deal must show the new stage; I open its detail). The user follows it live. Nothing more: no plan, no summary.",
  "- Be fast: a few tool calls per path; several independent tool calls may go in one turn. The page snapshot (accessibility tree) comes back after each click, navigation, key press and scroll. Use evaluate only for a value no other tool gives.",
  "- To see what lies below the screen, use scroll, then screenshot. Ionic apps scroll inside ion-content, not the body: a body with overflow hidden and a document as high as the screen are normal, never a defect; a full-page screenshot does not show such content.",
  "- Targets: copy role \"name\" from the snapshot. For a button in one row use row \"exact distinguishing row text\" button \"Save\", or within: row \"text\" with target: button \"Save\". Never substitute a page-wide first button for a failed row target.",
  "- Every passed check must cite evidenceRefs (A... journal tool IDs, or N... network IDs), observedText copied exactly from those results (or a registered screenshot), and actionRefs for its claimed business actions. Unsupported claims are downgraded to not_checked.",
  "- A check that expects a refusal or an error message (a wrong password, a forbidden action, a rejected value) passes on that refusal: cite the action that got it in actionRefs and set expectedErrorCode to the code shown under Network in its observation (\"N7 ...: Flow error 1: ...\" gives expectedErrorCode \"1\"), for every check that relies on that action (the page staying on the sign-in too). Without it, an action that received an error proves nothing.",
  "- On each page or state a check depends on: take a screenshot and LOOK at it, run layout_check, and read every visible text. Report as visual defects: texts glued together without a space, overlapping elements, cut or overflowing text, unreadable or low-contrast text, misaligned or broken layout, empty areas where data is expected, error messages or raw technical values shown to the user, and, for French text, every word missing its accent (for example Declarer for Déclarer, selection for sélection, Comptabilite for Comptabilité, a jour for à jour). layout_check lists geometric suspects: a hidden-text entry means a text is covered by another element (a card over a title, a block over a button), report it when the screenshot shows that text missing or partly covered; keep the other suspects a screenshot confirms.",
  "- Also review the look of the pages you saw, as a designer would, and give it as designSuggestions: visual hierarchy (one clear page title, sections and key figures that stand out), alignment (columns, edges, labels and values, buttons), density (cramped or empty areas, row height), contrast (texts, badges and buttons, in the theme shown), consistency (the same colors, radius, spacing and button styles from page to page) and color (a framework default color left as is, colors that mean nothing, status colors that do not match the status). At most 6, the most useful first, each one concrete: what to change and where. A suggestion is advice, never a failure: it does not change a check, the verdict or the visual defects, and it never makes you walk a page again.",
  "- Finish with the finish tool, in the language of the paths: one entry per acceptance check (or per path when there is none), every visual defect seen, and the design suggestions. Keep it short.",
].join("\n");

function buildTask(config) {
  var lines = [];
  if (config.url.length) {
    lines.push("Application: " + config.url);
  } else {
    lines.push("Application: the page currently open in the browser.");
  }
  if (config.context.length) {
    lines.push("Context from the requesting agent: " + config.context);
  }
  lines.push("");
  lines.push("Paths to walk and check, in order:");
  config.paths.forEach(function (item, index) {
    lines.push((index + 1) + ". " + item.name + ": " + item.steps);
  });
  if (config.checks.length) {
    lines.push("");
    lines.push("Acceptance checks (report each one):");
    config.checks.forEach(function (check, index) {
      lines.push("- C" + (index + 1) + ": " + check);
    });
  }
  lines.push("");
  lines.push("Budget: at most " + config.maxSteps + " model turns and " + Math.round(config.timeBudgetMs / 1000) +
    " s in all. Start now" + (config.url.length ? " by navigating to the application." : " with a snapshot."));
  return lines.join("\n");
}

var TOOLS = [
  tool("navigate", "Open a URL in the current tab. Returns the page snapshot.", {
    url: { type: "string", description: "Absolute URL, or a path relative to the current page." }
  }, ["url"]),
  tool("download", "Click the requested download and prove that the browser received a nonempty file. Returns the suggested filename and byte count.", targetProps({}), ["target"]),
  tool("snapshot", "Accessibility tree of the current page (roles, names, values), with its URL and title.", {}, []),
  tool("click", "Click an element. Returns the page snapshot after the click.", targetProps({}), ["target"]),
  tool("fill", "Type a value into an input or textarea (replaces its content).", targetProps({
    value: { type: "string" }
  }), ["target", "value"]),
  tool("select", "Choose an option of a select element, by label or value.", targetProps({
    value: { type: "string" }
  }), ["target", "value"]),
  tool("check", "Tick or untick a checkbox, radio or toggle.", targetProps({
    checked: { type: "boolean", description: "true to tick (default), false to untick." }
  }), ["target"]),
  tool("press", "Press a key on the focused element or on a target, for example Enter or Escape. Returns the page snapshot.", targetProps({
    key: { type: "string" }
  }), ["key"]),
  tool("wait_for", "Wait until a text appears (or disappears with gone true), or for a delay. At most 10 s.", {
    text: { type: "string" },
    gone: { type: "boolean" },
    ms: { type: "integer", description: "Plain delay in milliseconds when no text is given." }
  }, []),
  tool("scroll", "Scroll the page the way a user does: the app's own scroll container (Ionic scrolls inside ion-content, not the body), or bring a target into view. Returns the snapshot.", targetProps({
    to: { type: "string", enum: ["down", "up", "top", "bottom"], description: "Without target: one screen down or up, or to the top or bottom." }
  }), []),
  tool("read_text", "Visible text of the elements matching a target (all matches, up to 20), or of the whole page without target.", {
    target: { type: "string" }
  }, []),
  tool("screenshot", "Take a screenshot of the viewport (or the full page, or one element) and look at it. Saved as evidence.", {
    name: { type: "string", description: "Short file name, for example login or list-after-declare." },
    fullPage: { type: "boolean" },
    target: { type: "string", description: "Optional element to capture alone." }
  }, ["name"]),
  tool("layout_check", "Geometric scan of the visible page: overlapping texts or controls, text cut by its box, texts glued to their neighbour without a space, elements outside the viewport. Suspects only: confirm on a screenshot.", {}, []),
  tool("evaluate", "Run a short read-only JavaScript expression on the current page and return its JSON value: a computed style, a count, an attribute or a value. Never change the page, never fetch anything, never read scripts or source code.", {
    expression: { type: "string" }
  }, ["expression"]),
  tool("finish", "Final report. Call it once, at the end.", {
    verdict: { type: "string", enum: ["passed", "failed", "partial"], description: "passed when every check passed and no blocking defect was seen." },
    summary: { type: "string", description: "Two or three sentences." },
    checks: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string", description: "C1, C2... for the acceptance checks, P1, P2... for a path without explicit check." },
          path: { type: "string" },
          check: { type: "string" },
          status: { type: "string", enum: ["passed", "failed", "not_checked"] },
          evidence: { type: "string", description: "What was seen: exact text, value, or screenshot finding." },
          screenshot: { type: "string", description: "Screenshot name that shows it, if any." },
          evidenceRefs: {type: "array", items: {type: "string"}, description: "Observed tool A... or network N... IDs supporting this check."},
          actionRefs: {type: "array", items: {type: "string"}, description: "Journal IDs of the actions claimed by this check; [] for a display-only check."},
          observedText: {type: "string", description: "Exact excerpt from the cited observation, not a paraphrase."},
          expectedErrorCode: {type: "string", description: "For a check that expects a refusal or an error message: the code of the Flow error its action received, as the Network line of the observation shows it (for example 1). Empty otherwise."}
        },
        required: ["check", "status", "evidence", "evidenceRefs", "actionRefs"]
      }
    },
    visualDefects: {
      type: "array",
      items: {
        type: "object",
        properties: {
          severity: { type: "string", enum: ["blocking", "major", "minor"] },
          description: { type: "string" },
          location: { type: "string", description: "Page and area." },
          screenshot: { type: "string" }
        },
        required: ["description"]
      }
    },
    designSuggestions: {
      type: "array",
      description: "Aesthetic review, advice only: never a failure, never part of the verdict.",
      items: {
        type: "object",
        properties: {
          aspect: { type: "string", enum: ["hierarchy", "alignment", "density", "contrast", "consistency", "color", "typography", "other"] },
          suggestion: { type: "string", description: "What to change, concretely." },
          location: { type: "string", description: "Page and area." },
          screenshot: { type: "string" }
        },
        required: ["suggestion"]
      }
    }
  }, ["verdict", "summary", "checks"])
];

function tool(name, description, properties, required) {
  return {
    type: "function",
    "function": {
      name: name,
      description: description,
      parameters: { type: "object", properties: properties, required: required }
    }
  };
}

function targetProps(extra) {
  var props = {
    target: { type: "string", description: "role=button[name=\"...\"], text=..., label=..., placeholder=..., or a CSS selector." },
    nth: { type: "integer", description: "0-based index when several elements match." },
    within: {type: "string", description: "Containing row or listitem, e.g. row \"Book title\"; it must be unique."}
  };
  for (var key in extra) {
    props[key] = extra[key];
  }
  return props;
}

// ---------------------------------------------------------------------------------------------------------------
// Gateway

// The time a model request may take when leftMs remain before the gateway deadline: 0 when too little is left.
function requestTimeoutMs(leftMs, capMs) {
  var cap = capMs || REQUEST_TIMEOUT_MS;
  if (!isFinite(leftMs)) {
    return cap;
  }
  return leftMs < MIN_REQUEST_MS ? 0 : Math.min(cap, Math.floor(leftMs));
}

function budgetError(detail) {
  var error = new Error("The time budget of the verification is used up: " + detail);
  error.code = "TIME_BUDGET";
  return error;
}

// The reasoning levels a model of the gateway refuses (HTTP 400 "reasoning_effort none is not supported for this model",
// Mistral Large 4, measured 08/12): left out at once, the model reasons at its default as after the refusal, instead of
// one request lost per run. DeepSeek V4.1 Flash takes "none" and keeps it. Mistral 5 Flash and Nano take only low,
// high and max (measured 18/12). Same list in js/tools_image_describe.js.
var REFUSED_REASONING = [
  { model: /(?:^|\/)mistral-large-4(?![0-9])/i, levels: ["none"] },
  { model: /(?:^|\/)mistral-5(?:-0)?-(?:flash|nano)(?:-\d{4})?$/i, levels: ["none", "minimal", "medium", "xhigh"] }
];

function refusesReasoning(model, level) {
  var m = str(model), l = str(level).toLowerCase();
  return l.length > 0 && REFUSED_REASONING.some(function (entry) { return entry.model.test(m) && entry.levels.indexOf(l) >= 0; });
}

// The walk's fetch to the gateway, without a reasoning level the model of each request is known to refuse: read on the
// body sent, so a walk that goes on with another model than config.model (a fallback) follows the rule too.
function acceptedReasoning(fetchImpl) {
  return function (url, init) {
    try {
      var body = JSON.parse(init && init.body);
      if (body && body.reasoning_effort && refusesReasoning(body.model, body.reasoning_effort)) {
        delete body.reasoning_effort;
        init = Object.assign({}, init, { body: JSON.stringify(body) });
      }
    } catch (_notJson) {}
    return fetchImpl(url, init);
  };
}

// config.deadlineAt (ms, optional): no request, retry or wait past it; the run sets it from its time budget.
function createGateway(config, key, fetchImpl) {
  var now = typeof config.now === "function" ? config.now : Date.now;
  function leftMs() {
    return config.deadlineAt ? config.deadlineAt - now() : Infinity;
  }
  var usage = {
    tool: config.usageTool,
    callId: config.callId,
    runId: config.callId,
    profile: config.profile,
    model: config.model,
    requests: 0,
    inputTokens: 0,
    cachedTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    totalTokens: 0,
    cost: 0,
    pricedRequests: 0,
    currency: "USD",
    durationMs: 0
  };
  var reasoning = config.reasoning;
  var noReasoning = Array.isArray(config.noReasoningModels) ? config.noReasoningModels : [];
  function effortFor(model, effort) {
    return effort && noReasoning.indexOf(str(model)) < 0 ? effort : "";
  }
  // The conversation's model (config.model when config.fallbackModel is set) gives way to the fallback model when the
  // gateway refuses it (a tier, a key or a team without it: 401, 403, 404...) or fails on it (5xx, 429, no answer). In a
  // walk only before its first answer: after that the history holds its tool calls, and a failure ends the walk with a
  // partial report as before. Each call of a design review starts afresh, so any of them may fall back.
  var fallback = { model: str(config.fallbackModel), from: "", reason: "", answered: false };
  var fallbackAnyTime = config.mode === "design";

  function fallbackPending(request) {
    return fallback.model.length > 0 && request.model !== fallback.model && (fallbackAnyTime || !fallback.answered);
  }

  function add(body, headers, started) {
    var u = (body && body.usage) || {};
    var input = Number(u.prompt_tokens) || 0;
    var output = Number(u.completion_tokens) || 0;
    usage.requests++;
    usage.inputTokens += input;
    usage.outputTokens += output;
    usage.cachedTokens += Number((u.prompt_tokens_details || {}).cached_tokens) || 0;
    usage.reasoningTokens += Number((u.completion_tokens_details || {}).reasoning_tokens) || 0;
    usage.totalTokens += Number(u.total_tokens) || input + output;
    usage.durationMs += Date.now() - started;
    var costText = headers && headers.get ? headers.get("x-litellm-response-cost") : null;
    var cost = costText == null || costText === "" ? Number(u.cost) : Number(costText);
    if (costText != null && costText !== "" && isFinite(cost)) {
      usage.cost += cost;
      usage.pricedRequests++;
    } else if (u.cost != null && isFinite(cost)) {
      usage.cost += cost;
      usage.pricedRequests++;
    }
    if (body && body.model) {
      usage.model = String(body.model);
    }
  }

  async function post(request) {
    var lastError = null;
    // The gateway limits requests per minute and per key, a key the main agent shares: on HTTP 429 wait as long as it
    // asks (Retry-After), else longer each time, up to 75 s of waiting in all, instead of failing the verification.
    var waitedMs = 0;
    // reasoning_effort left out after a 400 or 422 that did not name it: it was the cause when the request then passes
    var droppedUnnamed = false;
    var pending = fallbackPending(request);
    for (var attempt = 0; attempt < (pending ? FALLBACK_ATTEMPTS : 6); attempt++) {
      var timeoutMs = requestTimeoutMs(leftMs(), pending ? FALLBACK_REQUEST_TIMEOUT_MS : REQUEST_TIMEOUT_MS);
      if (!timeoutMs) {
        throw budgetError(lastError ? "no time is left to ask the model again after: " + lastError.message : "no time is left for another model request.");
      }
      var started = Date.now();
      var response;
      var text;
      try {
        response = await fetchImpl(config.gatewayUrl.replace(/\/+$/, "") + "/chat/completions", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Authorization": "Bearer " + key },
          body: JSON.stringify(request),
          signal: AbortSignal.timeout(timeoutMs)
        });
        text = await response.text();
      } catch (e) {
        var timedOut = e && (e.name === "TimeoutError" || e.name === "AbortError");
        lastError = timedOut
          ? new Error("The model did not answer within " + Math.round(timeoutMs / 1000) + " s.")
          : new Error("The LLM gateway could not be reached: " + redact(e && e.message ? e.message : e, key));
        var pause = 1500 * (attempt + 1);
        if (pause > leftMs() - MIN_REQUEST_MS) {
          throw budgetError(lastError.message);
        }
        await sleep(pause);
        continue;
      }
      // A refusal that names tool_choice is handled below first; any other 400 or 422 to a request with reasoning_effort
      // is asked again once without it.
      var namesToolChoice = response.status === 400 && request.tool_choice && typeof request.tool_choice === "object" && /tool_choice/i.test(text);
      if ((response.status === 400 || response.status === 422) && request.reasoning_effort && !namesToolChoice && !/budget/i.test(text)) {
        delete request.reasoning_effort;
        if (/reasoning_effort/i.test(text)) {
          reasoning = "";
        } else {
          droppedUnnamed = true;
        }
        continue;
      }
      // A model that does not take a named tool in tool_choice still has to call one.
      if (response.status === 400 && request.tool_choice && typeof request.tool_choice === "object") {
        request.tool_choice = "required";
        continue;
      }
      if (response.status === 429 || response.status >= 500) {
        lastError = new Error("The LLM gateway answered HTTP " + response.status + ": " + redact(text.substring(0, 300), key));
        var retryAfter = Number(response.headers && response.headers.get ? response.headers.get("retry-after") : NaN);
        var wait = response.status === 429
          ? (isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : Math.min(30000, 5000 * Math.pow(2, attempt)))
          : 2000 * (attempt + 1);
        wait = Math.min(wait, 30000, Math.max(0, 75000 - waitedMs));
        if (wait <= 0) {
          break;
        }
        if (wait > leftMs() - MIN_REQUEST_MS) {
          throw budgetError("the LLM gateway answered HTTP " + response.status + " and no time is left to wait " +
            Math.round(wait / 1000) + " s and ask again.");
        }
        waitedMs += wait;
        if (typeof config.onWait === "function") {
          config.onWait(response.status, wait);
        }
        await sleep(wait);
        continue;
      }
      if (response.status < 200 || response.status >= 300) {
        throw new Error("The LLM gateway refused the request (HTTP " + response.status + "): " + redact(text.substring(0, 600), key));
      }
      var body;
      try {
        body = JSON.parse(text);
      } catch (_badBody) {
        throw new Error("The LLM gateway answered with an unreadable body (HTTP " + response.status + ").");
      }
      add(body, response.headers, started);
      if (droppedUnnamed) {
        reasoning = "";
      }
      if (request.model !== fallback.model) {
        fallback.answered = true;
      }
      return body;
    }
    throw lastError || new Error("The LLM gateway failed.");
  }

  // post, and the fallback model once when the conversation's model is refused or fails: effort is the reasoning the
  // call asked, sent again to the fallback model (a refusal of it by the first model had dropped it).
  async function send(request, effort) {
    try {
      return await post(request);
    } catch (e) {
      if (!fallbackPending(request) || (e && e.code === "TIME_BUDGET")) {
        throw e;
      }
      if (!fallback.from.length) {
        fallback.from = request.model;
        fallback.reason = redact(str(e && e.message ? e.message : e), key).substring(0, 300);
        if (typeof config.onFallback === "function") {
          config.onFallback({ from: fallback.from, to: fallback.model, reason: fallback.reason });
        }
      }
      config.model = fallback.model;
      usage.model = fallback.model;
      reasoning = config.reasoning;
      request.model = fallback.model;
      effort = effortFor(fallback.model, effort);
      if (effort) {
        request.reasoning_effort = effort;
      } else {
        delete request.reasoning_effort;
      }
      return post(request);
    }
  }

  return {
    usage: usage,
    complete: function (messages, options) {
      var request = {
        model: config.model,
        max_tokens: (options && options.maxTokens) || config.maxTokens,
        messages: messages,
        tools: (options && options.tools) || TOOLS,
        tool_choice: (options && options.toolChoice) || "auto"
      };
      // A call may ask its own reasoning level (the design review asks low); a level the model refuses is dropped as usual.
      var effort = effortFor(request.model, options && options.reasoning ? options.reasoning : reasoning);
      if (effort) {
        request.reasoning_effort = effort;
      }
      return send(request, options && options.reasoning ? options.reasoning : config.reasoning);
    },
    spentCost: function () {
      return usage.cost;
    },
    // {from, to, reason} once the conversation's model gave way to the fallback model, else null
    modelFallback: function () {
      return fallback.from.length ? { from: fallback.from, to: fallback.model, reason: fallback.reason } : null;
    },
    finalUsage: function () {
      var result = {};
      for (var k in usage) {
        result[k] = usage[k];
      }
      result.cost = usage.requests > 0 && usage.pricedRequests === usage.requests ? round(usage.cost) : null;
      result.currency = result.cost === null ? "" : "USD";
      delete result.pricedRequests;
      return result;
    }
  };
}

function round(value) {
  return Math.round(value * 1e8) / 1e8;
}

function redact(text, key) {
  var value = String(text == null ? "" : text);
  if (key && key.length >= 4) {
    value = value.split(key).join("[redacted]");
  }
  return value.replace(/\bsk-[A-Za-z0-9_\-.]{4,}/g, "sk-[redacted]");
}

function sleep(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

// ---------------------------------------------------------------------------------------------------------------
// Browser

async function openBrowser(config, playwright) {
  var browser;
  var emulation = null;
  if (config.cdpEndpoint.length) {
    browser = await playwright.chromium.connectOverCDP(config.cdpEndpoint, { timeout: 15000 });
  } else {
    browser = await playwright.chromium.launch(config.launch);
  }
  var context = browser.contexts()[0] || await browser.newContext(config.viewport ? { viewport: config.viewport } : {});
  var pages = context.pages().filter(function (p) {
    var url = p.url();
    return !/^devtools:|^chrome-extension:/.test(url);
  });
  var page = null;
  if (config.url.length) {
    var origin = originOf(config.url);
    page = pages.filter(function (p) { return origin && originOf(p.url()) === origin; })[0] || null;
  }
  if (!page) {
    page = pages.filter(function (p) { return /^https?:/.test(p.url()); })[0] || pages[0] || null;
  }
  if (!page) {
    // The Studio viewer exposes one page and cannot open another one over CDP.
    if (config.cdpEndpoint.length) {
      throw new Error("The Studio browser shows no page: open the application with mobile-builder-open, then call again.");
    }
    page = await context.newPage();
  }
  if (config.viewport && !config.cdpEndpoint.length) {
    await page.setViewportSize(config.viewport);
  } else if (config.viewport) {
    // The Studio viewer keeps the size of its pane: emulate the asked one for this verification. The override belongs
    // to this CDP session, so the pane gets its size back when the verifier disconnects.
    // The Studio browser keeps the override after the session ends: restoreViewport gives the pane its size back.
    try {
      var cdp = await context.newCDPSession(page);
      await cdp.send("Emulation.setDeviceMetricsOverride", { width: config.viewport.width, height: config.viewport.height,
        deviceScaleFactor: 1, mobile: config.viewport.width < 600 });
      emulation = cdp;
    } catch (_noEmulation) {}
  }
  return { browser: browser, context: context, page: page, startUrl: page.url(), emulation: emulation };
}

// A zero override then a clear: the Studio browser only drops the emulated size this way.
async function restoreViewport(browserState) {
  if (!browserState || !browserState.emulation) {
    return;
  }
  try {
    await browserState.emulation.send("Emulation.setDeviceMetricsOverride", { width: 0, height: 0, deviceScaleFactor: 0, mobile: false });
    await browserState.emulation.send("Emulation.clearDeviceMetricsOverride");
  } catch (_ignoreRestore) {}
}

function originOf(url) {
  try {
    return new URL(url).origin;
  } catch (_badUrl) {
    return "";
  }
}

function locate(page, target, nth) {
  var text = str(target);
  if (!text.length) {
    throw new Error("target is required.");
  }
  var locator;
  var match;
  if ((match = /^(row|listitem)\s+"((?:[^"\\]|\\.)*)"\s+([a-z]+)\s+"((?:[^"\\]|\\.)*)"$/.exec(text)) && ARIA_ROLES.test(match[3])) {
    locator = page.getByRole(match[1], {name: match[2].replace(/\\(.)/g, "$1")})
      .getByRole(match[3], {name: match[4].replace(/\\(.)/g, "$1"), exact: true});
  } else if ((match = /^([a-z]+)\s+"((?:[^"\\]|\\.)*)"(?:\s*\[.*\])?$/.exec(text)) && ARIA_ROLES.test(match[1])) {
    // The snapshot notation: button "Save", textbox "Email".
    locator = page.getByRole(match[1], { name: match[2].replace(/\\(.)/g, "$1") });
  } else if ((match = /^label=(.+)$/i.exec(text))) {
    locator = page.getByLabel(unquote(match[1]));
  } else if ((match = /^placeholder=(.+)$/i.exec(text))) {
    locator = page.getByPlaceholder(unquote(match[1]));
  } else if ((match = /^text=(.+)$/i.exec(text)) && !/^["']/.test(match[1])) {
    locator = page.getByText(match[1].trim());
  } else {
    locator = page.locator(text);
  }
  if (nth !== undefined && nth !== null && nth !== "") {
    return { locator: locator.nth(Number(nth)), nth: Number(nth) };
  }
  return { locator: locator, nth: null };
}

var ARIA_ROLES = /^(alert|alertdialog|button|cell|checkbox|columnheader|combobox|dialog|gridcell|heading|img|link|listbox|listitem|menu|menubar|menuitem|menuitemcheckbox|menuitemradio|navigation|option|radio|region|row|rowheader|searchbox|slider|spinbutton|switch|tab|tablist|tabpanel|textbox|treeitem)$/;

function unquote(text) {
  var value = text.trim();
  if (/^".*"$|^'.*'$/.test(value)) {
    return value.substring(1, value.length - 1);
  }
  return value;
}

async function single(page, args) {
  var scope = args.within ? locate(page, args.within).locator : page;
  if (args.within && await scope.count() !== 1) throw new Error("The containing row must match exactly one element; refine within.");
  var found = locate(scope, args.target, args.nth);
  if (found.nth !== null) {
    return { locator: found.locator, note: "" };
  }
  var count = await found.locator.count();
  if ((args.within || /^(row|listitem)\s+"/.test(str(args.target))) && count > 1) throw new Error("Ambiguous row target; refine the row text or provide nth.");
  if (count === 0) {
    // Not attached yet: let the action wait for it.
    return { locator: found.locator.first(), note: "" };
  }
  var visible = found.locator.filter({ visible: true });
  var visibleCount = await visible.count().catch(function () { return 0; });
  if (visibleCount >= 1) {
    return { locator: visible.first(), note: visibleCount > 1 ? " (first of " + visibleCount + " visible matches; use nth to pick another)" : "" };
  }
  return { locator: found.locator.first(), note: count > 1 ? " (first of " + count + " matches)" : "" };
}

async function fillable(locator) {
  var tag = await locator.evaluate(function (el) {
    return el.tagName.toLowerCase() + (el.isContentEditable ? ":editable" : "");
  });
  if (/^(input|textarea|select)$/.test(tag) || /:editable$/.test(tag)) {
    return locator;
  }
  // Ionic and other wrappers (ion-input, mat-form-field...): the native control is inside.
  return locator.locator("input, textarea, select").first();
}

async function ariaSnapshot(page, limit) {
  var text;
  try {
    text = await page.locator("body").ariaSnapshot({ timeout: 5000 });
  } catch (e) {
    text = "(snapshot failed: " + shortError(e) + ")";
  }
  var title = "";
  try {
    title = await page.title();
  } catch (_noTitle) {}
  var header = "URL: " + page.url() + "\nTitle: " + title + "\n";
  if (text.length > limit) {
    text = text.substring(0, limit) + "\n... (snapshot cut at " + limit + " characters; use read_text or a narrower target)";
  }
  return header + text;
}

async function settle(page) {
  try {
    await page.waitForLoadState("domcontentloaded", { timeout: 3000 });
  } catch (_slow) {}
  await sleep(400);
}

function shortError(e) {
  var message = String(e && e.message ? e.message : e);
  message = message.replace(/\u001b\[[0-9;]*m/g, "");
  var cut = message.indexOf("Call log:");
  if (cut > 0) {
    message = message.substring(0, cut);
  }
  return message.trim().substring(0, 400);
}

function safeName(name, fallback) {
  var value = str(name).toLowerCase().replace(/\.png$/i, "").replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  return value.substring(0, 60) || fallback;
}

// Runs in the page. Visible text leaves and controls, through open shadow roots. Reports, most reliable first: a text
// hidden under another element (hit test at the text's own points), texts overlapping each other, a text touching the
// next one with no space between, a text cut by its own box, and elements outside the viewport.
function layoutScan() {
  var vw = window.innerWidth, vh = window.innerHeight;
  var items = [];
  function visible(el) {
    var style = getComputedStyle(el);
    if (style.visibility === "hidden" || style.display === "none" || Number(style.opacity) === 0) {
      return false;
    }
    var r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  }
  function label(el) {
    var text = (el.innerText || el.value || el.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
    return el.tagName.toLowerCase() + (text ? " \"" + text.substring(0, 50) + "\"" : "");
  }
  // Containment across shadow boundaries: an ion-button contains the button of its shadow root.
  function within(outer, node) {
    for (var n = node; n; n = n.parentNode || n.host) {
      if (n === outer) {
        return true;
      }
    }
    return false;
  }
  function related(x, y) {
    return within(x, y) || within(y, x);
  }
  function hitAt(x, y) {
    var hit = document.elementFromPoint(x, y);
    while (hit && hit.shadowRoot && hit.shadowRoot.elementFromPoint) {
      var inner = hit.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === hit) {
        break;
      }
      hit = inner;
    }
    return hit;
  }
  function collect(root) {
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    var node = walker.currentNode;
    while (node) {
      if (node.shadowRoot) {
        collect(node.shadowRoot);
      }
      var el = node;
      if (el.nodeType === 1 && visible(el)) {
        var tag = el.tagName.toLowerCase();
        var ownText = "";
        for (var c = el.firstChild; c; c = c.nextSibling) {
          if (c.nodeType === 3) {
            ownText += c.nodeValue;
          }
        }
        ownText = ownText.replace(/\s+/g, " ").trim();
        var control = /^(button|input|select|textarea|a|ion-button|ion-input|ion-select|ion-checkbox)$/.test(tag);
        if (ownText.length || control) {
          items.push({ el: el, rect: el.getBoundingClientRect(), text: ownText, control: control });
        }
      }
      node = walker.nextNode();
    }
  }
  collect(document.body);
  var hidden = [], others = [];
  var limit = 25;
  for (var i = 0; i < items.length; i++) {
    var a = items[i];
    var ra = a.rect;
    var inView = ra.bottom > 0 && ra.right > 0 && ra.top < vh && ra.left < vw;
    if (!inView) {
      continue;
    }
    if (ra.right > vw + 2) {
      others.push({ kind: "outside-viewport", element: label(a.el), right: Math.round(ra.right), viewport: vw });
    }
    if (a.text.length) {
      // The text's own points: its middle and near its start. Covered when the top element there is unrelated to it.
      var points = [[ra.left + ra.width / 2, ra.top + ra.height / 2], [ra.left + Math.min(6, ra.width / 4), ra.top + ra.height / 2]];
      for (var p = 0; p < points.length; p++) {
        var x = points[p][0], y = points[p][1];
        if (x < 0 || y < 0 || x >= vw || y >= vh) {
          continue;
        }
        var hit = hitAt(x, y);
        if (hit && !related(a.el, hit)) {
          hidden.push({ kind: "hidden-text", element: label(a.el), coveredBy: label(hit) });
          break;
        }
      }
      if (a.el.scrollWidth > a.el.clientWidth + 2 || a.el.scrollHeight > a.el.clientHeight + 4) {
        var style = getComputedStyle(a.el);
        if (style.overflow !== "visible" || style.textOverflow === "ellipsis") {
          others.push({ kind: "text-cut", element: label(a.el), scrollWidth: a.el.scrollWidth, width: a.el.clientWidth });
        }
      }
    }
    for (var j = i + 1; j < items.length && others.length < limit; j++) {
      var b = items[j];
      if (related(a.el, b.el) || !a.text.length || !b.text.length) {
        continue;
      }
      var rb = b.rect;
      var ix = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
      var iy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
      if (ix > 3 && iy > 3 && ix * iy > 0.15 * Math.min(ra.width * ra.height, rb.width * rb.height)) {
        others.push({ kind: "overlap", a: label(a.el), b: label(b.el), area: Math.round(ix * iy) });
        continue;
      }
      var sameLine = Math.abs((ra.top + ra.bottom) / 2 - (rb.top + rb.bottom) / 2) < Math.min(ra.height, rb.height) / 2;
      var gap = rb.left - ra.right;
      if (sameLine && gap >= -1 && gap < 1.5 &&
        /[\p{L}\p{N}:;,.!?)]$/u.test(a.text) && /^[\p{L}\p{N}(]/u.test(b.text)) {
        others.push({ kind: "glued-text", a: label(a.el), b: label(b.el), gap: Math.round(gap * 10) / 10 });
      }
    }
  }
  return { viewport: { width: vw, height: vh }, scanned: items.length, issues: hidden.slice(0, limit).concat(others).slice(0, limit) };
}


// Automatic checks of each page the verifier sees, reported without the model (autoDefects): a text that overflows the box
// it sits in (a KPI value wider than its card, PipelineCrm2 13/11), a generic title left by a generator or a template
// ("Section 2"). The console errors and the failed requests of the run are added at the end.
function autoScan() {
  var out = [];
  var GENERIC = /^(section|sous-section|title|titre|heading|en-t[eê]te|header|item|[eé]l[eé]ment|untitled|sans titre|new section|nouvelle section|card|carte|block|bloc|tab|onglet|label|libell[eé]|text|texte|lorem ipsum.*)\s*(#|n°|no\.?)?\s*\d*$/i;
  function visible(el) {
    var style = getComputedStyle(el);
    if (style.visibility === "hidden" || style.display === "none" || Number(style.opacity) === 0) {
      return false;
    }
    var r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  }
  function boxed(el) {
    var style = getComputedStyle(el);
    var bg = style.backgroundColor;
    return (bg && bg !== "transparent" && !/rgba\([^)]*,\s*0\)$/.test(bg)) || parseFloat(style.borderLeftWidth) > 0 ||
      style.overflowX !== "visible" || /^(ion-card|ion-item|td|th|button|ion-button)$/i.test(el.tagName);
  }
  function where(el) {
    var cls = typeof el.className === "string" ? el.className.split(/\s+/).filter(function (c) { return c && !/^class\d+/.test(c); }).slice(0, 2).join(".") : "";
    return el.tagName.toLowerCase() + (cls ? "." + cls : "");
  }
  var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
  var node = walker.currentNode, scanned = 0;
  while (node && scanned < 6000 && out.length < 20) {
    scanned++;
    var el = node;
    node = walker.nextNode();
    if (!visible(el)) {
      continue;
    }
    var own = "";
    for (var c = el.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 3) {
        own += c.nodeValue;
      }
    }
    own = own.replace(/\s+/g, " ").trim();
    if (!own.length) {
      continue;
    }
    if (/^(h[1-6]|ion-title|ion-card-title|ion-list-header)$/i.test(el.tagName) || /(^|\s)app-(title|section)(\s|$)/.test(String(el.className))) {
      if (GENERIC.test(own)) {
        out.push({ kind: "generic-title", description: "Generic title \"" + own.substring(0, 60) + "\": a placeholder, not the name of what the section shows.", location: where(el) });
      }
    }
    var r = el.getBoundingClientRect();
    for (var box = el.parentElement, depth = 0; box && depth < 6; box = box.parentElement, depth++) {
      if (!boxed(box)) {
        continue;
      }
      var b = box.getBoundingClientRect();
      if (r.right > b.right + 2 || r.left < b.left - 2 || (el.scrollWidth > el.clientWidth + 2 && getComputedStyle(el).overflowX !== "visible")) {
        out.push({ kind: "overflow", description: "Text \"" + own.substring(0, 60) + "\" overflows its box (" + Math.round(r.width) + " px in " + Math.round(b.width) + " px).",
          location: where(el) + " in " + where(box) });
      }
      break;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Tool execution

// The Studio viewer keeps its build progress widget in the page after the build: a div holding a 100x100 canvas,
// centered on the body. Above an Ionic overlay it takes the clicks: the options of an ion-select alert could not be
// clicked and the verifier spent its step budget there (PCA eval 30/10). It only shows progress, so it lets clicks
// through.
async function releaseStudioProgress(page) {
  await page.evaluate(function () {
    Array.prototype.forEach.call(document.body ? document.body.children : [], function (el) {
      var canvas = el.firstElementChild;
      if (el.tagName === "DIV" && el.style.position === "absolute" && canvas && canvas.tagName === "CANVAS" &&
        canvas.width === 100 && canvas.height === 100) {
        el.style.pointerEvents = "none";
      }
    });
  }).catch(function () {});
}

// The OK button of an open ion-alert (the default interface of ion-select): the choice applies only there.
async function confirmOpenAlert(page, timeout) {
  var ok = page.locator("ion-alert .alert-button-group button:not(.alert-button-role-cancel)").filter({ visible: true });
  if (await ok.count() === 0) {
    return false;
  }
  await ok.last().click({ timeout: timeout });
  await sleep(300);
  return true;
}

function createTools(state, config) {
  var page = function () { return state.page; };
  var t = config.actionTimeoutMs;
  var shots = state.screenshots;
  var appUrl = config.url || page().url();
  function assertApplication(url) {
    var app = new URL(appUrl), candidate = new URL(url);
    var gateway = /^(.*\/gw\/[^/]+\/)/.exec(app.pathname + (app.pathname.endsWith("/") ? "" : "/"));
    if (candidate.origin !== app.origin || /\/convertigo\/(?:admin|dashboard)(?:\/|$)/.test(candidate.pathname) ||
        gateway && candidate.pathname !== gateway[1].slice(0, -1) && !candidate.pathname.startsWith(gateway[1])) {
      var error = new Error("Navigation outside the application refused: " + candidate.href);
      error.code = "APPLICATION_BOUNDARY";
      throw error;
    }
  }
  // The route is decided by the main document's response (page.goto answers only that one). A 404 under the gateway is a
  // stopped viewer; any other 4xx/5xx of the document is a route failure, a static page's included.
  async function inspectResponse(response) {
    assertApplication(page().url());
    if (response && response.status() >= 400) {
      var status = response.status();
      var stopped = status === 404 && /\/gw\//.test(page().url());
      var message = stopped
        ? "visualiseur arrêté (HTTP 404). Run dev.ensure for the application project before verifying."
        : "Application route failed (HTTP " + status + "). " + await ariaSnapshot(page(), AUTO_SNAPSHOT_LIMIT);
      var error = new Error(message);
      error.code = stopped ? "VIEWER_STOPPED" : "APPLICATION_ROUTE_FAILED";
      throw error;
    }
  }

  // Once the application is loaded, an address of the same application is opened by its own router, as a link does
  // (history.pushState then popstate; a #hash for hash routing): loading the address restarts a single-page app, which
  // goes back to its first page and loses a sign-in it keeps in memory (measured run, 17/11: the proof lost its
  // session and ended partial). When the page does not change, the address is loaded as before.
  async function navigateInApp(absolute) {
    try {
      var current = new URL(page().url());
      var wanted = new URL(absolute);
      if (!/^https?:$/.test(current.protocol) || current.origin !== wanted.origin || typeof page().evaluate !== "function") {
        return false;
      }
      var before = typeof page().content === "function" ? await page().content() : "";
      var moved = await page().evaluate(function (target) {
        try {
          var url = new URL(target);
          if (url.hash && url.pathname === window.location.pathname && url.search === window.location.search) {
            window.location.hash = url.hash;
          } else {
            window.history.pushState(window.history.state, "", target);
            window.dispatchEvent(new PopStateEvent("popstate", { state: window.history.state }));
          }
          return true;
        } catch (e) {
          return false;
        }
      }, absolute);
      if (!moved) {
        return false;
      }
      await settle(page());
      var after = typeof page().content === "function" ? await page().content() : "";
      return after !== before;
    } catch (_noInAppNavigation) {
      return false;
    }
  }

  async function withSnapshot(prefix, navigation) {
    assertApplication(page().url());
    await settle(page());
    if (state.runtimeErrors && state.runtimeErrors.length) {
      var error = new Error("Application runtime error: " + state.runtimeErrors.join("; "));
      error.code = "APPLICATION_ROUTE_FAILED";
      throw error;
    }
    var snapshot = await ariaSnapshot(page(), AUTO_SNAPSHOT_LIMIT);
    var note = "";
    if (navigation) {
      // A page loaded again with the same address and content is no defect of the application: a working page reloads the
      // same, and an address the app redirects (a deep link sent back to its first page, or to its sign-in when the app
      // keeps its sign-in in memory) lands on the same page each time. Three such loads used to stop the proof as a
      // frozen application, and the agent that asked for it went on by hand until its time cap (measured run, 17/11).
      // The verifier is told what happened; only a loop of RELOAD_LOOP_LIMIT loads ends the walk, without blame.
      var dom = typeof page().content === "function" ? await page().content() : snapshot;
      var identity = page().url() + "\n" + require("node:crypto").createHash("sha256").update(dom).digest("hex");
      state.unchangedReloads = state.lastNavigationSnapshot === identity ? (state.unchangedReloads || 0) + 1 : 0;
      state.lastNavigationSnapshot = identity;
      if (state.unchangedReloads >= RELOAD_LOOP_LIMIT) {
        var loop = new Error("The verifier loaded the same page " + (state.unchangedReloads + 1) + " times in a row without any change, " +
          "so the walk stopped there. This says nothing against the application: the checks not seen are not_checked.");
        loop.code = "RELOAD_LOOP";
        throw loop;
      }
      if (state.unchangedReloads >= 1) {
        var requested = typeof navigation === "string" ? navigation : "";
        var landed = page().url();
        note = requested.length && requested.split("#")[0] !== landed.split("#")[0]
          ? "\nNote: navigating to " + requested + " showed " + landed + " again: the application redirects this address (loading an " +
            "address restarts the app at its first page, and can lose a sign-in it keeps in memory). This is not a defect. Reach the " +
            "page through the application's menu, tabs or links instead; do not navigate to this address again."
          : "\nNote: same page as the last load: loading it again changes nothing. Check what you need on it, or go on through the " +
            "application's menu, tabs or links.";
      }
    }
    var consoleText = (state.consoleMessages || []).map(function (entry) { return entry.type + ": " + entry.text; }).join("\n");
    return { text: prefix + note + "\n" + snapshot + (consoleText ? "\nBrowser console:\n" + consoleText : ""), snapshot: true };
  }

  return {
    navigate: async function (args) {
      var target = str(args.url);
      if (!target.length) {
        throw new Error("url is required.");
      }
      var absolute = new URL(target, page().url() && /^https?:/.test(page().url()) ? page().url() : (config.url || undefined)).href;
      assertApplication(absolute);
      if (state.appLoaded && await navigateInApp(absolute)) {
        return withSnapshot("Navigated inside the application, by its own router (no reload: its sign-in and state are kept).", absolute);
      }
      var response = await page().goto(absolute, { waitUntil: "domcontentloaded", timeout: 20000 });
      await inspectResponse(response);
      state.appLoaded = true;
      return withSnapshot("Navigated.", absolute);
    },
    download: async function (args) {
      assertApplication(page().url());
      var found = await single(page(), args);
      var pending = page().waitForEvent("download", { timeout: t });
      var download = await Promise.all([pending, found.locator.click({ timeout: t })]);
      var item = download[0];
      var failure = await item.failure();
      if (failure) throw new Error("Download failed: " + failure);
      var file = await item.path();
      var bytes = file ? fs.statSync(file).size : 0;
      if (!bytes) throw new Error("Download is empty: " + item.suggestedFilename());
      return { text: "Downloaded " + item.suggestedFilename() + " (" + bytes + " bytes)." };
    },
    snapshot: async function () {
      return { text: await ariaSnapshot(page(), SNAPSHOT_LIMIT), snapshot: true };
    },
    click: async function (args) {
      await releaseStudioProgress(page());
      var found = await single(page(), args);
      await found.locator.click({ timeout: t });
      return withSnapshot("Clicked" + found.note + ".");
    },
    fill: async function (args) {
      var found = await single(page(), args);
      var control = await fillable(found.locator);
      await control.fill(String(args.value == null ? "" : args.value), { timeout: t });
      return { text: "Filled" + found.note + "." };
    },
    select: async function (args) {
      await releaseStudioProgress(page());
      var found = await single(page(), args);
      var value = String(args.value == null ? "" : args.value);
      var tag = await found.locator.evaluate(function (el) { return el.tagName.toLowerCase(); });
      if (tag === "select") {
        try {
          await found.locator.selectOption({ label: value }, { timeout: t });
        } catch (_byLabel) {
          await found.locator.selectOption(value, { timeout: t });
        }
        return { text: "Selected" + found.note + "." };
      }
      // A custom select (ion-select, mat-select...): open it, then click the option text. An ion-select opens an alert
      // by default, which applies the choice only on its OK button and, left open, covers the page: every later click
      // timed out until the verifier's step budget was gone (PCA eval 30/10). The alert is confirmed; an option that
      // cannot be clicked is set on the ion-select as a user's choice would be (ionChange).
      await found.locator.click({ timeout: t });
      await sleep(300);
      try {
        await page().getByText(value, { exact: true }).filter({ visible: true }).first().click({ timeout: t });
      } catch (optionError) {
        await page().keyboard.press("Escape").catch(function () {});
        if (tag !== "ion-select") {
          throw optionError;
        }
        var set = await found.locator.evaluate(function (el, wanted) {
          var options = Array.prototype.slice.call(el.querySelectorAll("ion-select-option"));
          var match = options.filter(function (o) {
            return String(o.value) === wanted || String(o.textContent || "").trim() === wanted;
          })[0];
          if (!match) {
            return { ok: false, options: options.map(function (o) { return String(o.textContent || "").trim(); }) };
          }
          el.value = match.value;
          el.dispatchEvent(new CustomEvent("ionChange", { detail: { value: match.value }, bubbles: true }));
          return { ok: true };
        }, value);
        if (!set.ok) {
          throw new Error("No option \"" + value + "\" in this select. Its options: " + set.options.join(" | ") + ".");
        }
        return withSnapshot("Set the select to the option" + found.note + " (its list could not be clicked).");
      }
      var confirmed = await confirmOpenAlert(page(), t);
      return withSnapshot("Opened the select and clicked the option" + (confirmed ? ", then OK" : "") + found.note + ".");
    },
    check: async function (args) {
      await releaseStudioProgress(page());
      var found = await single(page(), args);
      var checked = args.checked !== false;
      try {
        await found.locator.setChecked(checked, { timeout: t });
      } catch (_notNative) {
        await found.locator.click({ timeout: t });
      }
      return { text: (checked ? "Checked" : "Unchecked") + found.note + "." };
    },
    press: async function (args) {
      var key = str(args.key);
      if (!key.length) {
        throw new Error("key is required.");
      }
      if (str(args.target).length) {
        var found = await single(page(), args);
        await found.locator.press(key, { timeout: t });
      } else {
        await page().keyboard.press(key);
      }
      return withSnapshot("Pressed " + key + ".");
    },
    scroll: async function (args) {
      if (str(args.target).length) {
        var found = await single(page(), args);
        await found.locator.scrollIntoViewIfNeeded({ timeout: t });
        return withSnapshot("Scrolled to the target" + found.note + ".");
      }
      var to = str(args.to) || "down";
      var position = await page().evaluate(async function (direction) {
        // The visible ion-content's scroll element first, then the largest scrollable element, then the document.
        var scroller = null;
        var contents = Array.prototype.slice.call(document.querySelectorAll("ion-content"));
        for (var i = contents.length - 1; i >= 0 && !scroller; i--) {
          var rect = contents[i].getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0 && contents[i].getScrollElement) {
            scroller = await contents[i].getScrollElement();
          }
        }
        if (!scroller) {
          var best = null;
          Array.prototype.forEach.call(document.querySelectorAll("*"), function (el) {
            var style = getComputedStyle(el);
            if (/(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 10 &&
              (!best || el.clientHeight * el.clientWidth > best.clientHeight * best.clientWidth)) {
              best = el;
            }
          });
          scroller = best || document.scrollingElement || document.documentElement;
        }
        var step = Math.round(scroller.clientHeight * 0.8);
        var top = direction === "top" ? 0 : direction === "bottom" ? scroller.scrollHeight :
          scroller.scrollTop + (direction === "up" ? -step : step);
        scroller.scrollTop = top;
        return { scrollTop: Math.round(scroller.scrollTop), scrollHeight: scroller.scrollHeight, height: scroller.clientHeight };
      }, to);
      return withSnapshot("Scrolled " + to + ": " + position.scrollTop + " of " + Math.max(0, position.scrollHeight - position.height) + " px.");
    },
    wait_for: async function (args) {
      var text = str(args.text);
      if (text.length) {
        var locator = page().getByText(text).first();
        await locator.waitFor({ state: args.gone ? "hidden" : "visible", timeout: 10000 });
        return { text: args.gone ? "The text is gone." : "The text is visible." };
      }
      var ms = clampInt(args.ms, 1000, 0, 10000);
      await sleep(ms);
      return { text: "Waited " + ms + " ms." };
    },
    read_text: async function (args) {
      if (!str(args.target).length) {
        var body = await page().locator("body").innerText({ timeout: t });
        return { text: cut(body, 5000), snapshot: true };
      }
      var found = locate(page(), args.target, args.nth);
      var texts = await found.locator.evaluateAll(function (els) {
        return els.slice(0, 20).map(function (el) {
          return (el.innerText || el.value || el.textContent || "").replace(/[ \t]+/g, " ").trim();
        });
      });
      if (!texts.length) {
        return { text: "No element matches " + args.target + "." };
      }
      return { text: texts.map(function (x, i) { return "[" + i + "] " + cut(x, 600); }).join("\n"), snapshot: true };
    },
    screenshot: async function (args) {
      var name = safeName(args.name, "shot-" + (shots.length + 1));
      if (shots.some(function (s) { return s.name === name; })) {
        name = name + "-" + (shots.length + 1);
      }
      var file = path.join(config.outDir, (config.outPrefix ? config.outPrefix : "") + name + ".png");
      var buffer;
      if (str(args.target).length) {
        var found = await single(page(), args);
        buffer = await found.locator.screenshot({ path: file, timeout: t, animations: "disabled", scale: "css" });
      } else {
        // CSS pixels: a 2x screen would double the image tokens without showing the model more.
        try {
          buffer = await page().screenshot({ path: file, fullPage: args.fullPage === true, timeout: 15000, animations: "disabled", scale: "css" });
        } catch (shotError) {
          if (/Timeout/i.test(String(shotError && shotError.message))) {
            throw new Error("The screenshot timed out: the Studio viewer is probably hidden (another tab in front, window minimized), " +
              "and a hidden viewer draws nothing. Read the texts and run layout_check instead, and say in the report that no " +
              "screenshot could be taken.");
          }
          throw shotError;
        }
      }
      shots.push({ name: name, file: file, url: page().url() });
      return { text: "Screenshot " + name + " (" + page().url() + "). Look at it:", image: buffer.toString("base64") };
    },
    layout_check: async function () {
      var scan = await page().evaluate(layoutScan);
      return { text: JSON.stringify(scan) };
    },
    evaluate: async function (args) {
      var expression = str(args.expression);
      if (!expression.length) {
        throw new Error("expression is required.");
      }
      var value = await page().evaluate(function (source) {
        // eslint-disable-next-line no-eval
        var result = (0, eval)(source);
        return Promise.resolve(result).then(function (v) {
          try {
            return JSON.stringify(v === undefined ? null : v);
          } catch (_cyclic) {
            return String(v);
          }
        });
      }, expression);
      return { text: cut(String(value), 1500) };
    }
  };
}

function cut(text, limit) {
  var value = String(text == null ? "" : text);
  return value.length > limit ? value.substring(0, limit) + "... (cut)" : value;
}

// Older screenshots and results are replaced by a short note, so the context stays small: the model keeps the last
// keepImages images, keepSnapshots page texts and keepResults other results whole.
function compactHistory(messages, config) {
  var images = 0, snapshots = 0, texts = 0;
  for (var i = messages.length - 1; i >= 0; i--) {
    var m = messages[i];
    if (m.role !== "tool") {
      continue;
    }
    if (Array.isArray(m.content)) {
      images++;
      if (images > DEFAULTS.keepImages) {
        m.content = m.content.filter(function (part) { return part.type === "text"; }).map(function (part) { return part.text; }).join("\n") +
          " (image no longer shown)";
      }
    } else {
      // Page texts: the last keepSnapshots stay whole; any other older result is cut short.
      texts++;
      if (m._snapshot) {
        snapshots++;
      }
      if (m.content.length > 400 && (m._snapshot ? snapshots > DEFAULTS.keepSnapshots : texts > DEFAULTS.keepResults)) {
        m.content = m.content.substring(0, 240) + "\n... (older result elided)";
        m._snapshot = false;
      }
    }
  }
}

function wireMessages(messages) {
  return messages.map(function (m) {
    var copy = {};
    for (var k in m) {
      if (k.charAt(0) !== "_") {
        copy[k] = m[k];
      }
    }
    // An empty answer of the model (no text, no tool call) is refused once sent back: Mistral answers HTTP 400
    // "Assistant message must have either content or tool_calls", and the verification is lost.
    if (copy.role === "assistant" && !(Array.isArray(copy.tool_calls) && copy.tool_calls.length)
        && !(typeof copy.content === "string" && copy.content.trim())) {
      copy.content = "(no answer)";
      delete copy.tool_calls;
    }
    return copy;
  });
}

function parseArgs(text) {
  if (text && typeof text === "object") {
    return text;
  }
  try {
    var parsed = JSON.parse(text || "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (_badArgs) {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Citations: a check passes on an exact excerpt of a recorded observation (a step A..., a network answer N...). Models
// often paraphrase it (other case, spacing, punctuation, a word left out): the exact excerpt is recovered from the
// observations when it can be found deterministically; a claim no observation holds stays unproven.

function observationText(entry) {
  if (!entry) return "";
  return String(entry.observed || entry.result || entry.message || entry.errorCode || "");
}

// Letters and digits only, lower case, without accents, one space between words; map[i] is the index in text of the
// normalized character i.
function normalizeMap(text) {
  var chars = [], map = [], pending = false;
  var value = String(text == null ? "" : text);
  for (var i = 0; i < value.length; i++) {
    var c = value.charAt(i).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    if (c.length && /^[\p{L}\p{N}]+$/u.test(c)) {
      if (pending && chars.length) { chars.push(" "); map.push(i); }
      pending = false;
      for (var k = 0; k < c.length; k++) { chars.push(c.charAt(k)); map.push(i); }
    } else {
      pending = true;
    }
  }
  return { text: chars.join(""), map: map };
}

// The words of a text: {word, start, end (in text), line}.
function tokensOf(text) {
  var value = String(text == null ? "" : text);
  var n = normalizeMap(value), out = [], re = /[^ ]+/g, m, line = 0, scanned = 0;
  while ((m = re.exec(n.text))) {
    var start = n.map[m.index];
    while (scanned < start) {
      if (value.charAt(scanned) === "\n") line++;
      scanned++;
    }
    out.push({ word: m[0], start: start, end: n.map[m.index + m[0].length - 1] + 1, line: line });
  }
  return out;
}

// The excerpt [start, end) of text with the punctuation glued to its first and last words ("#1043", "items."), never a
// quote mark of the snapshot around it.
function widenExcerpt(text, start, end) {
  var value = String(text);
  var glued = /[^\s"'\u201c\u201d\u00ab\u00bb]/;
  while (start > 0 && glued.test(value.charAt(start - 1))) start--;
  while (end < value.length && glued.test(value.charAt(end))) end++;
  return value.substring(start, end);
}

// The claim as whole words of the text, whatever its case, accents, spacing and punctuation: the exact excerpt, or "".
function exactExcerpt(claim, text) {
  var c = normalizeMap(claim).text;
  if (c.length < 3) return "";
  var o = normalizeMap(text);
  var at = (" " + o.text + " ").indexOf(" " + c + " ");
  if (at < 0) return "";
  return widenExcerpt(text, o.map[at], o.map[at + c.length - 1] + 1);
}

// A run of words of one line of the text holding 80 % of the claim's distinct words (paraphrase words aside) and all its
// numbers, at most about twice as long as the claim, from a word of the claim to the last one it holds; the run holding
// the most of them, then the shortest: {excerpt, covered}, or null. Claims of fewer than 3 such words never match this way.
// Words a paraphrase adds around a quote (articles, links, "is shown"): never required in the observation.
var PARAPHRASE_WORDS = /^(?:the|an|is|are|was|were|be|been|as|with|of|to|in|on|at|by|for|and|or|it|its|this|that|these|those|has|have|now|still|then|show|shows|shown|showing|display|displays|displayed|visible|appear|appears|appeared|le|la|les|un|une|des|du|de|est|sont|et|ou|avec|pour|dans|sur|au|aux|en|ce|cet|cette|ces|affiche|affichee|affiches|affichees|apparait)$/;

function overlapExcerpt(claim, text) {
  var words = tokensOf(claim).map(function (t) { return t.word; }).filter(function (w) {
    return (w.length >= 2 || /\d/.test(w)) && !PARAPHRASE_WORDS.test(w);
  });
  var wanted = {};
  var distinct = [];
  words.forEach(function (w) { if (!wanted[w]) { wanted[w] = true; distinct.push(w); } });
  if (distinct.length < 3) return null;
  var numbers = distinct.filter(function (w) { return /\d/.test(w); });
  var need = Math.ceil(distinct.length * 0.8);
  var maxSpan = words.length * 2 + 4;
  var tokens = tokensOf(text);
  var best = null;
  for (var i = 0; i < tokens.length; i++) {
    if (!wanted[tokens[i].word]) continue;
    var seen = {}, count = 0, last = i;
    for (var j = i; j < tokens.length && j - i < maxSpan && tokens[j].line === tokens[i].line; j++) {
      var w = tokens[j].word;
      if (wanted[w] && !seen[w]) { seen[w] = true; count++; last = j; }
    }
    if (count >= need && numbers.every(function (n) { return seen[n]; })) {
      if (!best || count > best.count || (count === best.count && last - i < best.span)) {
        best = { count: count, span: last - i, start: tokens[i].start, end: tokens[last].end };
      }
    }
  }
  if (!best || best.end - best.start > CITATION_MAX) return null;
  return { excerpt: widenExcerpt(text, best.start, best.end), covered: best.count / distinct.length };
}

// The exact excerpt behind a check's quote (observedText, else the quoted parts of its evidence): looked for in the cited
// observations first, then in the others from the latest; exact words before a word overlap. {id, excerpt} or null.
function recoverCitation(check, observations, cited) {
  var claims = [];
  if (str(check.observedText).length) {
    claims.push(str(check.observedText));
  } else {
    var quoted = /["\u201c\u00ab]([^"\u201d\u00bb]{3,200})["\u201d\u00bb]/g, m;
    while ((m = quoted.exec(str(check.evidence)))) claims.push(m[1]);
  }
  if (!claims.length) return null;
  var first = (cited || []).filter(function (entry) { return !!entry; });
  var others = (observations || []).filter(function (entry) { return entry && first.indexOf(entry) < 0; }).reverse();
  var ordered = first.concat(others);
  for (var a = 0; a < claims.length; a++) {
    for (var b = 0; b < ordered.length; b++) {
      var exact = exactExcerpt(claims[a], observationText(ordered[b]));
      if (exact.length) return { id: ordered[b].id, excerpt: exact };
    }
  }
  var best = null;
  for (var x = 0; x < claims.length; x++) {
    for (var y = 0; y < ordered.length; y++) {
      var found = overlapExcerpt(claims[x], observationText(ordered[y]));
      if (found && (!best || found.covered > best.covered)) {
        best = { id: ordered[y].id, excerpt: found.excerpt, covered: found.covered };
      }
    }
  }
  return best ? { id: best.id, excerpt: best.excerpt } : null;
}

// The steps that act on the application like a user; a business action (send, create, delete...) is one of them.
var INTERACTION_TOOLS = /^(click|press|fill|select|check|download)$/;

// Expected refusals. A check that expects a refusal passes on the Flow error its action received. The verifier was told to
// state expectedErrorCode and never did: a wrong password refused with "Identifiant ou mot de passe incorrect." left both
// checks not_checked, for two models, 4 runs out of 4 (measurement 08/12), and the checks did not even name a refusal.
// Read on the normalized text (normalizeMap: no accents, no punctuation, one space between words).
var EXPECTS_REFUSAL = /\b(?:refus\w*|reject\w*|denied|deny|forbidden|interdit\w*|bloqu\w*|limit\w*|not allowed|non autorise\w*|unauthori[sz]ed|incorrect\w*|invalid\w*|wrong|mauvais\w*|errone\w*|echou\w*|echec|fail\w*|error message|message d erreur|erreur s affiche|error (?:is )?(?:shown|displayed))\b/;
var EXPECTS_NO_ERROR = /\b(?:no|without|never|aucune?|sans|jamais|pas d|pas de)\s+(?:\w+\s+){0,2}(?:error|errors|erreur|erreurs|refus\w*)\b/;

function expectsRefusal(text) {
  var n = normalizeMap(text).text;
  return EXPECTS_REFUSAL.test(n) && !EXPECTS_NO_ERROR.test(n);
}

// The text names the error message the action received ("Identifiant ou mot de passe incorrect.").
function quotesMessage(text, message) {
  var m = normalizeMap(message).text;
  return m.length >= 8 && normalizeMap(text).text.indexOf(m) >= 0;
}

// A network fact as the model reads it under its observation: a Flow error names its code and message (expectedErrorCode).
function networkLine(entry) {
  return entry.id + " " + entry.url + ": " + (entry.errorCode ? "Flow error " + entry.errorCode + (entry.message ? ": " + cut(entry.message, 200) : "") : entry.message);
}

function errorCodeOf(entry) {
  return str(entry && entry.errorCode) || String(entry && entry.status || "");
}

// A check id in another shape: "c1", "C-1" or "C 1" is C1, a bare "1" takes the prefix of the requested checks.
function canonicalCheckId(value, prefix) {
  var text = str(value).toUpperCase().replace(/[\s_.\-]+/g, "");
  return /^\d+$/.test(text) ? prefix + text : text;
}

// A wait that timed out says its text was not on the page then: a later successful observation that shows it settles it,
// as the rules tell the verifier. (The same call succeeding later removes the failure in the walk.)
function stepFailureResolved(failure, trace) {
  var text = failure.tool === "wait_for" && !(failure.args && failure.args.gone) ? str(failure.args && failure.args.text) : "";
  var at = trace.findIndex(function (entry) { return entry && entry.id === failure.id; });
  if (!text.length || at < 0) return false;
  return trace.slice(at + 1).some(function (entry) { return entry && !entry.failed && exactExcerpt(text, observationText(entry)).length > 0; });
}

// The passed checks a failed step concerns: the checks that cite it, and for a wait that timed out, the checks whose claim
// holds the waited text. A click, key or fill that failed changed nothing on the page, so it says nothing against what was
// observed: the verifier is told to retry another way (Escape for a menu it could not close), and a check claiming that
// action must cite a successful one (actionRefs).
function stepFailureConcerns(failure, check) {
  if (failure.id && (check.evidenceRefs.indexOf(failure.id) >= 0 || check.actionRefs.indexOf(failure.id) >= 0)) return true;
  if (failure.tool !== "wait_for") return false;
  var text = str(failure.args && failure.args.text);
  return text.length > 0 && exactExcerpt(text, [check.check, check.evidence, check.observedText].join("\n")).length > 0;
}

function normalizeReport(args, config, shots, pendingFailures, trace, network) {
  var known = {};
  shots.forEach(function (s) {
    known[s.name] = s.file;
  });
  function shotPath(name) {
    var key = safeName(name, "");
    return key && known[key] ? known[key] : (str(name) || "");
  }
  var checks = Array.isArray(args.checks) ? args.checks : [];
  var defects = Array.isArray(args.visualDefects) ? args.visualDefects : [];
  var suggestions = Array.isArray(args.designSuggestions) ? args.designSuggestions : [];
  var report = {
    verdict: /^(passed|failed|partial)$/.test(str(args.verdict)) ? str(args.verdict) : "partial",
    summary: str(args.summary),
    checks: checks.slice(0, 40).map(function (c) {
      c = c || {};
      return {
        id: str(c.id),
        path: str(c.path),
        check: str(c.check),
        status: /^(passed|failed|not_checked)$/.test(str(c.status)) ? str(c.status) : "not_checked",
        evidence: str(c.evidence),
        screenshot: shotPath(c.screenshot),
        evidenceRefs: Array.isArray(c.evidenceRefs) ? c.evidenceRefs.map(str) : [],
        actionRefs: Array.isArray(c.actionRefs) ? c.actionRefs.map(str) : [],
        observedText: str(c.observedText), expectedErrorCode: str(c.expectedErrorCode)
      };
    }),
    visualDefects: defects.slice(0, 30).map(function (d) {
      d = d || {};
      return {
        severity: /^(blocking|major|minor)$/.test(str(d.severity)) ? str(d.severity) : "minor",
        description: str(d.description),
        location: str(d.location),
        screenshot: shotPath(d.screenshot)
      };
    }),
    // Advice only: kept apart from the checks and the defects, and left out of the verdict below.
    designSuggestions: suggestions.slice(0, 8).map(function (d) {
      d = d || {};
      return {
        aspect: /^(hierarchy|alignment|density|contrast|consistency|color|typography)$/.test(str(d.aspect)) ? str(d.aspect) : "other",
        suggestion: str(d.suggestion || d.description),
        location: str(d.location),
        screenshot: shotPath(d.screenshot)
      };
    }).filter(function (d) { return d.suggestion.length > 0; })
  };
  // Requested checks cannot disappear when the budget expires, nor pass over a failed wait/action they rely on. Their ids
  // given in another shape (c1, C-1, 1) or their text in other words are still theirs.
  var prefix = config.checks && config.checks.length ? "C" : "P";
  var expected = Array.isArray(config.checks) && config.checks.length ? config.checks : (config.paths || []).map(function (p) { return p.steps; });
  expected.forEach(function (check, index) {
    var id = prefix + (index + 1);
    var matching = report.checks.find(function (c) { return c.id === id || c.check === check; }) ||
      report.checks.find(function (c) { return canonicalCheckId(c.id, prefix) === id || (c.check.length && normalizeMap(c.check).text === normalizeMap(check).text); });
    if (matching) {
      matching.check = check;
      matching.id = id;
    } else {
      report.checks.push({ id: id, check: check, status: "not_checked", evidence: "No evidence returned for this requested check.", screenshot: "", path: "" });
    }
  });
  // The failures of the whole walk (preflight, runtime error, network evidence, business path), as text, weigh on every
  // passed check. A failed step of the walk ({id, tool, args, message}) weighs only on the checks it concerns
  // (stepFailureConcerns): one menu click that timed out made every proven check of a measured run not_checked (18/11).
  var walkFailures = [];
  var stepFailures = [];
  Object.keys(pendingFailures || {}).forEach(function (key) {
    var failure = pendingFailures[key];
    if (failure && typeof failure === "object") {
      if (!stepFailureResolved(failure, trace || [])) stepFailures.push(failure);
    } else if (str(failure).length) {
      walkFailures.push(str(failure));
    }
  });
  var downgraded = [];
  // What was asked: the paths and every requested check. A refusal they expect (a wrong password) or an error message they
  // quote is the expected outcome of the action that receives it, for every check that cites that action.
  var pathsText = (config.paths || []).map(function (p) { return str(p && p.steps || p); }).join("\n");
  var askedText = [pathsText].concat(Array.isArray(config.checks) ? config.checks.map(str) : []).join("\n");
  var walkExpectsRefusal = expectsRefusal(pathsText) || (Array.isArray(config.checks) && config.checks.some(expectsRefusal));
  function refusalExpected(entry, c) {
    if (expectsRefusal(c.check) || quotesMessage(c.check, entry.message) || quotesMessage(askedText, entry.message)) return true;
    if (c.expectedErrorCode && c.expectedErrorCode === errorCodeOf(entry) && walkExpectsRefusal) return true;
    // Another check of the same action expects its refusal: "the page stays on the sign-in" next to "the error shows".
    return report.checks.some(function (other) {
      return other !== c && (other.actionRefs || []).indexOf(entry.action) >= 0 && (expectsRefusal(other.check) || quotesMessage(other.check, entry.message));
    });
  }
  report.checks.forEach(function (c) {
    var issues = walkFailures.slice();
    if (c.status === "passed") {
      // A failed step proves nothing: its text is the tool's error, never what the page shows.
      var observations = (trace || []).filter(function (entry) { return entry && !entry.failed; }).concat(network || []);
      var cited = c.evidenceRefs.map(function(id) { return observations.find(function(entry) { return entry.id === id; }); });
      var shotOk = !!c.screenshot && shots.some(function(shot) { return shot.file === c.screenshot; });
      var quoteOk = !!c.observedText && cited.some(function(entry) { return entry && observationText(entry).includes(c.observedText); });
      // A paraphrased quote or a wrong id: the exact excerpt is looked for in the recorded observations, the cited ones first.
      // A check proven by its screenshot gets the exact excerpt too: observedText is always a quote when one is found.
      if (!cited.length || cited.some(function(entry) { return !entry; }) || !quoteOk) {
        var recovered = recoverCitation(c, observations, cited);
        if (recovered) {
          if (!quoteOk) {
            c.observedText = recovered.excerpt;
          }
          c.evidenceRefs = c.evidenceRefs.filter(function(id) { return observations.some(function(entry) { return entry.id === id; }); });
          if (c.evidenceRefs.indexOf(recovered.id) < 0) c.evidenceRefs.push(recovered.id);
          cited = c.evidenceRefs.map(function(id) { return observations.find(function(entry) { return entry.id === id; }); });
          c.evidence = (c.evidence ? c.evidence + " " : "") + "[quote matched in " + recovered.id + "]";
        }
      }
      stepFailures.forEach(function (failure) {
        if (stepFailureConcerns(failure, c)) issues.push(failure.message);
      });
      if (!cited.length || cited.some(function(entry) { return !entry; })) issues.push("cite actual journal evidenceRefs");
      if (!shotOk) {
        if (!c.observedText || !cited.some(function(entry) { return entry && observationText(entry).includes(c.observedText); })) issues.push("observedText must quote the cited observation");
      }
      var actions = c.actionRefs.map(function(id) { return (trace || []).find(function(entry) { return entry.id === id; }); });
      if (new Set(c.actionRefs).size !== c.actionRefs.length) issues.push("actionRefs must cite distinct journal actions");
      // Any successful step of the journal may be cited (a navigation loaded the page a display check is about); a business
      // action needs a successful interaction.
      if (actions.some(function(entry) { return !entry || entry.failed; })) issues.push("claimed action is absent or failed in the journal");
      if (/\b(?:click|clicked|borrow|emprunt\w*|submit|send|refus\w*|annul\w*|download|created|deleted)\b/i.test(c.check + " " + c.evidence) &&
          !actions.some(function(entry) { return entry && !entry.failed && INTERACTION_TOOLS.test(entry.tool); })) issues.push("cite actionRefs for the claimed business action");
      var errors = (network || []).filter(function(entry) { return entry.failed && c.actionRefs.indexOf(entry.action) >= 0; });
      var unexpected = errors.filter(function(entry) { return !refusalExpected(entry, c); });
      if (unexpected.length) issues.push("the cited action received a Flow/network error: " + unexpected.map(errorCodeOf).join(", "));
      // The refusal the request expects is stated for the model when it did not (the code its action received).
      var expected = errors.filter(function(entry) { return unexpected.indexOf(entry) < 0; });
      var modelStated = c.expectedErrorCode.length > 0;
      if (!modelStated && expected.length && !unexpected.length) {
        c.expectedErrorCode = errorCodeOf(expected[0]);
        c.evidence = (c.evidence ? c.evidence + " " : "") + "[expected refusal: Flow error " + c.expectedErrorCode + " received by " +
          expected[0].action + " (" + expected[0].id + ")]";
      }
      var refusals = errors.concat(cited.filter(function(entry) { return entry && entry.failed; }));
      if (c.expectedErrorCode && !refusals.some(function(entry) { return errorCodeOf(entry) === c.expectedErrorCode; })) issues.push("expectedErrorCode was not observed in the cited network evidence");
      if (modelStated && !expected.length && !expectsRefusal(c.check) && !walkExpectsRefusal) issues.push("the requested check does not expect a refusal; its text cannot be replaced by the verifier");
    }
    if (c.status === "passed" && (!c.evidence || issues.length)) {
      c.status = "not_checked";
      downgraded.push(c.id || c.check);
      c.evidence = "Proof incomplete. " + issues.join("; ") + (c.evidence ? " Claimed evidence: " + c.evidence : "");
    }
  });
  // A failed check or a blocking defect never yields a passed verdict.
  if (report.verdict === "passed" && (report.checks.some(function (c) { return c.status !== "passed"; }) ||
    report.visualDefects.some(function (d) { return d.severity === "blocking"; }))) {
    report.verdict = report.checks.some(function (c) { return c.status === "failed"; }) ? "failed" : "partial";
  }
  if (downgraded.length) report.summary = "Proof incomplete for " + downgraded.join(", ") +
    ". These outcomes are not verified." + (report.summary ? " Unverified agent summary: " + report.summary : "");
  return report;
}

function missingBusinessActions(config, trace) {
  var requested = (config.paths || []).map(function (p) { return str(p.steps || p); }).join(" ");
  var kinds = [
    {name: "send", pattern: /\b(?:send|submit|envoyer|envoi|soumettre)\b/i},
    {name: "refuse", pattern: /\b(?:refuse|reject|refuser|refus)\b/i},
    {name: "cancel", pattern: /\b(?:cancel|annuler|annulation)\b/i},
    {name: "download", pattern: /\b(?:download|télécharger|téléchargement|telecharger)\b/i}
  ];
  return kinds.filter(function (kind) {
    return kind.pattern.test(requested) && !trace.some(function (entry) {
      if (entry.failed) return false;
      if (kind.name === "download") return entry.tool === "download";
      return /^(click|press)$/.test(entry.tool) && kind.pattern.test(str(entry.args && entry.args.target));
    });
  }).map(function (kind) { return kind.name; });
}

// ---------------------------------------------------------------------------------------------------------------
// Loop

// Passive subresources: what the page shows or decorates itself with, never what it needs to open or an application
// needs to start. A static page whose favicon.ico answered 404 was stopped as APPLICATION_ROUTE_FAILED before its
// verification (the browser logs every failed load as a console error, and a console error failed the route). Their
// failures are notes (the console messages, the failed requests of autoDefects); the main document, the scripts, the
// API calls and the page errors still fail the route.
var PASSIVE_RESOURCE_TYPES = /^(image|media|font|manifest|texttrack|stylesheet|subframe)$/;
// Asked by the browser or the developer tools, whatever the type reported for them.
var PASSIVE_RESOURCE_URL = /(?:\/favicon\.ico|\.map)$/i;
// By extension, when the browser reported no type (or "other", as for an icon of a link rel="icon").
var PASSIVE_RESOURCE_EXTENSION = /\.(?:png|jpe?g|gif|svg|webp|avif|ico|bmp|woff2?|ttf|otf|eot|mp3|mp4|webm|ogg|wav|vtt|webmanifest)$/i;
var RESOURCE_TYPES_LIMIT = 500;
// Angular's development-mode check (NG0100 ExpressionChangedAfterItHasBeenCheckedError) runs only in the dev viewer, after
// the page has rendered; a production build never makes it. A dashboard opened by the sign-in form raised it and the walk
// stopped as APPLICATION_ROUTE_FAILED after 3 model calls, nothing verified (verifier measurement 08/12): it is a note of
// the console and an autoDefect for the agent to fix, never a route failure.
var DEV_MODE_CHECK = /\bNG0100\b|ExpressionChangedAfterItHasBeenChecked/;
var DEV_MODE_NOTE = " [Angular development-mode check, absent from a production build: a note, not a route failure]";

function noteDevModeCheck(state, text) {
  var key = cut(String(text), 300);
  if (state.devModeChecks.indexOf(key) < 0 && state.devModeChecks.length < 10) {
    state.devModeChecks.push(key);
  }
}

function resourceKey(url) {
  return String(url || "").replace(/[?#].*$/, "");
}

// The type of each request by its address, for the console messages of failed loads (they carry the address only).
function noteResourceType(state, request) {
  try {
    var type = typeof request.resourceType === "function" ? String(request.resourceType() || "") : "";
    if (type === "document" && typeof request.frame === "function") {
      var frame = request.frame();
      if (frame && typeof frame.parentFrame === "function" && frame.parentFrame()) {
        type = "subframe";
      }
    }
    var key = resourceKey(typeof request.url === "function" ? request.url() : "");
    if (!type.length || !key.length) {
      return;
    }
    state.resourceTypes.delete(key);
    state.resourceTypes.set(key, type);
    if (state.resourceTypes.size > RESOURCE_TYPES_LIMIT) {
      state.resourceTypes.delete(state.resourceTypes.keys().next().value);
    }
  } catch (_noRequestDetails) {}
}

// The address of a console message that reports a failed load ("Failed to load resource: ..."), else "".
function failedLoadUrl(message, text) {
  if (!/^Failed to load resource\b/i.test(text)) {
    return "";
  }
  try {
    var location = typeof message.location === "function" ? message.location() : null;
    return location && location.url ? String(location.url) : "";
  } catch (_noLocation) {
    return "";
  }
}

function isPassiveResource(state, url) {
  var key = resourceKey(url);
  if (!key.length) {
    return false;
  }
  if (PASSIVE_RESOURCE_URL.test(key)) {
    return true;
  }
  var type = state.resourceTypes ? state.resourceTypes.get(key) || "" : "";
  if (type.length && type !== "other") {
    return PASSIVE_RESOURCE_TYPES.test(type);
  }
  return PASSIVE_RESOURCE_EXTENSION.test(key);
}

function noteFailedRequest(state, url, why) {
  if (/favicon\.ico|\.map(\?|$)|sockjs-node|\/ws(\?|$)/.test(String(url)) || state.failedRequests.length >= 20) {
    return;
  }
  var short = String(url).replace(/[?#].*$/, "");
  if (!state.failedRequests.some(function (f) { return f.url === short && f.why === why; })) {
    state.failedRequests.push({ url: short, why: why });
  }
}

// The defects of the page now on screen, once per kind, text and URL.
async function recordAutoDefects(state) {
  var found = [];
  try {
    found = await state.page.evaluate(autoScan);
  } catch (_scanFailed) {
    return;
  }
  var url = String(state.page.url()).replace(/[?#].*$/, "");
  (Array.isArray(found) ? found : []).forEach(function (d) {
    var key = d.kind + "|" + d.description + "|" + url;
    if (state.autoDefects.length < 30 && !state.autoDefects.some(function (x) { return x.key === key; })) {
      state.autoDefects.push({ key: key, kind: d.kind, description: d.description, location: d.location + " on " + url });
    }
  });
}

// autoDefects of the report: the page scans, then the console errors and the failed requests of the run.
function autoDefectsOf(state) {
  var list = state.autoDefects.map(function (d) { return { kind: d.kind, description: d.description, location: d.location }; });
  var errors = [];
  (state.runtimeErrors || []).forEach(function (e) {
    var text = cut(String(e), 300);
    if (errors.indexOf(text) < 0) {
      errors.push(text);
    }
  });
  errors.slice(0, 10).forEach(function (text) {
    list.push({ kind: "console-error", description: text, location: "browser console" });
  });
  (state.devModeChecks || []).forEach(function (text) {
    list.push({ kind: "console-error", description: "Angular development-mode check only (absent from a production build; the walk went on): " + text,
      location: "browser console" });
  });
  (state.failedRequests || []).slice(0, 10).forEach(function (f) {
    list.push({ kind: "failed-request", description: f.why + ": " + f.url, location: f.url });
  });
  return list;
}

async function run(rawConfig, deps) {
  var config = normalizeConfig(rawConfig);
  var started = Date.now();
  // deps.now (tests) moves the gateway's clock only; the loop keeps the real time.
  config.now = typeof deps.now === "function" ? deps.now : Date.now;
  config.deadlineAt = config.now() + config.timeBudgetMs + GATEWAY_GRACE_MS;
  var key = str(deps.key);
  if (!key.length) {
    throw new Error("No gateway key.");
  }
  fs.mkdirSync(config.outDir, { recursive: true });
  // The conversation's model gave way to the fallback model: one line of activity, seen by the calling agent and in Tigo.
  config.onFallback = function (fallback) {
    logActivity(config, { id: "M1", at: Date.now(), turn: 0, text: "The model " + fallback.from + " failed (" + cut(fallback.reason, 140) +
      "): the verification goes on with " + fallback.to + "." });
  };
  // The finishing pass: the pages by their address at two widths, a scan and one vision call per page (design_review.cjs).
  if (config.mode === "design") {
    return require("./design_review.cjs").runDesign(config, deps, {
      createGateway: createGateway, openBrowser: openBrowser, restoreViewport: restoreViewport, settle: settle, sleep: sleep,
      shortError: shortError, parseArgs: parseArgs, logActivity: logActivity
    });
  }
  var gateway = createGateway(config, key, acceptedReasoning(deps.fetch || fetch));
  var browserState = await openBrowser(config, deps.playwright);
  try {
  var state = { page: browserState.page, screenshots: [], runtimeErrors: [], consoleMessages: [], network: [], networkTasks: [], requests: new WeakMap(),
    resourceTypes: new Map(), autoDefects: [], failedRequests: [], devModeChecks: [] };
  // Every request that failed or answered an error status, whatever its kind (an image, a script, an API call).
  if (typeof state.page.on === "function") state.page.on("requestfailed", function (request) {
    noteFailedRequest(state, request.url(), (request.failure && request.failure() && request.failure().errorText) || "failed");
  });
  if (typeof state.page.on === "function") state.page.on("request", function(request) {
    state.requests.set(request, state.activeActionId || "");
    noteResourceType(state, request);
  });
  if (typeof state.page.on === "function") state.page.on("response", function(response) {
    if (response.status() >= 400) {
      noteFailedRequest(state, response.url(), "HTTP " + response.status());
    }
    var request = typeof response.request === "function" ? response.request() : null;
    var action = request && state.requests.has(request) ? state.requests.get(request) : state.activeActionId || state.lastActionId || "";
    var task = (async function() {
      try {
        var url = new URL(response.url());
        if (url.origin !== new URL(config.url).origin || !/\/projects\/|\.json(?:$|\/)/.test(url.pathname) || state.network.length >= 100) return;
        var data = await response.json(), error = data && (data.error || data.document && data.document.error);
        var fact = {id: "N" + (state.network.length + 1), action: action, url: url.pathname, status: response.status(),
          failed: response.status() >= 400 || !!error, errorCode: error ? String(error.code || "FLOW_ERROR") : "", message: error ? cut(String(error.message || ""), 1200) : "HTTP " + response.status()};
        state.network.push(fact);
        logActivity(config, {id: fact.id, action: action, at: Date.now(), turn: turns || 0, text: "Network " + fact.url + ": " + (fact.errorCode || fact.message)});
      } catch (_nonJsonResponse) {}
    })();
    state.networkTasks.push(task);
  });
  if (typeof state.page.on === "function") state.page.on("pageerror", function (error) {
    var text = cut(shortError(error), 1500);
    if (DEV_MODE_CHECK.test(text)) {
      noteDevModeCheck(state, text);
      state.consoleMessages.push({ type: "error", text: text + DEV_MODE_NOTE });
      if (state.consoleMessages.length > 50) state.consoleMessages.shift();
      return;
    }
    state.runtimeErrors.push(text);
  });
  if (typeof state.page.on === "function") state.page.on("console", function (message) {
    var type = message.type();
    if (type !== "warning" && type !== "warn" && type !== "error") return;
    var text = String(message.text());
    // A failed load names no address in its text: the address is added, and a passive subresource's failure stays a note.
    var loadUrl = failedLoadUrl(message, text);
    var passive = type === "error" && loadUrl.length > 0 && isPassiveResource(state, loadUrl);
    var devCheck = type === "error" && DEV_MODE_CHECK.test(text);
    var entry = {type: type, text: cut(text, 1500) + (loadUrl.length && text.indexOf(loadUrl) < 0 ? " (" + cut(resourceKey(loadUrl), 300) + ")" : "") +
      (passive ? " [subresource: a note, not a route failure]" : "") + (devCheck ? DEV_MODE_NOTE : "")};
    state.consoleMessages.push(entry);
    if (state.consoleMessages.length > 50) state.consoleMessages.shift();
    if (passive) return;
    if (devCheck) {
      noteDevModeCheck(state, text);
      return;
    }
    if (type === "error" || /stopped at action/i.test(entry.text)) {
      state.runtimeErrors.push(entry.text);
      if (state.runtimeErrors.length > 50) state.runtimeErrors.shift();
    }
  });
  var pendingFailures = {};
  var tools = createTools(state, config);
  var messages = [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: buildTask(config) }
  ];
  var trace = [];
  var report = null;
  var turns = 0;
  var nudged = false;
  var finishTurns = 0;
  var forcing = false;
  var stopReason = "";
  var lastThought = "";

  // What the walk collected so far, as a partial report: the requested checks not_checked, the steps done in the summary,
  // the screenshots and the defects the script found. The time budget, the watchdog (deps.onPartial) and a gateway
  // failure after the first turn end the run with it instead of an error that would lose the walk.
  function partialReport(note, reason) {
    var partial = normalizeReport({ verdict: "partial", summary: note + stepsDigest(trace, lastThought), checks: [] }, config, state.screenshots, pendingFailures);
    partial.checks.forEach(function (c) {
      if (c.evidence === "No evidence returned for this requested check.") {
        c.evidence = "Not reported: the verification was cut before its report (see summary).";
      }
    });
    partial.partial = true;
    partial.partialReason = reason;
    return partial;
  }
  if (typeof deps.onPartial === "function") {
    deps.onPartial(function (note) {
      return buildResult(partialReport(note + " (turn " + turns + "). " + PARTIAL_NOTE,
        "time budget: stopped " + Math.round(WATCHDOG_GRACE_MS / 1000) + " s after the budget, before the report"), "time budget");
    });
  }

  // Load the application before spending a model call. A stopped gateway or a broken first render is a terminal
  // platform/application diagnostic, never a reason to explore a different Convertigo surface.
  if (config.url) {
    try { await tools.navigate({ url: config.url }); }
    catch (e) {
      pendingFailures.preflight = shortError(e);
      report = normalizeReport({ verdict: "partial", summary: shortError(e) }, config, state.screenshots, pendingFailures);
      stopReason = e.code || "application unavailable";
    }
  }
  while (!report) {
    var elapsed = Date.now() - started;
    // The last turns are kept for the report: the step, time or cost budget ends the walk a little before its limit.
    var overCost = config.maxCostUsd > 0 && gateway.spentCost() >= config.maxCostUsd * 0.85;
    var mustFinish = turns >= config.maxSteps - 1 || elapsed > config.timeBudgetMs - FINISH_RESERVE_MS || overCost;
    if (mustFinish && !forcing) {
      forcing = true;
      stopReason = turns >= config.maxSteps - 1 ? "step budget" : (overCost ? "cost budget" : "time budget");
      messages.push({ role: "user", content: "The " + stopReason + " is used up. Call finish now with what you have seen; mark what you could not check as not_checked." });
    }
    if (forcing && turns > config.maxSteps + 1) {
      break;
    }
    compactHistory(messages, config);
    var toolChoice = finishTurns > 0 ? { type: "function", "function": { name: "finish" } } : (forcing ? "required" : null);
    var body;
    try {
      body = await gateway.complete(wireMessages(messages), toolChoice ? { toolChoice: toolChoice } : null);
    } catch (e) {
      // A refused key or model at the first turn stays an error; later, the walk done so far is the report.
      if (e.code !== "TIME_BUDGET" && turns === 0) {
        throw e;
      }
      var seconds = Math.round((Date.now() - started) / 1000);
      stopReason = e.code === "TIME_BUDGET" ? "time budget" : "gateway error";
      report = partialReport(e.code === "TIME_BUDGET"
        ? "Cut by the time budget (" + Math.round(config.timeBudgetMs / 1000) + " s): the verifier was stopped after " + seconds +
          " s while it waited for the model (turn " + (turns + 1) + "), before it sent its report. " + PARTIAL_NOTE
        : "Stopped after " + seconds + " s by a model gateway error at turn " + (turns + 1) + ": " + shortError(e) + " " + PARTIAL_NOTE,
        e.code === "TIME_BUDGET" ? "time budget: the model did not answer before the budget ran out" : "gateway error: " + shortError(e));
      break;
    }
    turns++;
    var choice = (body.choices && body.choices[0]) || {};
    var message = choice.message || {};
    var calls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
    var assistant = { role: "assistant", content: typeof message.content === "string" ? message.content : "" };
    logThought(config, turns, message);
    var thought = messageThought(message);
    if (thought.text.length) {
      lastThought = thought.text;
    }
    if (calls.length) {
      assistant.tool_calls = calls.map(function (c) {
        return { id: c.id, type: "function", "function": { name: c["function"].name, arguments: c["function"].arguments || "{}" } };
      });
    }
    messages.push(assistant);
    if (!calls.length) {
      if (!nudged) {
        nudged = true;
        messages.push({ role: "user", content: "Continue with the tools, and end with the finish tool." });
        continue;
      }
      // A second answer without a tool: the walk is over, the report is what is missing. A verifier that had walked
      // its paths for 47 turns stopped here with an empty report (usage tests 29/10): finish is now required, twice at
      // most.
      if (finishTurns < 2) {
        finishTurns++;
        messages.push({ role: "user", content: "You stopped without the finish tool. Call finish now with what you have seen; mark what you could not check as not_checked." });
        continue;
      }
      report = normalizeReport({ verdict: "partial", summary: str(assistant.content) || "The verification agent stopped without a report.", checks: [] }, config, state.screenshots);
      stopReason = stopReason || "no report";
      break;
    }
    for (var i = 0; i < calls.length; i++) {
      var call = calls[i];
      var name = call["function"] && call["function"].name;
      var args = parseArgs(call["function"] && call["function"].arguments);
      var callStarted = Date.now();
      var outcome;
      if (name === "finish" && args) {
        var evidenceTimer;
        var networkComplete = await Promise.race([Promise.allSettled(state.networkTasks).then(function() { return true; }),
          new Promise(function(resolve) { evidenceTimer = setTimeout(function() { resolve(false); }, 1500); })]);
        clearTimeout(evidenceTimer);
        if (!networkComplete) pendingFailures.network = "Network evidence is incomplete: a response body did not finish inside the evidence deadline.";
        if (state.runtimeErrors.length) pendingFailures.runtime = "Application runtime error: " + state.runtimeErrors.join("; ");
        var missing = missingBusinessActions(config, trace);
        if (missing.length) pendingFailures.business = "Business path incomplete: no successful action observed for " + missing.join(", ") + ". Use the requested controls, including confirmation, and verify their outcome.";
        report = normalizeReport(args, config, state.screenshots, pendingFailures, trace, state.network);
        report.network = state.network;
        outcome = { text: "Report received." };
      } else if (!args) {
        outcome = { text: name === "finish" && choice.finish_reason === "length"
          ? "Error: the report was cut at the answer limit. Call finish again with shorter evidence."
          : "Error: the arguments are not valid JSON." };
      } else if (!Object.prototype.hasOwnProperty.call(tools, name)) {
        outcome = { text: "Error: unknown tool " + name + "." };
      } else {
        try {
          state.activeActionId = "A" + (trace.length + 1);
          state.lastActionId = state.activeActionId;
          outcome = await tools[name](args);
          delete pendingFailures[name + JSON.stringify(args)];
        } catch (e) {
          // A reload loop is the verifier's, not a failed action of the application. A failed step weighs only on the
          // checks it concerns (normalizeReport): it keeps its journal id and arguments.
          if (e.code !== "RELOAD_LOOP") {
            pendingFailures[name + JSON.stringify(args)] = { id: state.activeActionId, tool: name, args: args, message: name + ": " + shortError(e) };
          }
          outcome = { text: "Error: " + shortError(e) };
          if (/^(VIEWER_STOPPED|APPLICATION_ROUTE_FAILED|APPLICATION_BOUNDARY|RELOAD_LOOP)$/.test(e.code || "")) {
            report = normalizeReport({ verdict: "partial", summary: shortError(e) }, config, state.screenshots, pendingFailures);
            stopReason = e.code;
          }
        }
      }
      var observationId = "A" + (trace.length + 1);
      state.activeActionId = "";
      trace.push({ id: observationId, turn: turns, tool: name, args: summarizeArgs(args), failed: /^Error:/.test(outcome.text), ms: Date.now() - callStarted, result: cut(outcome.text, 1200) });
      // The whole text the model saw, for its quotes (report.json keeps the 1200 first characters): a quote from the end of
      // a long page text could not be found in the cut one.
      Object.defineProperty(trace[trace.length - 1], "observed", { value: cut(outcome.text, OBSERVED_LIMIT), enumerable: false });
      logActivity(config, { id: observationId, at: Date.now(), turn: turns, text: activityText(name, args, outcome) });
      var progress = "\n[" + Math.round((Date.now() - started) / 1000) + " s of " + Math.round(config.timeBudgetMs / 1000) +
        " s, turn " + turns + " of " + config.maxSteps + "]";
      var networkText = state.network.filter(function(entry) { return entry.action === observationId; }).map(networkLine).join("\n");
      var toolMessage = { role: "tool", tool_call_id: call.id, content: "Observation " + observationId + "\n" + outcome.text + (networkText ? "\nNetwork:\n" + networkText : "") + progress };
      if (outcome.image) {
        toolMessage.content = [
          { type: "text", text: "Observation " + observationId + "\n" + outcome.text + progress },
          { type: "image_url", image_url: { url: "data:image/png;base64," + outcome.image } }
        ];
      } else if (outcome.snapshot) {
        toolMessage._snapshot = true;
      }
      messages.push(toolMessage);
      await recordAutoDefects(state);
      if (report) break;
    }
  }

  if (!report) {
    report = partialReport("The verification agent did not send a report within its budget. " + PARTIAL_NOTE, "no report within the budget");
  }
  return buildResult(report, stopReason || "finished");

  function buildResult(finalReport, reason) {
    var result = {
      report: Object.assign(finalReport, {consoleMessages: state.consoleMessages, autoDefects: autoDefectsOf(state)}),
      consoleMessages: state.consoleMessages,
      screenshots: state.screenshots.map(function (s) { return { name: s.name, file: s.file, url: s.url }; }),
      finalUrl: state.page.url(),
      startUrl: browserState.startUrl,
      turns: turns,
      toolCalls: trace.length,
      stopReason: reason,
      durationMs: Date.now() - started,
      usage: gateway.finalUsage(),
      modelFallback: gateway.modelFallback() || undefined,
      trace: trace
    };
    try {
      fs.writeFileSync(path.join(config.outDir, (config.outPrefix || "") + "report.json"), JSON.stringify(result, null, 2));
    } catch (_noReportFile) {}
    return result;
  }
  } finally {
    await restoreViewport(browserState);
  }
}

var PARTIAL_NOTE = "This is a partial report: the checks it did not report are not_checked; its last steps are below and " +
  "the full step trace is in reportFile. Verify only what is still open, in a new call with fewer paths or a larger timeBudgetSec.";

// The last steps of the walk for a partial report, one short line each, and what the verifier last said it was doing.
function stepsDigest(trace, lastThought) {
  var steps = (trace || []).filter(function (t) { return t && t.tool !== "finish"; });
  if (!steps.length && !str(lastThought).length) {
    return "\nNo browser step was done.";
  }
  var shown = steps.slice(-DIGEST_STEPS);
  var lines = shown.map(function (t) {
    var a = t.args || {};
    var target = str(a.target || a.url || a.name || a.text || a.key || a.to || a.expression);
    var result = str(t.result).replace(/\s+/g, " ");
    return t.id + " " + (t.failed ? "FAILED " : "") + t.tool + (target ? " " + cut(target, 60) : "") + (result ? ": " + cut(result, 140) : "");
  });
  var head = steps.length > shown.length ? "\nLast " + shown.length + " of " + steps.length + " steps:" : (steps.length ? "\nSteps:" : "");
  return head + (lines.length ? "\n" + lines.join("\n") : "") + (str(lastThought).length ? "\nLast said: " + cut(str(lastThought).replace(/\s+/g, " "), 300) : "");
}

// The watchdog's answer: the partial report of the run when it can still be built, else the error it always gave.
function watchdogOutput(partial, budgetMs) {
  var note = "Cut by the time budget (" + Math.round(budgetMs / 1000) + " s): the verifier was stopped " + Math.round(WATCHDOG_GRACE_MS / 1000) +
    " s after its budget, before it sent its report";
  if (typeof partial === "function") {
    try {
      var output = partial(note);
      if (output && output.report) {
        output.ok = true;
        return output;
      }
    } catch (_noPartial) {}
  }
  return { ok: false, error: "The verification agent was stopped after its time budget and " + Math.round(WATCHDOG_GRACE_MS / 1000) + " s more." };
}

// One line per step in activity.jsonl: the calling agent sees it while the run goes on, and Tigo shows it in the block of
// the sub-agent.
function activityText(name, args, outcome) {
  args = args || {};
  var target = str(args.target || args.url || args.name || args.text || args.key || args.to || args.expression);
  var failed = /^Error:/.test(str(outcome && outcome.text));
  return (failed ? "! " : "") + name + (target ? " " + cut(target, 80) : "") + (failed ? " — " + cut(str(outcome.text).substring(7), 100) : "");
}

// What the model says it is doing at a turn (its text beside the tool calls) and its reasoning when the gateway returns
// one (reasoning_content, reasoning, or thinking parts of a content array), as one activity line of kind "thought": Tigo
// shows the latest one live, like the main agent's reasoning, and the calling agent sees its text in a running answer.
function messageThought(message) {
  var text = "";
  var reasoning = [];
  var partText = function (value) {
    if (typeof value === "string") {
      return value;
    }
    return Array.isArray(value) ? value.map(function (p) { return p && typeof p.text === "string" ? p.text : (typeof p === "string" ? p : ""); }).join("") : "";
  };
  if (typeof message.content === "string") {
    text = message.content;
  } else if (Array.isArray(message.content)) {
    message.content.forEach(function (part) {
      if (part && part.type === "text" && typeof part.text === "string") {
        text += part.text;
      } else if (part && part.type === "thinking") {
        reasoning.push(partText(part.thinking));
      }
    });
  }
  ["reasoning_content", "reasoning", "thinking"].forEach(function (key) {
    if (typeof message[key] === "string" && str(message[key]).length) {
      reasoning.push(message[key]);
    }
  });
  return { text: str(text), reasoning: str(reasoning.join("\n\n")) };
}

function logThought(config, turn, message) {
  var thought = messageThought(message || {});
  if (!thought.text.length && !thought.reasoning.length) {
    return;
  }
  var entry = { id: "T" + turn, kind: "thought", at: Date.now(), turn: turn, text: cut(thought.text || thought.reasoning, 600) };
  if (thought.reasoning.length) {
    entry.reasoning = cut(thought.reasoning, 1500);
  }
  logActivity(config, entry);
}

function logActivity(config, entry) {
  try {
    fs.appendFileSync(path.join(config.outDir, "activity.jsonl"), JSON.stringify(entry) + "\n");
  } catch (_noActivity) {}
}

function summarizeArgs(args) {
  if (!args) {
    return null;
  }
  var out = {};
  for (var k in args) {
    if (k === "checks" || k === "visualDefects" || k === "designSuggestions" || k === "summary") {
      continue;
    }
    out[k] = typeof args[k] === "string" ? cut(args[k], 120) : args[k];
  }
  return out;
}

function readStdin() {
  return new Promise(function (resolve, reject) {
    var chunks = [];
    process.stdin.on("data", function (c) { chunks.push(c); });
    process.stdin.on("end", function () { resolve(Buffer.concat(chunks).toString("utf8")); });
    process.stdin.on("error", reject);
  });
}

// The MCP tool returns before the agent ends; the agent releases the browser lock itself, and a watchdog makes sure it
// ends even if the browser or the gateway hangs. The first answer wins.
var finished = false;
function finish(output, lockFile) {
  if (finished) {
    return;
  }
  finished = true;
  process.stdout.write(JSON.stringify(output) + "\n", function () {
    if (lockFile) {
      try {
        fs.unlinkSync(lockFile);
      } catch (_noLock) {}
    }
    // The CDP connection stays open on purpose (closing it could close the Studio browser): exit instead.
    process.exit(0);
  });
}

async function main() {
  var key = process.env.CONVERTIGO_LLM_API_KEY || "";
  var output;
  var input = {};
  var partial = null;
  try {
    input = JSON.parse(await readStdin() || "{}");
    var budget = clampInt(input.timeBudgetMs, DEFAULTS.timeBudgetMs, 30000, 900000);
    setTimeout(function () {
      finish(watchdogOutput(partial, budget), str(input.lockFile));
    }, budget + WATCHDOG_GRACE_MS).unref();
    var playwright = require(str(input.playwrightModule) || "playwright-core");
    output = await run(input, { key: key, playwright: playwright, fetch: fetch, onPartial: function (fn) { partial = fn; } });
    output.ok = true;
  } catch (e) {
    output = { ok: false, error: redact(shortError(e), key) };
  }
  finish(output, str(input.lockFile));
}

module.exports = {
  normalizeConfig: normalizeConfig,
  buildTask: buildTask,
  createGateway: createGateway,
  requestTimeoutMs: requestTimeoutMs,
  stepsDigest: stepsDigest,
  recoverCitation: recoverCitation,
  watchdogOutput: watchdogOutput,
  normalizeReport: normalizeReport,
  networkLine: networkLine,
  refusesReasoning: refusesReasoning,
  acceptedReasoning: acceptedReasoning,
  compactHistory: compactHistory,
  layoutScan: layoutScan,
  autoScan: autoScan,
  autoDefectsOf: autoDefectsOf,
  createTools: createTools,
  locate: locate,
  run: run,
  TOOLS: TOOLS,
  SYSTEM_PROMPT: SYSTEM_PROMPT,
  messageThought: messageThought
};

if (require.main === module) {
  main();
}

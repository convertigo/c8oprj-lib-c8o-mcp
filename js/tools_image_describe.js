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

/*
 * image-describe: a vision model of the Convertigo LLM gateway (OpenAI-compatible LiteLLM) describes an
 * image for an agent that cannot see one, such as GLM 5.3 ("Image input is not enabled for this model").
 * The gateway key stays server side: the global symbol agentbridge.gateway.apikey.secret when set, else the
 * workspace key file used by lib_ConvertigoAgentBridge (<user workspace>/agents/convertigo/llm-api-key, first line),
 * else CONVERTIGO_LLM_API_KEY (C8O.tigoServerGatewayKey). It is never
 * returned, logged or echoed in an error. Every call returns its usage (model, tokens, gateway cost) so
 * that the Agent Bridge can add it to the conversation usage per model.
 * The model: the call's, else the conversation's when it reads images and the key may use it (the Agent Bridge publishes
 * it, js/conversation_model.js; params.conversationModel), else DEFAULT_MODEL. A model taken from the conversation that
 * the gateway refuses or fails on gives way to DEFAULT_MODEL once, within the call budget (modelFallback in the answer).
 * The gateway and the model follow js/gateway_models.js (contract "Per-model gateway settings" with
 * lib_ConvertigoAgentBridge) when the host gives its context (javaHost().gateway): agentbridge.gateway.url, then the
 * names above kept only when that gateway lists them, the global symbol agentbridge.gateway.vision_model (a model, or off)
 * and agentbridge.gateway.default_model when it reads images; off or no model: an error side_model_off or
 * side_model_unavailable before any model call. A model our tables do not know gets no reasoning_effort there unless a
 * level is known to work, none with a reasoning: false setting. Any 400 or 422 answer to a request that carried
 * reasoning_effort is asked again once without it. Messages name the host of the gateway used.
 * The Agent Bridge also loads this file on its own (new Function("C8O", text)({}), then run(params, host) with params.model
 * and a host whose post rewrites the prefix GATEWAY_URL to its configured gateway): without host.gateway the rules of
 * before apply and api.GATEWAY_URL stays the default address. Its host may give reasoningAllowed(model) -> boolean to keep
 * reasoning_effort from a model (a reasoning: false setting, a model none of the tables knows), and gatewayUrl() -> the
 * address it calls, which the request and the messages then use.
 */
if (typeof C8O === "undefined") { var C8O = {}; }
if (typeof include === "function") {
  include("js/conversation_model.js");
  try { include("js/gateway_models.js"); } catch (_noGatewayModels) {}
  include("js/user_key_server_policy.js");
}
C8O.imageDescribe = C8O.imageDescribe || {};

(function (api) {
  var GATEWAY_URL = "https://llm.convertigo.com/v1";
  var DEFAULT_MODEL = "mistral/mistral-large-4";
  var KEY_ENV = "CONVERTIGO_LLM_API_KEY";
  var MAX_IMAGE_BYTES = 10 * 1024 * 1024;
  var DEFAULT_MAX_TOKENS = 2000;
  var DEFAULT_REASONING = "none";
  // The whole call (both gateway requests included) ends within CALL_DEADLINE_MS: agents give up on a tool call
  // at 60 s, so a slower answer would be lost anyway and the agent would only see a timeout. The second request
  // (without reasoning_effort) is sent only when at least RETRY_MIN_MS of that budget is left.
  var CALL_DEADLINE_MS = 45000;
  var RETRY_MIN_MS = 5000;
  var DEFAULT_QUESTION = "Describe this screenshot for a developer who cannot see it: the visible text, the layout, " +
    "the colors, and anything that looks broken (overlapping, cut off, misaligned, empty, unreadable or error states).";
  var SYSTEM_PROMPT = "You describe images for a software agent that cannot see them. Answer the question about the image " +
    "precisely and factually. Quote visible text exactly. Give positions (top, left, inside the card, ...), sizes relative " +
    "to each other and colors when they matter. Report visual defects plainly. Say what you cannot read or are unsure of " +
    "instead of guessing. No preamble.";

  // GATEWAY_URL stays the default address: the Agent Bridge rewrites this prefix to its configured gateway.
  api.GATEWAY_URL = GATEWAY_URL;
  api.DEFAULT_MODEL = DEFAULT_MODEL;

  // The gateway this engine calls: agentbridge.gateway.url when valid (js/gateway_models.js), else GATEWAY_URL.
  api.gatewayUrl = function () {
    try {
      if (C8O.gatewayModels && typeof C8O.gatewayModels.gatewayUrl === "function") {
        return C8O.gatewayModels.gatewayUrl();
      }
    } catch (_noSymbol) {}
    return GATEWAY_URL;
  };
  api.MAX_IMAGE_BYTES = MAX_IMAGE_BYTES;
  api.CALL_DEADLINE_MS = CALL_DEADLINE_MS;
  api.RETRY_MIN_MS = RETRY_MIN_MS;

  function str(value) {
    return value == null ? "" : String(value).trim();
  }

  function byteAt(bytes, index) {
    return Number(bytes[index]) & 0xff;
  }

  // The content decides the type, never the file name: anything else than a PNG, JPEG or WebP image is refused.
  api.detectMimeType = function (bytes) {
    var length = bytes ? Number(bytes.length) : 0;
    if (length >= 8 && byteAt(bytes, 0) === 0x89 && byteAt(bytes, 1) === 0x50 && byteAt(bytes, 2) === 0x4e &&
      byteAt(bytes, 3) === 0x47 && byteAt(bytes, 4) === 0x0d && byteAt(bytes, 5) === 0x0a && byteAt(bytes, 6) === 0x1a &&
      byteAt(bytes, 7) === 0x0a) {
      return "image/png";
    }
    if (length >= 3 && byteAt(bytes, 0) === 0xff && byteAt(bytes, 1) === 0xd8 && byteAt(bytes, 2) === 0xff) {
      return "image/jpeg";
    }
    if (length >= 12 && byteAt(bytes, 0) === 0x52 && byteAt(bytes, 1) === 0x49 && byteAt(bytes, 2) === 0x46 &&
      byteAt(bytes, 3) === 0x46 && byteAt(bytes, 8) === 0x57 && byteAt(bytes, 9) === 0x45 && byteAt(bytes, 10) === 0x42 &&
      byteAt(bytes, 11) === 0x50) {
      return "image/webp";
    }
    return "";
  };

  // Raw base64 or a data URL; whitespace is ignored.
  api.stripBase64 = function (text) {
    var value = str(text);
    var match = /^data:[^;,]*(?:;[^,]*)?,/i.exec(value);
    if (match) {
      value = value.substring(match[0].length);
    }
    value = value.replace(/\s+/g, "");
    if (!value.length || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(value)) {
      throw new Error("base64 must be a base64 image or a data:image/...;base64, URL.");
    }
    return value;
  };

  api.normalizeMaxTokens = function (value) {
    var parsed = parseInt(str(value), 10);
    if (isNaN(parsed)) {
      return DEFAULT_MAX_TOKENS;
    }
    return Math.max(200, Math.min(8000, parsed));
  };

  // Mistral Large 4 reasons by default: on a screenshot check it spent 1400 to 1900 reasoning tokens and 20 to 30 s
  // per call, and an agent-chosen maxTokens of 1500 left no answer at all. reasoning_effort "none" gave the same
  // finding in under 2 s for about 80 tokens, so it is the default; "high" stays available for a hard image.
  // Since then the gateway refuses "none" for Large 4 (see refusesReasoning): it gets its default effort.
  api.normalizeReasoning = function (value) {
    var text = str(value).toLowerCase();
    if (!text.length) {
      return DEFAULT_REASONING;
    }
    if (text !== "none" && text !== "high") {
      throw new Error("reasoning must be none or high.");
    }
    return text;
  };

  // The model of a call: the caller's (params.model), else the conversation's (params.conversationModel, the vision model
  // the Agent Bridge published, js/conversation_model.js), else DEFAULT_MODEL. Only the conversation's has a fallback:
  // DEFAULT_MODEL, when the gateway refuses it or fails on it. {model, fallbackModel}.
  // With a gateway context (ctx, js/gateway_models.js): the same order, each name kept only when the gateway lists it,
  // the global symbols of the vision model after; {off: true, code, message} when there is none.
  api.chooseModel = function (params, ctx) {
    var explicit = str(params && params.model);
    var gm = C8O.gatewayModels;
    if (ctx && gm) {
      var candidates = { explicit: [explicit], chain: [str(params && params.conversationModel), DEFAULT_MODEL] };
      var chosen = gm.resolveSideModel("vision", candidates, ctx);
      if (chosen.off) { return chosen; }
      // only a model taken from the conversation falls back
      var fromConversation = chosen.source === "builtin" && chosen.index === 0 && str(params && params.conversationModel).length > 0;
      return {
        model: chosen.model,
        fallbackModel: fromConversation ? gm.refusalFallback("vision", chosen.model, DEFAULT_MODEL, candidates, ctx) : "",
        source: chosen.source
      };
    }
    var conversation = explicit.length ? "" : str(params && params.conversationModel);
    return {
      model: explicit || conversation || DEFAULT_MODEL,
      fallbackModel: conversation.length && conversation !== DEFAULT_MODEL ? DEFAULT_MODEL : ""
    };
  };

  // The reasoning level the request of a model carries: as asked for a model our tables know or on our gateway; else
  // only a level known to work (js/gateway_models.js reasoningFor); never with a reasoning: false setting. A host of the
  // Agent Bridge may say reasoningAllowed(model).
  api.reasoningOf = function (model, level, ctx, host) {
    if (host && typeof host.reasoningAllowed === "function") {
      try {
        if (host.reasoningAllowed(model) === false) { return ""; }
      } catch (_noAnswer) {}
    }
    var gm = C8O.gatewayModels;
    if (!ctx || !gm) { return level; }
    return gm.reasoningFor(model, level, ctx, ctx.ours || gm.knownModel(model));
  };

  api.buildRequest = function (options) {
    var request = {
      model: options.model,
      max_tokens: options.maxTokens,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        {
          role: "user",
          content: [
            { type: "text", text: options.question },
            { type: "image_url", image_url: { url: "data:" + options.mimeType + ";base64," + options.base64 } }
          ]
        }
      ]
    };
    if (options.reasoning && !api.refusesReasoning(options.model, options.reasoning)) {
      request.reasoning_effort = options.reasoning;
    }
    return request;
  };

  // The reasoning levels a model of the gateway refuses: HTTP 400 "reasoning_effort none is not supported for this model"
  // for Mistral Large 4 (measured 08/12), then the same request again without it. Each call of image-describe and each
  // verifier run lost one request on it. Such a level is left out at once: the model reasons at its default, as after the
  // refusal. DeepSeek V4.1 Flash takes "none" and keeps it. Mistral 5 Flash and Nano take only low, high and max
  // (measured 18/12). Same list in node/browser_verify_agent.cjs.
  var REFUSED_REASONING = [
    { model: /(?:^|\/)mistral-large-4(?![0-9])/i, levels: ["none"] },
    { model: /(?:^|\/)mistral-5(?:-0)?-(?:flash|nano)(?:-\d{4})?$/i, levels: ["none", "minimal", "medium", "xhigh"] }
  ];
  api.refusesReasoning = function (model, level) {
    var m = str(model), l = str(level).toLowerCase();
    return l.length > 0 && REFUSED_REASONING.some(function (entry) { return entry.model.test(m) && entry.levels.indexOf(l) >= 0; });
  };

  function numberOrNull(value) {
    if (value === null || value === undefined || str(value) === "") {
      return null;
    }
    var parsed = Number(value);
    return isFinite(parsed) ? parsed : null;
  }

  function contentText(content) {
    if (typeof content === "string") {
      return content;
    }
    if (Array.isArray(content)) {
      var parts = [];
      for (var i = 0; i < content.length; i++) {
        if (content[i] && typeof content[i].text === "string") {
          parts.push(content[i].text);
        }
      }
      return parts.join("\n");
    }
    return "";
  }

  // usage.tool marks the result for the Agent Bridge, which sums these calls per model in the conversation usage;
  // callId (the gateway call id) lets it count a call once even when the agent echoes the result elsewhere.
  api.usageOf = function (body, requestedModel, costHeader, durationMs, callId) {
    var usage = (body && body.usage) || {};
    var inputTokens = Number(usage.prompt_tokens) || 0;
    var outputTokens = Number(usage.completion_tokens) || 0;
    var details = usage.completion_tokens_details || {};
    var promptDetails = usage.prompt_tokens_details || {};
    var cost = numberOrNull(costHeader);
    if (cost === null) {
      cost = numberOrNull(usage.cost);
    }
    return {
      tool: "image-describe",
      callId: str(callId) || str(body && body.id),
      model: str(body && body.model) || requestedModel,
      inputTokens: inputTokens,
      cachedTokens: Number(promptDetails.cached_tokens) || 0,
      outputTokens: outputTokens,
      reasoningTokens: Number(details.reasoning_tokens) || 0,
      totalTokens: Number(usage.total_tokens) || inputTokens + outputTokens,
      cost: cost,
      currency: cost === null ? "" : "USD",
      durationMs: durationMs
    };
  };

  api.redact = function (text, key) {
    var value = String(text == null ? "" : text);
    if (key && key.length >= 4) {
      value = value.split(key).join("[redacted]");
    }
    return value.replace(/\bsk-[A-Za-z0-9_\-.]{4,}/g, "sk-[redacted]");
  };

  // The message of a gateway error body, redacted.
  function gatewayMessage(bodyText, key) {
    var message = "";
    try {
      var parsed = JSON.parse(bodyText);
      var error = parsed && parsed.error;
      message = error && typeof error === "object" ? str(error.message) : str(error || parsed.detail);
    } catch (_notJson) {
      message = str(bodyText);
    }
    return api.redact(message, key);
  }

  // Who refused a request to the gateway: "rejected" (the key), "blocked" (the network in front of the gateway) or ""
  // (not a refusal), by the rule of the Agent Bridge (gatewayAccessVerdict). The gateway is LiteLLM: it refuses a key
  // with 401, and a model the key does not hold with 403, both with the JSON body {"error": {"message", "type", ...}}.
  // A proxy that decrypts HTTPS or a firewall in front of it answers 403 with its own page (HTML, empty or another
  // JSON), a proxy that asks for authentication 407: the key is not at fault then, and the page is not the gateway's.
  api.gatewayAccessVerdict = function (status, bodyText) {
    status = Number(status) || 0;
    if (status === 401) { return "rejected"; }
    if (status === 403) { return liteLlmErrorBody(bodyText) ? "rejected" : "blocked"; }
    if (status === 407) { return "blocked"; }
    return "";
  };

  // A LiteLLM error body: a JSON object whose error is an object with a message or a type.
  function liteLlmErrorBody(bodyText) {
    try {
      var parsed = JSON.parse(String(bodyText || ""));
      var error = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed.error : null;
      return !!error && typeof error === "object" && !Array.isArray(error) &&
        (typeof error.message === "string" || typeof error.type === "string");
    } catch (_notLiteLlmJson) {
      return false;
    }
  }

  // The status a proxy refused the tunnel (CONNECT) to the https gateway with, read from the message of the HTTP
  // client's failure, else 0: java.net.http says "Tunnel failed, got: 403", HttpURLConnection "Unable to tunnel through
  // proxy. Proxy returns "HTTP/1.1 403 Forbidden"", the Apache client "CONNECT refused by proxy: HTTP/1.1 403 Forbidden".
  api.tunnelRefusalStatus = function (message) {
    var text = String(message == null ? "" : message);
    var match = /Tunnel failed, got:?\s*([0-9]{3})/i.exec(text) ||
      /tunnel through proxy[^0-9]*HTTP\/[0-9.]+\s+([0-9]{3})/i.exec(text) ||
      /CONNECT refused by proxy:\s*HTTP\/[0-9.]+\s+([0-9]{3})/i.exec(text);
    return match ? Number(match[1]) : 0;
  };

  // The host of the gateway a call uses (GATEWAY_URL when none is given).
  function gatewayHost(url) {
    var match = /^https?:\/\/(\[[^\]]+\]|[^\/:?#@]+)/i.exec(str(url) || GATEWAY_URL);
    return match ? match[1].toLowerCase() : "llm.convertigo.com";
  }
  function gatewayName(url) {
    var host = gatewayHost(url);
    return (host === gatewayHost(GATEWAY_URL) ? "The Convertigo gateway " : "The LLM gateway ") + host;
  }

  // The network did not let the request through: the HTTP status and the gateway's host only, never the body (the
  // proxy's page), a header or the url.
  function blockedError(status, url) {
    var host = gatewayHost(url);
    var error = new Error(Number(status) === 407
      ? gatewayName(url) + " could not be reached through the network (HTTP 407: the proxy asks for " +
        "authentication), so the image was not described. The agent key was not checked. Check the proxy settings of " +
        "the Convertigo engine and that the proxy allows " + host + "."
      : gatewayName(url) + " could not be reached through the network (HTTP " + status + " from a proxy " +
        "or firewall, not from the gateway), so the image was not described. The agent key was not checked: do not " +
        "change it. Check that the proxy allows " + host + ".");
    error.gatewayBlocked = { status: Number(status) || 0, host: host };
    return error;
  }

  function gatewayError(status, bodyText, key, url) {
    if (api.gatewayAccessVerdict(status, bodyText) === "blocked") {
      return blockedError(status, url);
    }
    var message = gatewayMessage(bodyText, key);
    if (message.length > 600) {
      message = message.substring(0, 600) + "...";
    }
    var hint = api.gatewayAccessVerdict(status, bodyText) === "rejected"
      ? " Check the Convertigo agent key of this Studio (the same key Tigo uses)."
      : (/image input/i.test(message) ? (str(url).length && str(url).replace(/\/+$/, "") !== GATEWAY_URL
        ? " This model does not read images: set the global symbol agentbridge.gateway.vision_model to a model of " + gatewayHost(url) + " that reads images."
        : " This model does not read images: use another model, for example " + DEFAULT_MODEL + ".") : "");
    return new Error("The LLM gateway refused the image request (HTTP " + status + "): " + api.redact(message, key) + hint);
  }

  function deadlineError(model, elapsedMs, what) {
    return new Error("image-describe stopped after " + Math.round(elapsedMs / 1000) + " s: " + what +
      " Every call is bounded to " + Math.round(CALL_DEADLINE_MS / 1000) + " s (agents give up on a tool call at 60 s), " +
      "so nothing was described and no gateway answer will follow (model " + model + "). " +
      "Retry at most once with a smaller image (crop to one element, or a smaller viewport) or a narrower question, " +
      "or go on without the description.");
  }

  // host: readKey(), readImageFile(path) -> {bytes, path}, decodeBase64(text) -> bytes, encodeBase64(bytes) -> text,
  // post(url, key, bodyText, timeoutMs) -> {status, body, header(name)} (an error with timeout: true when timeoutMs
  // passed before the whole answer arrived), now() -> ms.
  api.run = function (params, host) {
    params = params || {};
    var pathText = str(params.path);
    var base64Text = str(params.base64);
    if ((pathText.length ? 1 : 0) + (base64Text.length ? 1 : 0) !== 1) {
      throw new Error("Give exactly one image: path (a PNG, JPEG or WebP file of the Studio workspace) or base64.");
    }
    var image = { source: pathText.length ? "file" : "base64" };
    var bytes;
    if (pathText.length) {
      var file = host.readImageFile(pathText);
      bytes = file.bytes;
      image.path = file.path;
    } else {
      bytes = host.decodeBase64(api.stripBase64(base64Text));
    }
    if (!bytes || !bytes.length) {
      throw new Error("The image is empty.");
    }
    if (bytes.length > MAX_IMAGE_BYTES) {
      throw new Error("The image is larger than 10 MB: take a smaller screenshot (one element, or a smaller viewport).");
    }
    image.mimeType = api.detectMimeType(bytes);
    image.bytes = Number(bytes.length);
    if (!image.mimeType) {
      throw new Error("Only PNG, JPEG and WebP images are supported.");
    }
    // the gateway context (js/gateway_models.js) when the host gives one: the engine's, not the Agent Bridge's
    var keyRead = null;
    var readKey = function () {
      if (keyRead === null) { keyRead = str(host.readKey()); }
      return keyRead;
    };
    var ctx = typeof host.gateway === "function" && C8O.gatewayModels ? host.gateway("vision", readKey) : null;
    // a host without the context (the Agent Bridge's) may name its gateway with gatewayUrl(); else GATEWAY_URL, which
    // that host's post rewrites
    var url = ctx ? ctx.url : GATEWAY_URL;
    if (!ctx && typeof host.gatewayUrl === "function") {
      try { url = str(host.gatewayUrl()).replace(/\/+$/, "") || GATEWAY_URL; } catch (_noUrl) { url = GATEWAY_URL; }
    }
    var chosen = api.chooseModel(params, ctx);
    if (chosen.off) {
      var offError = new Error(chosen.code + ": " + chosen.message);
      offError.code = chosen.code;
      throw offError;
    }
    var model = chosen.model;
    var question = str(params.question) || DEFAULT_QUESTION;
    var key = readKey();
    if (!key.length) {
      throw new Error("No Convertigo agent key in this Studio: set it from the Tigo assistant (the same key the agent uses), " +
        "or define " + KEY_ENV + " for the Studio process. On a server, set the global symbol agentbridge.gateway.apikey.secret.");
    }
    var request = api.buildRequest({
      model: model,
      question: question,
      mimeType: image.mimeType,
      base64: host.encodeBase64(bytes),
      maxTokens: api.normalizeMaxTokens(params.maxTokens),
      reasoning: api.reasoningOf(model, api.normalizeReasoning(params.reasoning), ctx, host)
    });
    var started = host.now();
    // params.budgetMs: a caller inside a longer tool call (nocode-form-preview-capture asking again) gives what is left
    // of it; never more than CALL_DEADLINE_MS. Not an input of the image-describe tool.
    var callBudgetMs = CALL_DEADLINE_MS;
    if (Number(params.budgetMs) > 0 && Number(params.budgetMs) < CALL_DEADLINE_MS) {
      callBudgetMs = Math.max(RETRY_MIN_MS, Number(params.budgetMs));
    }
    var deadline = started + callBudgetMs;
    var post = function (timeoutMs, which) {
      try {
        return host.post(url + "/chat/completions", key, JSON.stringify(request), timeoutMs);
      } catch (e) {
        var elapsed = host.now() - started;
        if ((e && e.timeout === true) || elapsed >= callBudgetMs) {
          throw deadlineError(model, Math.max(elapsed, timeoutMs), "the vision model did not answer the " + which + " in time.");
        }
        var tunnelStatus = api.tunnelRefusalStatus(e && e.message ? e.message : e);
        if (tunnelStatus > 0) {
          throw blockedError(tunnelStatus, url);
        }
        throw new Error("The LLM gateway could not be reached: " + api.redact(e && e.message ? e.message : e, key));
      }
    };
    var response = post(callBudgetMs, "request");
    // A model without that reasoning level refuses the request before any token is spent: ask again with its default,
    // within what is left of the call budget. Any 400 or 422: a server other than LiteLLM refuses the parameter without
    // naming it.
    if ((response.status === 400 || response.status === 422) && request.reasoning_effort) {
      var left = deadline - host.now();
      if (left < RETRY_MIN_MS) {
        throw deadlineError(model, callBudgetMs - left, "the gateway refused reasoning " + request.reasoning_effort +
          " for this model and too little time was left to ask again without it.");
      }
      delete request.reasoning_effort;
      response = post(left, "second request (sent without reasoning_effort after a refusal)");
    }

    // The conversation's model refused (a tier, a key or a team without it) or failed (5xx, 429): the default model once,
    // within what is left of the call budget, with a request buildRequest makes for it (its rules per model apply) and the
    // same messages.
    var modelFallback = null;
    // Not when the network refused the request: another model goes through the same proxy.
    if ((response.status < 200 || response.status >= 300) && chosen.fallbackModel.length && deadline - host.now() >= RETRY_MIN_MS &&
        api.gatewayAccessVerdict(response.status, response.body) !== "blocked") {
      modelFallback = { from: model, to: chosen.fallbackModel, reason: "HTTP " + response.status + ": " + gatewayMessage(response.body, key).substring(0, 240) };
      model = chosen.fallbackModel;
      var again = api.buildRequest({ model: model, question: question, mimeType: image.mimeType, base64: "", maxTokens: request.max_tokens,
        reasoning: api.reasoningOf(model, api.normalizeReasoning(params.reasoning), ctx, host) });
      again.messages = request.messages;
      request = again;
      response = post(deadline - host.now(), "request to " + model + " (" + modelFallback.from + " failed)");
      if ((response.status === 400 || response.status === 422) && request.reasoning_effort && deadline - host.now() >= RETRY_MIN_MS) {
        delete request.reasoning_effort;
        response = post(deadline - host.now(), "request to " + model + " without reasoning_effort");
      }
    }
    var durationMs = host.now() - started;
    if (response.status < 200 || response.status >= 300) {
      throw gatewayError(response.status, response.body, key, url);
    }
    var body;
    try {
      body = JSON.parse(response.body);
    } catch (_invalidBody) {
      throw new Error("The LLM gateway answered with an unreadable body (HTTP " + response.status + ").");
    }
    var choice = (body.choices && body.choices[0]) || {};
    var description = str(contentText(choice.message && choice.message.content));
    var result = {
      description: description,
      model: str(body.model) || model,
      reasoning: request.reasoning_effort || "model default",
      usage: api.usageOf(body, model, response.header("x-litellm-response-cost"), durationMs, response.header("x-litellm-call-id")),
      image: image
    };
    if (modelFallback) {
      result.modelFallback = modelFallback;
    }
    if (choice.finish_reason === "length") {
      result.truncated = true;
      result.warning = description.length
        ? "The answer was cut at maxTokens; raise maxTokens or ask a narrower question."
        : "The model spent maxTokens reasoning before answering; use reasoning none, or raise maxTokens.";
    } else if (!description.length) {
      result.warning = "The model returned no text.";
    }
    return result;
  };

  // Roots an image path may resolve into: the Studio user workspace (where the managed Playwright MCP writes
  // its screenshots, .playwright-mcp/) and the projects folder. A relative path is tried in that order.
  api.javaHost = function () {
    var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
    var File = java.io.File;
    var Files = java.nio.file.Files;
    var roots = [];
    [Engine.USER_WORKSPACE_PATH, Engine.PROJECTS_PATH, String(C8O.tigoAgentsDirectory(String(Engine.USER_WORKSPACE_PATH), File))].forEach(function (root) {
      if (str(root).length) {
        roots.push(new File(String(root)).getCanonicalFile());
      }
    });
    function inside(file) {
      for (var i = 0; i < roots.length; i++) {
        if (file.toPath().startsWith(roots[i].toPath())) {
          return true;
        }
      }
      return false;
    }
    return {
      // the server's key: the symbol agentbridge.gateway.apikey.secret, else the key file, else KEY_ENV; never on a server
      // with per-user Tigo keys (js/user_key_server_policy.js)
      readKey: function () {
        if (C8O.userKeyServerPolicy) { C8O.userKeyServerPolicy.assertServerKey("This image description"); }
        return str(C8O.tigoServerGatewayKey(String(Engine.USER_WORKSPACE_PATH)));
      },
      // the context of the vision model on this engine's gateway (js/gateway_models.js); keyFn gives the key of the call
      gateway: function (role, keyFn) {
        return C8O.gatewayModels && typeof C8O.gatewayModels.engineContext === "function" ? C8O.gatewayModels.engineContext(role, keyFn) : null;
      },
      readImageFile: function (pathText) {
        var candidates = [];
        var given = new File(pathText);
        if (given.isAbsolute()) {
          candidates.push(given.getCanonicalFile());
        } else {
          for (var i = 0; i < roots.length; i++) {
            candidates.push(new File(roots[i], pathText).getCanonicalFile());
          }
        }
        var file = null;
        for (var j = 0; j < candidates.length && file === null; j++) {
          if (inside(candidates[j]) && candidates[j].isFile()) {
            file = candidates[j];
          }
        }
        if (file === null) {
          var outside = candidates.length && !inside(candidates[0]);
          throw new Error(outside
            ? "path must be inside the Studio workspace (" + roots.map(String).join(" or ") + ")."
            : "Image not found: " + pathText + " (relative paths start from " + roots.map(String).join(" then ") + ").");
        }
        if (file.length() > MAX_IMAGE_BYTES) {
          throw new Error("The image is larger than 10 MB: take a smaller screenshot (one element, or a smaller viewport).");
        }
        return { bytes: Files.readAllBytes(file.toPath()), path: String(file.getPath()) };
      },
      decodeBase64: function (text) {
        try {
          return java.util.Base64.getMimeDecoder().decode(String(text).replace(/-/g, "+").replace(/_/g, "/"));
        } catch (_badBase64) {
          throw new Error("base64 must be a base64 image or a data:image/...;base64, URL.");
        }
      },
      encodeBase64: function (bytes) {
        return String(java.util.Base64.getEncoder().encodeToString(bytes));
      },
      // timeoutMs bounds the whole exchange, body included: the request timeout of the HTTP client stops at the
      // response headers, so the future is awaited with the same bound and cancelled when it passes.
      post: function (url, key, bodyText, timeoutMs) {
        var Http = java.net.http;
        var bound = Math.max(1, Math.floor(timeoutMs));
        var client = Http.HttpClient.newBuilder().connectTimeout(java.time.Duration.ofMillis(Math.min(20000, bound))).build();
        var request = Http.HttpRequest.newBuilder(java.net.URI.create(url))
          .timeout(java.time.Duration.ofMillis(bound))
          .header("Content-Type", "application/json")
          .header("Authorization", "Bearer " + key)
          .POST(Http.HttpRequest.BodyPublishers.ofString(bodyText, java.nio.charset.StandardCharsets.UTF_8))
          .build();
        var future = client.sendAsync(request, Http.HttpResponse.BodyHandlers.ofString(java.nio.charset.StandardCharsets.UTF_8));
        var response;
        try {
          response = future.get(bound, java.util.concurrent.TimeUnit.MILLISECONDS);
        } catch (e) {
          future.cancel(true);
          var cause = e && e.javaException ? e.javaException : null;
          if (cause instanceof java.util.concurrent.ExecutionException && cause.getCause() !== null) {
            cause = cause.getCause();
          }
          var className = cause ? String(cause.getClass().getName()) : "";
          var failure = new Error(cause ? String(cause.getMessage() || className) : String(e && e.message ? e.message : e));
          failure.timeout = className === "java.util.concurrent.TimeoutException" ||
            className === "java.net.http.HttpTimeoutException";
          throw failure;
        }
        return {
          status: Number(response.statusCode()),
          body: String(response.body()),
          header: function (name) {
            var value = response.headers().firstValue(name);
            return value.isPresent() ? String(value.get()) : "";
          }
        };
      },
      now: function () {
        return Number(java.lang.System.currentTimeMillis());
      }
    };
  };

  // Private alone is not an HTTP authentication boundary in Eclipse Studio, and this tool spends gateway credits:
  // the full MCP bearer is checked again here, as tools_tigo_resources does.
  api.execute = function (contextObject, params) {
    var auth = C8O.mcpAuth.authenticateRequest(contextObject);
    if (!auth.authenticated || auth.kind === "nocode" || auth.scope !== "mcp:full") {
      throw new Error("A full Convertigo MCP bearer token is required");
    }
    // a server with per-user Tigo keys makes no call with the server's key, before any image is read (user_key_server_policy.js)
    if (C8O.userKeyServerPolicy) {
      C8O.userKeyServerPolicy.assertAllows("tools_image_describe", contextObject);
    }
    // the vision model the Agent Bridge published for the conversation of the request, if any
    if (params && C8O.conversationModel) {
      params.conversationModel = C8O.conversationModel.ofContext(contextObject, "");
    }
    return api.run(params, api.javaHost());
  };
})(C8O.imageDescribe);

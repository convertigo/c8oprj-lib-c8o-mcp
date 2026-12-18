/*
 * The gateway of the MCP's own model calls and the model of each side function (contract with lib_ConvertigoAgentBridge,
 * "Per-model gateway settings").
 *
 * A customer may point Tigo at its own OpenAI-compatible endpoint (vLLM, TGI...) with the global symbol
 * agentbridge.gateway.url, and serve models our code does not know (client-llm-27b). The MCP makes three kinds of model
 * calls of its own, the side functions: Flash (js/nocode_form_generate.js, text only), the verifier sub-agent
 * (js/subagents.js, js/tools_browser_verify.js, node/browser_verify_agent.cjs; needs images) and image descriptions
 * (js/tools_image_describe.js, also behind js/nocode_preview_capture.js; needs images). This file says, for each one, which
 * gateway address and which model to use, or that the function is off.
 *  - gatewayUrl(): agentbridge.gateway.url with the Bridge's rule (https on any host, http on loopback or
 *    host.docker.internal only), trailing slashes removed, else DEFAULT_URL. isOurs(url): it is our gateway.
 *  - parseSettings(text, log): agentbridge.gateway.models, a JSON object model id or alias -> {contextWindow, compactAt,
 *    maxOutputTokens, images, reasoning, inputPrice, cachedInputPrice, outputPrice}, checked as the Bridge does; one
 *    warning line per refused part (the engine logs each line once). settingOf(settings, name) looks a model up by id or
 *    alias (the id after its last "/", without "zai-").
 *  - The gateway's model list: the Bridge's cache <agents>/convertigo/gateway-models.json when it was read from the same
 *    URL, else GET <url>/models with the key of the call (2 s to connect, 3 s to answer), kept 5 minutes per URL and key;
 *    null when unknown. The key is never logged or returned.
 *  - resolveSideModel(role, candidates, ctx): the contract's order (role symbol off, the call's model, the role symbol,
 *    the built-in chain, Flash: the panel's listed model, agentbridge.gateway.default_model, else off), each name kept
 *    only when the gateway lists it (on our gateway with an unknown list: as today; elsewhere a name nobody wrote in a
 *    symbol is never sent). {model, source} or {off: true, code: side_model_off | side_model_unavailable, message}.
 *    refusalFallback() gives the model to fall back on after a refusal, under the same rule. reasoningFor() decides
 *    whether a reasoning level may be sent.
 * Our gateway with none of the new symbols set behaves exactly as before: the list is not even read then.
 * makeContext(role, options) builds the context from a symbol reader and a list reader (tests); engineContext(role, keyFn)
 * from the engine.
 */
if (typeof C8O === "undefined") { var C8O = {}; }
C8O.gatewayModels = C8O.gatewayModels || {};

(function (api) {
  var DEFAULT_URL = "https://llm.convertigo.com/v1";
  var SYMBOLS = {
    url: "agentbridge.gateway.url",
    models: "agentbridge.gateway.models",
    defaultModel: "agentbridge.gateway.default_model",
    flash: "agentbridge.gateway.flash_model",
    verifier: "agentbridge.gateway.verifier_model",
    vision: "agentbridge.gateway.vision_model"
  };
  // name: the start of a sentence; lower: inside one; images: the function sends images
  var ROLES = {
    flash: { name: "Flash", lower: "Flash", images: false },
    verifier: { name: "The verifier", lower: "the verifier", images: true },
    vision: { name: "Image description", lower: "image description", images: true }
  };
  var FIELDS = {
    contextWindow: { kind: "integer", min: 8192, max: 10000000 },
    compactAt: { kind: "integer", min: 4096, max: 10000000 },
    maxOutputTokens: { kind: "integer", min: 256, max: 10000000 },
    images: { kind: "boolean" },
    reasoning: { kind: "boolean" },
    inputPrice: { kind: "price" },
    cachedInputPrice: { kind: "price" },
    outputPrice: { kind: "price" }
  };
  var OFF = /^(off|none|disabled)$/i;
  var MODEL_ID = /^[A-Za-z0-9._\/:-]+$/;
  // the models our code knows to read images (the Bridge's gatewayModelSupportsImages); Mistral 5 Flash and Nano under
  // both spellings Mistral publishes (mistral-5-0-flash, mistral-5-flash), each read a test picture through the gateway
  var IMAGE_ALIAS = /^(?:mistral-large-4|deepseek-v4-1-flash|mistral-5(?:-0)?-(?:flash|nano))(?:[-.]|$)/i;
  var LEVELS = ["minimal", "low", "medium", "high", "xhigh", "max"];
  var LIST_KEEP_MS = 5 * 60000;
  var LIST_FAILED_KEEP_MS = 60000;
  var LIST_CONNECT_MS = 2000;
  var LIST_READ_MS = 3000;
  var STORE_PREFIX = "lib_ConvertigoMCP.gatewayModels.";

  api.DEFAULT_URL = DEFAULT_URL;
  api.SYMBOLS = SYMBOLS;
  api.ROLES = ROLES;
  api.LIST_KEEP_MS = LIST_KEEP_MS;

  function str(value) {
    return value == null ? "" : String(value).replace(/^\s+|\s+$/g, "");
  }
  function own(object, key) {
    return !!object && Object.prototype.hasOwnProperty.call(object, key);
  }

  // ---- the address ----
  // A valid agentbridge.gateway.url without its trailing slashes, else "" (the Bridge's configuredGatewayUrl).
  api.validUrl = function (value) {
    var text = str(value);
    if (!text.length) { return ""; }
    var https = /^https:\/\/[^\s\/?#@]+(\/[^\s?#]*)?$/.test(text);
    var localHttp = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\]|host\.docker\.internal)(:\d{1,5})?(\/[^\s?#]*)?$/.test(text);
    return https || localHttp ? text.replace(/\/+$/, "") : "";
  };
  // The gateway of a symbol value: the valid one, else ours.
  api.urlOf = function (value) {
    return api.validUrl(value) || DEFAULT_URL;
  };
  api.isOurs = function (url) {
    var text = str(url).replace(/\/+$/, "");
    return !text.length || text === DEFAULT_URL;
  };
  // The host of a gateway URL, for messages.
  api.hostOf = function (url) {
    var match = /^https?:\/\/(\[[^\]]+\]|[^\/:?#@]+)/i.exec(str(url));
    return match ? match[1].toLowerCase() : "llm.convertigo.com";
  };

  // ---- the settings ----
  api.aliasOf = function (name) {
    var text = str(name).toLowerCase();
    return text.substring(text.lastIndexOf("/") + 1).replace(/^zai-/, "");
  };

  // agentbridge.gateway.models as the Bridge reads it: {model: {field: value}}, each field checked. log(line) gets one
  // line per part left out, naming the symbol, the model and the field only.
  api.parseSettings = function (text, log) {
    var warn = function (message) {
      if (typeof log === "function") { log("Global symbol " + SYMBOLS.models + ": " + message); }
    };
    var settings = {};
    var raw = str(text);
    if (!raw.length) { return settings; }
    var parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch (parseError) {
      warn("ignored, not JSON (" + String(parseError && parseError.message ? parseError.message : parseError).substring(0, 120) + ").");
      return settings;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      warn("ignored, it must be a JSON object: model id -> settings.");
      return settings;
    }
    for (var model in parsed) {
      if (!own(parsed, model)) { continue; }
      var name = str(model);
      var value = parsed[model];
      if (!name.length || !MODEL_ID.test(name)) {
        warn("model \"" + name.substring(0, 80) + "\" ignored: not a model id.");
        continue;
      }
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        warn("model " + name + " ignored: its settings must be a JSON object.");
        continue;
      }
      var kept = {};
      for (var field in value) {
        if (!own(value, field)) { continue; }
        var rule = own(FIELDS, field) ? FIELDS[field] : null;
        var v = value[field];
        if (rule === null) {
          warn("model " + name + ": unknown field " + String(field).substring(0, 40) + " ignored (known: " + Object.keys(FIELDS).join(", ") + ").");
        } else if (rule.kind === "boolean") {
          if (typeof v === "boolean") { kept[field] = v; } else { warn("model " + name + ": " + field + " ignored, it must be true or false."); }
        } else if (rule.kind === "integer") {
          if (typeof v === "number" && isFinite(v) && Math.floor(v) === v && v >= rule.min && v <= rule.max) { kept[field] = v; }
          else { warn("model " + name + ": " + field + " ignored, it must be a whole number of tokens from " + rule.min + " to " + rule.max + "."); }
        } else if (typeof v === "number" && isFinite(v) && v >= 0 && v < 100000) {
          kept[field] = v;
        } else {
          warn("model " + name + ": " + field + " ignored, it must be a number of US dollars per million tokens, 0 or more.");
        }
      }
      if (kept.contextWindow) {
        if (kept.compactAt && kept.compactAt >= kept.contextWindow) {
          warn("model " + name + ": compactAt ignored, it must be below contextWindow (" + kept.contextWindow + ").");
          delete kept.compactAt;
        }
        if (kept.maxOutputTokens && kept.maxOutputTokens >= kept.contextWindow) {
          warn("model " + name + ": maxOutputTokens ignored, it must be below contextWindow (" + kept.contextWindow + ").");
          delete kept.maxOutputTokens;
        }
      }
      settings[name] = kept;
    }
    return settings;
  };

  // The settings of a model by its id, else by its alias; null when none.
  api.settingOf = function (settings, name) {
    var key = str(name);
    if (!key.length || !settings) { return null; }
    if (own(settings, key)) { return settings[key]; }
    var alias = api.aliasOf(key);
    for (var other in settings) {
      if (own(settings, other) && api.aliasOf(other) === alias) { return settings[other]; }
    }
    return null;
  };

  // The images setting of the model when set, else the built-in rule.
  api.readsImages = function (name, settings) {
    var setting = api.settingOf(settings, name);
    if (setting && typeof setting.images === "boolean") { return setting.images; }
    return IMAGE_ALIAS.test(api.aliasOf(name));
  };
  // A model our tables know (the built-in rule of the vision models).
  api.knownModel = function (name) {
    return IMAGE_ALIAS.test(api.aliasOf(name));
  };
  api.isOff = function (value) {
    return OFF.test(str(value));
  };

  // ---- the list ----
  // The ids of a list as the Bridge keeps them.
  function modelIds(list) {
    var names = [];
    var seen = {};
    for (var i = 0; Array.isArray(list) && i < list.length; i++) {
      var item = list[i];
      var name = str(item && typeof item === "object" ? item.id : item);
      if (name.length && MODEL_ID.test(name) && !seen[name]) {
        seen[name] = true;
        names.push(name);
      }
    }
    return names;
  }

  // The Bridge's cache gateway-models.json ({url, models, efforts, refused}) for this url: {models, efforts}, models
  // without those the provider refused (unless it refused them all), or null.
  api.fromCache = function (record, url) {
    if (!record || typeof record !== "object" || str(record.url).replace(/\/+$/, "") !== str(url).replace(/\/+$/, "")) { return null; }
    var models = modelIds(record.models);
    if (!models.length) { return null; }
    var refused = record.refused && typeof record.refused === "object" ? record.refused : {};
    var offered = models.filter(function (name) { return !own(refused, name); });
    return { models: offered.length ? offered : models, efforts: record.efforts && typeof record.efforts === "object" ? record.efforts : {} };
  };

  // The ids of an OpenAI-compatible GET /models answer ({data: [{id}]}), or null.
  api.parseModelList = function (bodyText) {
    try {
      var data = JSON.parse(String(bodyText));
      var models = modelIds(data && Array.isArray(data.data) ? data.data : (Array.isArray(data) ? data : null));
      return models.length ? models : null;
    } catch (_notJson) {
      return null;
    }
  };

  // ---- the context of a side function ----
  // options: symbol(name) -> text, listModels(url) -> {models, efforts} or null (called at most once), warn(line).
  api.makeContext = function (role, options) {
    options = options || {};
    var symbol = typeof options.symbol === "function" ? options.symbol : function () { return ""; };
    var read = function (name) {
      try { return str(symbol(name)); } catch (_noSymbol) { return ""; }
    };
    var warn = typeof options.warn === "function" ? options.warn : function () {};
    var url = api.urlOf(read(SYMBOLS.url));
    var list;
    var ctx = {
      role: role,
      url: url,
      ours: api.isOurs(url),
      host: api.hostOf(url),
      settings: api.parseSettings(read(SYMBOLS.models), warn),
      roleSymbol: ROLES[role] ? read(SYMBOLS[role]) : "",
      defaultModel: read(SYMBOLS.defaultModel),
      warn: warn,
      // the gateway's list, read once: {models, efforts} or null
      list: function () {
        if (list === undefined) {
          try {
            list = typeof options.listModels === "function" ? options.listModels(url) || null : null;
          } catch (_noList) {
            list = null;
          }
          if (list && !Array.isArray(list.models)) { list = null; }
        }
        return list;
      }
    };
    return ctx;
  };

  // The listed models a resolution uses: on our gateway with none of the role's symbols set, null without reading the
  // list (behaviour of before); else the list or null.
  function listedOf(ctx) {
    if (ctx.ours && !str(ctx.roleSymbol).length && !str(ctx.defaultModel).length) { return null; }
    var list = ctx.list();
    return list ? list.models : null;
  }

  // The listed id for a name (its id, else the same alias), "" when not listed. With no list: the name itself on our
  // gateway or when an operator wrote it in a symbol (trusted), else "".
  function match(name, listed, ctx, trusted) {
    var wanted = str(name);
    if (!wanted.length) { return ""; }
    if (listed === null) { return ctx.ours || trusted ? wanted : ""; }
    for (var i = 0; i < listed.length; i++) {
      if (listed[i] === wanted) { return listed[i]; }
    }
    var alias = api.aliasOf(wanted);
    for (var j = 0; j < listed.length; j++) {
      if (api.aliasOf(listed[j]) === alias) { return listed[j]; }
    }
    return "";
  }
  api.match = function (name, ctx, trusted) {
    return match(name, listedOf(ctx), ctx, trusted === true);
  };

  function uniq(names) {
    var out = [];
    for (var i = 0; i < names.length; i++) {
      var name = str(names[i]);
      if (name.length && out.indexOf(name) < 0) { out.push(name); }
    }
    return out;
  }

  function offAnswer(role, code, message) {
    return { off: true, code: code, message: message, role: role };
  }

  // The model of a side function. candidates: {explicit: [the call's model, the verifier's subagent-profiles.json],
  // chain: [the built-in chain of today], panel: the panel's model (Flash)}. {model, source: explicit | symbol | builtin
  // | panel | default, index (of the chain)} or {off: true, code, message}.
  api.resolveSideModel = function (role, candidates, ctx) {
    var info = ROLES[role];
    if (!info) { throw new Error("Unknown side function " + role + "."); }
    candidates = candidates || {};
    var explicit = candidates.explicit || [];
    var chain = candidates.chain || [];
    var roleSymbol = str(ctx.roleSymbol);
    var symbolName = SYMBOLS[role];
    if (api.isOff(roleSymbol)) {
      return offAnswer(role, "side_model_off", info.name + " is turned off on this server (global symbol " + symbolName + " = off).");
    }
    var listed = listedOf(ctx);
    var i, found;
    for (i = 0; i < explicit.length; i++) {
      found = match(explicit[i], listed, ctx, false);
      if (found.length) { return { model: found, source: "explicit" }; }
    }
    if (roleSymbol.length) {
      found = match(roleSymbol, listed, ctx, true);
      if (found.length) { return { model: found, source: "symbol" }; }
      ctx.warn("Global symbol " + symbolName + ": the gateway " + ctx.host + " does not list " + roleSymbol + "; ignored.");
    }
    for (i = 0; i < chain.length; i++) {
      found = match(chain[i], listed, ctx, false);
      if (found.length) { return { model: found, source: "builtin", index: i }; }
    }
    if (role === "flash" && listed !== null) {
      found = match(candidates.panel, listed, ctx, false);
      if (found.length) { return { model: found, source: "panel" }; }
    }
    var defaultModel = str(ctx.defaultModel);
    var blindDefault = false;
    if (defaultModel.length) {
      found = match(defaultModel, listed, ctx, true);
      if (found.length && (!info.images || api.readsImages(found, ctx.settings))) { return { model: found, source: "default" }; }
      if (found.length) {
        blindDefault = true;
      } else {
        ctx.warn("Global symbol " + SYMBOLS.defaultModel + ": the gateway " + ctx.host + " does not list " + defaultModel + "; ignored.");
      }
    }
    var names = uniq(explicit.concat(chain));
    return offAnswer(role, "side_model_unavailable", info.name + " has no model on this gateway: it lists none of the models " + info.lower +
      " uses (" + names.join(", ") + ")" + (blindDefault ? ", and the default model does not read images" : "") +
      ". Set the global symbol " + symbolName + " to a model the gateway lists" + (info.images ? ", one that reads images" : "") + ", or to off.");
  };

  // The model to go on with when the gateway refuses the chosen one: wanted (Flash FALLBACK_MODEL, image-describe
  // DEFAULT_MODEL, the verifier's profile model) when the gateway lists it; else the next candidate of the steps after
  // the chain (Flash: the panel's listed model; the default model when it reads images or for Flash) that differs from
  // chosen; else "".
  api.refusalFallback = function (role, chosen, wanted, candidates, ctx) {
    var info = ROLES[role];
    var current = str(chosen);
    var listed = listedOf(ctx);
    var found = match(wanted, listed, ctx, false);
    if (found.length && found !== current) { return found; }
    if (found.length) { return ""; }
    if (role === "flash" && listed !== null) {
      found = match(candidates && candidates.panel, listed, ctx, false);
      if (found.length && found !== current) { return found; }
    }
    found = match(ctx.defaultModel, listed, ctx, true);
    if (found.length && found !== current && (!info || !info.images || api.readsImages(found, ctx.settings))) { return found; }
    return "";
  };

  // The reasoning level to send to a model, or "": never with a reasoning: false setting; as the tool asks for a model the
  // tool knows (known: its tables, or any model of our gateway where the tool kept no table); else only a level known to work: one the Bridge probed (efforts of
  // gateway-models.json; a level the model lacks goes to the closest stronger one, none to nothing), or any level when
  // the setting says reasoning: true.
  api.reasoningFor = function (name, level, ctx, known) {
    var wanted = str(level).toLowerCase();
    if (!wanted.length) { return ""; }
    var setting = ctx ? api.settingOf(ctx.settings, name) : null;
    if (setting && setting.reasoning === false) { return ""; }
    if (!ctx || known === true) { return wanted; }
    var list = ctx.list();
    var probed = list && list.efforts && Array.isArray(list.efforts[str(name)]) ? list.efforts[str(name)].map(function (l) { return str(l).toLowerCase(); }) : null;
    if (probed && probed.length) {
      if (probed.indexOf(wanted) >= 0) { return wanted; }
      var at = LEVELS.indexOf(wanted);
      if (at < 0) { return ""; }
      for (var i = at + 1; i < LEVELS.length; i++) {
        if (probed.indexOf(LEVELS[i]) >= 0) { return LEVELS[i]; }
      }
      return "";
    }
    return setting && setting.reasoning === true ? wanted : "";
  };

  // ---- the engine ----
  function engineSymbol(name) {
    try {
      var value = Packages.com.twinsoft.convertigo.engine.Engine.theApp.databaseObjectsManager.symbolsGetValue(name);
      return value == null ? "" : String(value);
    } catch (_noSymbol) {
      return "";
    }
  }

  function sharedMap(name) {
    try {
      if (typeof context === "undefined" || !context || !context.server) { return null; }
      var map = context.server.get(STORE_PREFIX + name);
      if (map == null) {
        map = new java.util.concurrent.ConcurrentHashMap();
        context.server.set(STORE_PREFIX + name, map);
      }
      return map;
    } catch (_noStore) {
      return null;
    }
  }

  // One engine log line per distinct warning.
  function engineWarn(line) {
    var warned = sharedMap("warned");
    try {
      if (warned !== null) {
        if (warned.containsKey(line)) { return; }
        if (warned.size() > 500) { warned.clear(); }
        warned.put(line, "1");
      }
      log.warn("lib_ConvertigoMCP: " + line);
    } catch (_noLog) {}
  }

  function sha(text) {
    try {
      var bytes = java.security.MessageDigest.getInstance("SHA-256").digest(new java.lang.String(String(text)).getBytes("UTF-8"));
      var hex = "";
      for (var i = 0; i < 8; i++) { var b = (Number(bytes[i]) & 0xff).toString(16); hex += b.length < 2 ? "0" + b : b; }
      return hex;
    } catch (_noDigest) {
      return "";
    }
  }

  function engineList(url, keyFn) {
    var F = java.io.File;
    var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
    try {
      var agents = typeof C8O.tigoAgentsDirectory === "function" ? C8O.tigoAgentsDirectory(String(Engine.USER_WORKSPACE_PATH), F)
        : new F(String(Engine.USER_WORKSPACE_PATH), "agents");
      var file = new F(new F(agents, "convertigo"), "gateway-models.json");
      if (file.isFile()) {
        var cached = api.fromCache(JSON.parse(String(new java.lang.String(java.nio.file.Files.readAllBytes(file.toPath()), "UTF-8"))), url);
        if (cached) { return cached; }
      }
    } catch (_noCache) {}
    var key = "";
    try { key = str(typeof keyFn === "function" ? keyFn() : keyFn); } catch (_noKey) { key = ""; }
    var memo = sharedMap("lists");
    var memoKey = url + "|" + sha(key);
    var now = Number(java.lang.System.currentTimeMillis());
    if (memo !== null) {
      try {
        var kept = memo.get(memoKey);
        if (kept != null) {
          var record = JSON.parse(String(kept));
          if (now - Number(record.at) < (record.models ? LIST_KEEP_MS : LIST_FAILED_KEEP_MS)) {
            return record.models ? { models: record.models, efforts: {} } : null;
          }
        }
      } catch (_badMemo) {}
    }
    var models = null;
    try {
      var Http = java.net.http;
      var client = Http.HttpClient.newBuilder().connectTimeout(java.time.Duration.ofMillis(LIST_CONNECT_MS)).build();
      var builder = Http.HttpRequest.newBuilder(java.net.URI.create(url + "/models"))
        .timeout(java.time.Duration.ofMillis(LIST_READ_MS))
        .header("Accept", "application/json")
        .GET();
      if (key.length) { builder = builder.header("Authorization", "Bearer " + key); }
      var response = client.send(builder.build(), Http.HttpResponse.BodyHandlers.ofString(java.nio.charset.StandardCharsets.UTF_8));
      if (Number(response.statusCode()) === 200) { models = api.parseModelList(String(response.body())); }
    } catch (_unreachable) {
      models = null;
    }
    if (memo !== null) {
      try { memo.put(memoKey, JSON.stringify({ at: now, models: models })); } catch (_noMemo) {}
    }
    return models ? { models: models, efforts: {} } : null;
  }

  // The gateway of this engine (agentbridge.gateway.url), DEFAULT_URL when unset or invalid.
  api.gatewayUrl = function () {
    return api.urlOf(engineSymbol(SYMBOLS.url));
  };

  // The context of a side function on the engine; keyFn gives the gateway key for GET /models, called only when needed.
  api.engineContext = function (role, keyFn) {
    return api.makeContext(role, {
      symbol: engineSymbol,
      warn: engineWarn,
      listModels: function (url) { return engineList(url, keyFn); }
    });
  };
})(C8O.gatewayModels);

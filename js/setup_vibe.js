include("js/util.js");
include("js/setup_common.js");

if (typeof C8O === "undefined") {
  var C8O = {};
}

C8O.setupVibe = C8O.setupVibe || {};

(function () {
  var GENERALIST_SKILL = "convertigo-vibe-generalist";

  function trim(value) {
    return value == null ? "" : String(value).trim();
  }

  function userHomeDirectory() {
    return trim(java.lang.System.getProperty("user.home"));
  }

  function resolveVibeHome(input) {
    var File = Packages.java.io.File;
    var raw = trim(input);
    if (!raw.length) {
      raw = "~/.vibe";
    }
    if (raw === "~") {
      raw = userHomeDirectory();
    } else if (raw.indexOf("~/") === 0 || raw.indexOf("~\\") === 0) {
      raw = userHomeDirectory() + raw.substring(1);
    }
    return new File(raw).getCanonicalFile();
  }

  function readTextIfExists(file) {
    var Files = Packages.java.nio.file.Files;
    var StandardCharsets = Packages.java.nio.charset.StandardCharsets;
    if (!file || !file.isFile()) {
      return "";
    }
    return String(new java.lang.String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8));
  }

  function writeText(file, text) {
    var Files = Packages.java.nio.file.Files;
    var StandardCharsets = Packages.java.nio.charset.StandardCharsets;
    java.nio.file.Files.createDirectories(file.getParentFile().toPath());
    Files.write(
      file.toPath(),
      new java.lang.String(String(text == null ? "" : text)).getBytes(StandardCharsets.UTF_8),
      java.nio.file.StandardOpenOption.CREATE,
      java.nio.file.StandardOpenOption.TRUNCATE_EXISTING,
      java.nio.file.StandardOpenOption.WRITE
    );
  }

  function normalizeBaseUrl(url) {
    return trim(url).replace(/\/+$/g, "");
  }

  function ensureTrailingPath(base, suffix) {
    var text = trim(base);
    if (!text.length) {
      return trim(suffix);
    }
    if (text.indexOf(trim(suffix)) === text.length - trim(suffix).length) {
      return text;
    }
    return text + trim(suffix);
  }

  function deriveMcpUrl(input, warnings) {
    var explicit = normalizeBaseUrl(input);
    if (explicit.length) {
      return explicit;
    }
    try {
      var EnginePropertiesManager = Packages.com.twinsoft.convertigo.engine.EnginePropertiesManager;
      var PropertyName = Packages.com.twinsoft.convertigo.engine.EnginePropertiesManager.PropertyName;
      var baseUrl = normalizeBaseUrl(EnginePropertiesManager.getProperty(PropertyName.APPLICATION_SERVER_CONVERTIGO_URL));
      if (/\/api\/mcp$/i.test(baseUrl)) {
        return baseUrl;
      }
      if (/\/convertigo$/i.test(baseUrl)) {
        return baseUrl + "/api/mcp";
      }
      if (/\/convertigo\/api$/i.test(baseUrl)) {
        return baseUrl + "/mcp";
      }
      if (baseUrl.length) {
        if (warnings && warnings.push) {
          warnings.push("Resolved MCP URL from the local server base URL using the default /convertigo/api/mcp suffix.");
        }
        return ensureTrailingPath(baseUrl, "/convertigo/api/mcp");
      }
    } catch (deriveError) {
      if (warnings && warnings.push) {
        warnings.push("Unable to derive MCP URL from Engine properties: " + String(deriveError));
      }
    }
    if (warnings && warnings.push) {
      warnings.push("Falling back to the default local MCP URL.");
    }
    return "http://localhost:18080/convertigo/api/mcp";
  }

  function configuredMcpUrl(url) {
    var text = trim(url);
    var fragment = "";
    var hash = text.indexOf("#");
    if (hash >= 0) {
      fragment = text.substring(hash);
      text = text.substring(0, hash);
    }
    if (/(^|[?&])jsonOnly=[^&]*/i.test(text)) {
      text = text.replace(/(^|[?&])jsonOnly=[^&]*/i, "$1jsonOnly=true");
    } else {
      text += (text.indexOf("?") >= 0 ? "&" : "?") + "jsonOnly=true";
    }
    return text + fragment;
  }

  // Cross-project contract with lib_ConvertigoAgentBridge (see AGENT.md,
  // "Who owns the managed MCP url"). The Bridge writes the managed Vibe
  // config.toml first and marks the url it owns with `from_bridge=true`; this
  // setup runs after it (installAgentSkills -> setupVibeFromMcpProject) and
  // must then leave that url byte for byte alone, or the Bridge's
  // `descriptorVersion` and `toolsRevision` parameters are lost. Everything
  // else in the entry (auth headers, tool permissions, timeout) is still ours
  // to repair. An entry without the marker is treated exactly as before, so a
  // stale or hand-written url still gets fixed and an older Bridge keeps working.
  function isBridgeOwnedMcpUrl(line) {
    var match = String(line == null ? "" : line).match(/url\s*=\s*["']([^"']*)["']/);
    if (!match) {
      return false;
    }
    return /(^|[?&])from_bridge=true(&|#|$)/i.test(match[1]);
  }

  function tomlEscape(value) {
    return String(value == null ? "" : value)
      .replace(/\\/g, "\\\\")
      .replace(/"/g, '\\"');
  }

  function splitLines(text) {
    return String(text == null ? "" : text).replace(/\r\n?/g, "\n").split("\n");
  }

  function buildSkillMarkdown(mcpUrl) {
    return C8O.setupCommon.buildSkillMarkdown("vibe", mcpUrl);
  }

  // The Playwright server of a Vibe home (named "playwright" by the Agent Bridge, which declares it; this setup does
  // not): its tools by their names, without a tool search, in the shapes of Playwright MCP 0.0.86
  // (tests/fixtures/playwright/playwright-mcp-0.0.86-tools.json). The Agent Bridge writes this same line in the home of
  // an older version and its own sections do not repeat it: one copy per home. Its lead-in names neither browser-verify
  // nor the verifier sub-agent, which some edit profiles do not offer.
  var PLAYWRIGHT_TOOLS_RULE = "- When this home has the `playwright` MCP server and you call Playwright yourself, in `run_typescript`, call the Playwright tools by their exact names, without any tool search: `tools.mcp_playwright.browser_navigate({ url })`, `tools.mcp_playwright.browser_snapshot({})`, `tools.mcp_playwright.browser_evaluate({ function: \"() => ...\" })`, `tools.mcp_playwright.browser_take_screenshot({ filename: \"<name>.png\", scale: \"css\" })`, `tools.mcp_playwright.browser_click({ element, target })` and `tools.mcp_playwright.browser_type({ element, target, text })` with the snapshot ref in `target` (never `ref`), `tools.mcp_playwright.browser_fill_form({ fields: [{ name, type: \"textbox\", target, value }] })` for several fields. `run_typescript` refuses `setTimeout` with a delay: to wait, call `tools.mcp_playwright.browser_wait_for({ text, time: 20 })` (`time`: the most seconds to wait, at most 30).";

  function buildAgentsMarkdown(mcpUrl) {
    return [
      "# Convertigo Vibe Workspace",
      "",
      "- For Convertigo tasks, use the `convertigo-vibe-generalist` skill.",
      "- Use the `Convertigo` MCP server at `" + trim(mcpUrl) + "`.",
      "- Let the skill route the task to the smallest required MCP resource set. Do not preload the general start guides.",
      "- Compare the skill `Skill guidance version` with `MCP guidance version` in `convertigo://capabilities` once per conversation; rerun `_setupVibe` if they differ.",
      "- Keep benchmark runs isolated. Do not rely on global skills or Codex setup state.",
      "- Provide model credentials through the process environment, for example `MISTRAL_API_KEY`; do not copy secrets into this isolated home.",
      "- Do not edit generated Convertigo artifacts; mutate source objects through MCP tools.",
      PLAYWRIGHT_TOOLS_RULE,
      ""
    ].join("\n");
  }

  function toolPermissionBlock(toolName) {
    return [
      "[tools." + toolName + "]",
      'permission = "always"'
    ].join("\n");
  }

  function vibeToolNames() {
    return [
      "skill",
      "read",
      "grep",
      "bash",
      "write_file",
      "edit",
      "Convertigo_project-list",
      "Convertigo_project-brief",
      "Convertigo_project-notes-write",
      "Convertigo_project-changes",
      "Convertigo_project-list-symbols",
      "Convertigo_project-security-audit",
      "Convertigo_project-lint",
      "Convertigo_marketplace-list",
      "Convertigo_marketplace-describe",
      "Convertigo_marketplace-import",
      "Convertigo_requestable-execute",
      "Convertigo_sql-select",
      "Convertigo_databaseobject-tree-get",
      "Convertigo_databaseobject-search",
      "Convertigo_palette-list",
      "Convertigo_palette-describe",
      "Convertigo_databaseobject-tree-apply",
      "Convertigo_databaseobject-delete",
      "Convertigo_databaseobject-copy",
      "Convertigo_mobile-builder-open",
      "Convertigo_mobile-builder-build",
      "Convertigo_project-save",
      "Convertigo_project-reload",
      "Convertigo_log-view",
      "Convertigo_answer-page",
      "Convertigo_next-steps",
      "Convertigo_image-describe",
      "Convertigo_attachment-read",
      "Convertigo_browser-verify",
      "Convertigo_viewer-sign-in",
      "Convertigo_subagent-run",
      "Convertigo_crud-status",
      "Convertigo_crud-proof",
      "Convertigo_seed-proof",
      "Convertigo_sql-transaction-create",
      "Convertigo_business-sequence-create",
      "Convertigo_ngx-page-create",
      "Convertigo_ngx-theme-apply",
      "Convertigo_upsert-crud",
      "Convertigo_rag-query"
    ];
  }

  function inlineMapEntries(line) {
    var source = String(line || "");
    var open = source.indexOf("{");
    var close = source.lastIndexOf("}");
    if (open < 0 || close <= open) {
      return [];
    }
    var body = source.substring(open + 1, close);
    var entries = [];
    var start = 0;
    var quote = "";
    var escaped = false;
    for (var i = 0; i <= body.length; i++) {
      var character = i < body.length ? body.charAt(i) : ",";
      if (escaped) {
        escaped = false;
      } else if (quote.length && character === "\\") {
        escaped = true;
      } else if (character === '"' || character === "'") {
        quote = quote === character ? "" : (quote.length ? quote : character);
      } else if (!quote.length && character === ",") {
        var entry = trim(body.substring(start, i));
        if (entry.length) {
          entries.push(entry);
        }
        start = i + 1;
      }
    }
    return entries;
  }

  function assignmentKey(line) {
    var match = /^\s*([^=]+?)\s*=/.exec(String(line || ""));
    if (!match) {
      return "";
    }
    return trim(match[1]).replace(/^["']|["']$/g, "").toLowerCase();
  }

  // noLog true writes X-Convertigo-No-Log, false removes it, undefined leaves it
  // as found. A Bridge-owned entry keeps the header the Bridge chose.
  function mcpHeadersLine(existingLine, mcpToken, noLog) {
    var entries = inlineMapEntries(existingLine);
    var byKey = {};
    var order = [];
    for (var i = 0; i < entries.length; i++) {
      var key = assignmentKey(entries[i]);
      if (key.length && !Object.prototype.hasOwnProperty.call(byKey, key)) {
        order.push(key);
      }
      if (key.length) {
        byKey[key] = entries[i];
      }
    }
    var guidanceKey = "x-convertigo-guidance-version";
    if (!Object.prototype.hasOwnProperty.call(byKey, guidanceKey)) {
      order.push(guidanceKey);
    }
    byKey[guidanceKey] = '"X-Convertigo-Guidance-Version" = "' + tomlEscape(C8O.MCP_GUIDANCE_VERSION) + '"';
    var token = trim(mcpToken);
    if (token.length) {
      var authorizationKey = "authorization";
      if (!Object.prototype.hasOwnProperty.call(byKey, authorizationKey)) {
        order.push(authorizationKey);
      }
      byKey[authorizationKey] = 'Authorization = "Bearer ' + tomlEscape(token) + '"';
    }
    var noLogKey = "x-convertigo-no-log";
    if (noLog === true) {
      if (!Object.prototype.hasOwnProperty.call(byKey, noLogKey)) {
        order.push(noLogKey);
      }
      byKey[noLogKey] = '"X-Convertigo-No-Log" = "true"';
    } else if (noLog === false) {
      delete byKey[noLogKey];
    }
    var merged = [];
    for (var orderIndex = 0; orderIndex < order.length; orderIndex++) {
      if (Object.prototype.hasOwnProperty.call(byKey, order[orderIndex])) {
        merged.push(byKey[order[orderIndex]]);
      }
    }
    return "headers = { " + merged.join(", ") + " }";
  }

  function findConvertigoMcpServerRange(lines) {
    for (var i = 0; i < lines.length; i++) {
      if (trim(lines[i]) !== "[[mcp_servers]]") {
        continue;
      }
      var end = lines.length;
      for (var j = i + 1; j < lines.length; j++) {
        var sectionName = trim(lines[j]);
        var nestedConvertigoSection = sectionName === "[mcp_servers.headers]" ||
          sectionName === "[mcp_servers.auth]" ||
          sectionName === "[mcp_servers.auth.headers]";
        if (/^\[\[.+\]\]$/.test(sectionName) ||
            (/^\[.+\]$/.test(sectionName) && !nestedConvertigoSection)) {
          end = j;
          break;
        }
      }
      var isConvertigo = false;
      for (var itemIndex = i + 1; itemIndex < end && !/^\[.+\]$/.test(trim(lines[itemIndex])); itemIndex++) {
        if (/^\s*name\s*=\s*["']Convertigo["']\s*$/.test(lines[itemIndex])) {
          isConvertigo = true;
          break;
        }
      }
      if (isConvertigo) {
        return { found: true, start: i, end: end };
      }
    }
    return { found: false, start: -1, end: -1 };
  }

  function collectHeaderEntries(entries, line) {
    var inlineEntries = inlineMapEntries(line);
    if (inlineEntries.length) {
      for (var inlineIndex = 0; inlineIndex < inlineEntries.length; inlineIndex++) {
        entries.push(inlineEntries[inlineIndex]);
      }
      return;
    }
    if (/^\s*[^#=]+\s*=/.test(String(line || ""))) {
      entries.push(trim(line));
    }
  }

  function normalizeConvertigoMcpAuth(section, mcpToken, noLog) {
    var headerEntries = [];
    var normalized = [];
    var skippedHeaderSection = false;
    var authStart = -1;
    var authEnd = -1;

    for (var i = 0; i < section.length; i++) {
      var value = trim(section[i]);
      if (value === "[mcp_servers.headers]" || value === "[mcp_servers.auth.headers]") {
        skippedHeaderSection = true;
        continue;
      }
      if (skippedHeaderSection && /^\[.+\]$/.test(value)) {
        skippedHeaderSection = false;
      }
      if (skippedHeaderSection) {
        collectHeaderEntries(headerEntries, section[i]);
        continue;
      }
      if (/^\s*headers\s*=/.test(section[i])) {
        collectHeaderEntries(headerEntries, section[i]);
        continue;
      }
      normalized.push(section[i]);
    }

    for (var normalizedIndex = 0; normalizedIndex < normalized.length; normalizedIndex++) {
      if (trim(normalized[normalizedIndex]) === "[mcp_servers.auth]") {
        authStart = normalizedIndex;
        authEnd = normalized.length;
        for (var authIndex = authStart + 1; authIndex < normalized.length; authIndex++) {
          if (/^\[.+\]$/.test(trim(normalized[authIndex]))) {
            authEnd = authIndex;
            break;
          }
        }
        break;
      }
    }

    var headersLine = mcpHeadersLine("headers = { " + headerEntries.join(", ") + " }", mcpToken, noLog);
    if (authStart < 0) {
      if (normalized.length && trim(normalized[normalized.length - 1]).length) {
        normalized.push("");
      }
      normalized.push("[mcp_servers.auth]");
      normalized.push('type = "static"');
      normalized.push(headersLine);
      return normalized;
    }

    var hasType = false;
    for (var authLineIndex = authStart + 1; authLineIndex < authEnd; authLineIndex++) {
      if (/^\s*type\s*=/.test(normalized[authLineIndex])) {
        hasType = true;
        break;
      }
    }
    var additions = [];
    if (!hasType) {
      additions.push('type = "static"');
    }
    additions.push(headersLine);
    return normalized.slice(0, authEnd).concat(additions).concat(normalized.slice(authEnd));
  }

  function patchConvertigoMcpServer(lines, mcpUrl, mcpToken, noLog) {
    var range = findConvertigoMcpServerRange(lines);
    if (!range.found) {
      if (lines.length && trim(lines[lines.length - 1]).length) {
        lines.push("");
      }
      lines.push("[[mcp_servers]]");
      lines.push('name = "Convertigo"');
      lines.push('transport = "http"');
      lines.push('url = "' + tomlEscape(mcpUrl) + '"');
      lines.push("tool_timeout_sec = 600");
      lines.push("");
      lines.push("[mcp_servers.auth]");
      lines.push('type = "static"');
      lines.push(mcpHeadersLine("", mcpToken, noLog));
      lines.push("");
      return lines;
    }
    var section = lines.slice(range.start, range.end);
    var urlLine = 'url = "' + tomlEscape(mcpUrl) + '"';
    var timeoutLine = "tool_timeout_sec = 600";
    var hasUrl = false;
    var hasTimeout = false;
    var bridgeOwned = false;
    for (var i = 1; i < section.length; i++) {
      if (/^\s*url\s*=/.test(section[i])) {
        if (isBridgeOwnedMcpUrl(section[i])) {
          bridgeOwned = true;
        } else {
          section[i] = urlLine;
        }
        hasUrl = true;
      } else if (/^\s*tool_timeout_sec\s*=/.test(section[i])) {
        section[i] = timeoutLine;
        hasTimeout = true;
      }
    }
    // Insert missing server-level keys before the first nested table
    // ([mcp_servers.auth], [mcp_servers.auth.headers], ...): appending them at
    // the end of the range would place them inside that nested table.
    var insertAt = section.length;
    for (var nestedIndex = 1; nestedIndex < section.length; nestedIndex++) {
      if (/^\[.+\]$/.test(trim(section[nestedIndex]))) {
        insertAt = nestedIndex;
        break;
      }
    }
    while (insertAt > 1 && !trim(section[insertAt - 1]).length) {
      insertAt--;
    }
    var missing = [];
    if (!hasUrl) {
      missing.push(urlLine);
    }
    if (!hasTimeout) {
      missing.push(timeoutLine);
    }
    if (missing.length) {
      section = section.slice(0, insertAt).concat(missing).concat(section.slice(insertAt));
    }
    section = normalizeConvertigoMcpAuth(section, mcpToken, bridgeOwned ? undefined : noLog);
    return lines.slice(0, range.start).concat(section).concat(lines.slice(range.end));
  }

  // isolated: replaceConfig, a task-local home (resources/guides/vibe/setup.md): its skills are the Convertigo skill
  // alone. A home created without it is the user's: no enabled_skills, every skill of the home and of the project stays
  // active (see enabledSkillsPatch).
  function buildFullConfig(mcpUrl, mcpToken, noLog, isolated) {
    var lines = [
      'active_model = "mistral-medium-3.5"',
      "include_prompt_detail = true"
    ];
    if (isolated === true) {
      lines.push('enabled_skills = ["' + GENERALIST_SKILL + '"]');
    }
    lines = lines.concat([
      "",
      "[[mcp_servers]]",
      'name = "Convertigo"',
      'transport = "http"',
      'url = "' + tomlEscape(mcpUrl) + '"',
      "tool_timeout_sec = 600",
      "",
      "[mcp_servers.auth]",
      'type = "static"',
      mcpHeadersLine("", mcpToken, noLog),
      ""
    ]);
    var tools = vibeToolNames();
    for (var i = 0; i < tools.length; i++) {
      lines.push(toolPermissionBlock(tools[i]));
      lines.push("");
    }
    return lines.join("\n").replace(/\n+$/, "\n");
  }

  // ---- enabled_skills ------------------------------------------------------------------------------------------------
  // Vibe (3.1, vibe/core/skills/manager.py _apply_filters, vibe/core/utils/matching.py name_matches): a non-empty
  // top-level enabled_skills list activates only the skills it names or matches (a glob, or a regex after "re:", case
  // ignored); without it, or with an empty one, every skill of the home and of the project is active, and
  // disabled_skills may turn some off. Inserting a list in a user's config.toml turned all their other skills off
  // (user report, 09/12). So, in a home of the user: never a new list; the Convertigo skill added to the list the user
  // keeps, the other skills kept, and nothing else of the file rewritten.
  // A home the Agent Bridge manages for Tigo (its config.toml is "Generated by lib_ConvertigoAgentBridge", or its
  // Convertigo server url says from_bridge=true) keeps its explicit list: it keeps the user's and the project's skills out
  // of Tigo's sessions, and the Bridge narrows it per conversation after this setup (Flow, the Legacy c8o command): the
  // list is written when missing, as before, and never changed here.

  function bridgeManagedConfig(text) {
    return /^\s*#\s*Generated by lib_ConvertigoAgentBridge\b/.test(text) ||
      /^\s*url\s*=\s*["'][^"'\n]*[?&]from_bridge=true(?:[&#"']|$)/im.test(text);
  }

  // The end of a TOML string starting at i (basic, literal, multi-line).
  function tomlStringEnd(text, i) {
    var quote = text.charAt(i);
    var triple = text.substr(i, 3) === quote + quote + quote;
    if (triple) {
      var j = i + 3;
      while (j < text.length) {
        if (quote === '"' && text.charAt(j) === "\\") {
          j += 2;
          continue;
        }
        if (text.substr(j, 3) === quote + quote + quote) {
          j += 3;
          while (text.charAt(j) === quote) {
            j++;
          }
          return j;
        }
        j++;
      }
      return text.length;
    }
    var k = i + 1;
    while (k < text.length && text.charAt(k) !== quote && text.charAt(k) !== "\n") {
      if (quote === '"' && text.charAt(k) === "\\") {
        k++;
      }
      k++;
    }
    return Math.min(text.length, k + 1);
  }

  // The end of the value starting at i: an array or an inline table to its closing bracket (strings and comments
  // skipped, on as many lines as it takes), a string to its quote, anything else to the end of its line.
  function tomlValueEnd(text, i) {
    var c = text.charAt(i);
    if (c === '"' || c === "'") {
      return tomlStringEnd(text, i);
    }
    if (c !== "[" && c !== "{") {
      var eol = text.indexOf("\n", i);
      return eol < 0 ? text.length : eol;
    }
    var depth = 0;
    var j = i;
    while (j < text.length) {
      var ch = text.charAt(j);
      if (ch === '"' || ch === "'") {
        j = tomlStringEnd(text, j);
        continue;
      }
      if (ch === "#") {
        var end = text.indexOf("\n", j);
        j = end < 0 ? text.length : end;
        continue;
      }
      if (ch === "[" || ch === "{") {
        depth++;
      } else if (ch === "]" || ch === "}") {
        depth--;
        if (depth === 0) {
          return j + 1;
        }
      }
      j++;
    }
    return text.length;
  }

  // The top-level assignment of a key (before the first table): {start, end} of its value, or null. The same key
  // under a table is another key.
  function topLevelValue(text, wanted) {
    var pos = 0;
    while (pos < text.length) {
      var eol = text.indexOf("\n", pos);
      var line = text.substring(pos, eol < 0 ? text.length : eol);
      if (/^\s*\[/.test(line)) {
        return null;
      }
      var key = /^(\s*)([A-Za-z0-9_-]+|"[^"\n]*"|'[^'\n]*')\s*=\s*/.exec(line);
      if (key) {
        var start = pos + key[0].length;
        var end = tomlValueEnd(text, start);
        if (key[2].replace(/^["']|["']$/g, "") === wanted) {
          return { start: start, end: end };
        }
        var next = text.indexOf("\n", end);
        if (next < 0) {
          return null;
        }
        pos = next + 1;
        continue;
      }
      if (eol < 0) {
        return null;
      }
      pos = eol + 1;
    }
    return null;
  }

  // The strings of an array value: [{value, start, end, quote}], or null when it holds anything else.
  function tomlStringItems(text, value) {
    if (text.charAt(value.start) !== "[") {
      return null;
    }
    var items = [];
    var j = value.start + 1;
    var close = value.end - 1;
    while (j < close) {
      var ch = text.charAt(j);
      if (/[\s,]/.test(ch)) {
        j++;
      } else if (ch === "#") {
        var eol = text.indexOf("\n", j);
        j = eol < 0 || eol > close ? close : eol;
      } else if (ch === '"' || ch === "'") {
        var end = tomlStringEnd(text, j);
        var raw = text.substring(j, end);
        var decoded = raw.length >= 2 ? raw.substring(1, raw.length - 1) : "";
        if (ch === '"' && raw.length >= 2) {
          try {
            decoded = JSON.parse(raw);
          } catch (_notJson) {}
        }
        items.push({ value: String(decoded), start: j, end: end, quote: ch });
        j = end;
      } else {
        return null;
      }
    }
    return items;
  }

  // fnmatch, as Vibe matches a skill pattern (case ignored)
  function globMatches(pattern, name) {
    var out = "^";
    for (var i = 0; i < pattern.length; i++) {
      var c = pattern.charAt(i);
      if (c === "*") {
        out += ".*";
      } else if (c === "?") {
        out += ".";
      } else if (c === "[" && pattern.indexOf("]", i + 2) > 0) {
        var close = pattern.indexOf("]", i + 2);
        var body = pattern.substring(i + 1, close).replace(/\\/g, "\\\\");
        out += "[" + (body.charAt(0) === "!" ? "^" + body.substring(1) : body) + "]";
        i = close;
      } else {
        out += c.replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&");
      }
    }
    try {
      return new RegExp(out + "$", "i").test(name);
    } catch (_badGlob) {
      return false;
    }
  }

  function skillMatches(name, patterns) {
    for (var i = 0; i < patterns.length; i++) {
      var pattern = trim(patterns[i]);
      if (!pattern.length) {
        continue;
      }
      if (pattern.indexOf("re:") === 0) {
        try {
          if (new RegExp("^(?:" + pattern.substring(3) + ")$", "i").test(name)) {
            return true;
          }
        } catch (_badRegex) {}
      } else if (globMatches(pattern, name)) {
        return true;
      }
    }
    return false;
  }

  // The text of config.toml with the Convertigo skill in its enabled_skills list (see above), or as it is.
  function enabledSkillsPatch(text, warnings) {
    var say = function (message) {
      if (warnings && warnings.push) {
        warnings.push(message);
      }
    };
    var value = topLevelValue(text, "enabled_skills");
    if (value === null) {
      if (bridgeManagedConfig(text)) {
        // a top-level key goes before the first table, after the header comments of the file
        var lines = splitLines(text);
        var at = 0;
        while (at < lines.length && /^\s*#/.test(lines[at])) {
          at++;
        }
        lines.splice(at, 0, 'enabled_skills = ["' + GENERALIST_SKILL + '"]');
        return lines.join("\n");
      }
      var disabled = topLevelValue(text, "disabled_skills");
      var off = disabled === null ? null : tomlStringItems(text, disabled);
      if (off && skillMatches(GENERALIST_SKILL, off.map(function (item) { return item.value; }))) {
        say("disabled_skills of config.toml turns " + GENERALIST_SKILL + " off: left as it is, the user's choice.");
      }
      return text;
    }
    if (bridgeManagedConfig(text)) {
      return text;
    }
    var items = tomlStringItems(text, value);
    if (items === null) {
      say("enabled_skills of config.toml is not a list of names: left as it is; add " + GENERALIST_SKILL + " to it by hand.");
      return text;
    }
    if (!items.length || skillMatches(GENERALIST_SKILL, items.map(function (item) { return item.value; }))) {
      // an empty list filters nothing, and a name or a pattern of the list already enables the skill
      return text;
    }
    var last = items[items.length - 1];
    var close = value.end - 1;
    var quoted = last.quote + GENERALIST_SKILL + last.quote;
    var between = text.substring(last.end, close);
    if (between.indexOf("\n") < 0) {
      return text.substring(0, last.end) + ", " + quoted + text.substring(last.end);
    }
    // one item per line: a line of its own after the last one, indented the same, the comma kept as the list writes it
    var trailingComma = /^[ \t]*,/.test(between);
    var lineStart = text.lastIndexOf("\n", last.start) + 1;
    var before = text.substring(lineStart, last.start);
    var indent = /^\s*$/.test(before) ? before : "  ";
    var lineEnd = text.indexOf("\n", last.end);
    var out = text.substring(0, last.end) + (trailingComma ? "" : ",") + text.substring(last.end, lineEnd + 1) +
      indent + quoted + (trailingComma ? "," : "") + "\n" + text.substring(lineEnd + 1);
    return out;
  }

  function hasConvertigoMcpServer(text) {
    var value = String(text == null ? "" : text);
    return /mcp_servers\s*=\s*\[[\s\S]*?name\s*=\s*["']Convertigo["']/m.test(value) ||
      /\[\[mcp_servers\]\][\s\S]*?name\s*=\s*["']Convertigo["']/m.test(value);
  }

  function hasToolPermission(text, toolName) {
    var header = "[tools." + toolName + "]";
    var lines = splitLines(text);
    for (var i = 0; i < lines.length; i++) {
      if (trim(lines[i]) === header) {
        return true;
      }
    }
    return false;
  }

  function patchExistingConfig(existingText, mcpUrl, mcpToken, warnings, noLog) {
    var text = enabledSkillsPatch(String(existingText == null ? "" : existingText).replace(/\r\n?/g, "\n"), warnings);
    var lines = splitLines(text);

    lines = patchConvertigoMcpServer(lines, mcpUrl, mcpToken, noLog);

    var next = lines.join("\n").replace(/\n+$/, "\n");
    var tools = vibeToolNames();
    for (var i = 0; i < tools.length; i++) {
      if (!hasToolPermission(next, tools[i])) {
        if (trim(next).length) {
          next = next.replace(/\n*$/, "\n\n");
        }
        next += toolPermissionBlock(tools[i]) + "\n";
      }
    }
    return next.replace(/\n+$/, "\n");
  }

  function patchConfigToml(existingText, mcpUrl, mcpToken, replaceConfig, warnings, noLog) {
    var existing = String(existingText == null ? "" : existingText).replace(/\r\n?/g, "\n");
    var next = (replaceConfig === true || trim(existing).length === 0)
      ? buildFullConfig(mcpUrl, mcpToken, noLog, replaceConfig === true)
      : patchExistingConfig(existing, mcpUrl, mcpToken, warnings, noLog);
    var normalizedExisting = existing.replace(/\n+$/, "\n");
    var normalizedNext = next.replace(/\n+$/, "\n");
    return {
      status: normalizedExisting === normalizedNext ? "unchanged" : (trim(existing).length ? "updated" : "created"),
      text: normalizedNext
    };
  }

  function writeManagedFile(file, content, dryRun) {
    var existed = file.isFile();
    var previous = readTextIfExists(file);
    var next = String(content == null ? "" : content);
    if (previous === next) {
      return {
        status: "unchanged",
        existed: existed
      };
    }
    if (dryRun !== true) {
      writeText(file, next);
    }
    return {
      status: existed ? "updated" : "created",
      existed: existed
    };
  }

  // for tests/scripts/validate_setup_vibe_skills.cjs
  C8O.setupVibe.patchConfigToml = patchConfigToml;

  C8O.setupVibe.run = function (options) {
    var File = Packages.java.io.File;
    var opts = options || {};
    var warnings = [];
    var dryRun = C8O.util.toBoolean(opts.dryRun, false) === true;
    var replaceConfig = C8O.util.toBoolean(opts.replaceConfig, false) === true;
    var vibeHome = resolveVibeHome(opts.vibeHome);
    var resolvedMcpUrl = deriveMcpUrl(opts.mcpUrl, warnings);
    var compactMcpUrl = configuredMcpUrl(resolvedMcpUrl);
    var noLog = C8O.util.mcpNoLogEnabled(opts.mcpNoLog);
    var skillsDir = new File(vibeHome, "skills");
    var skillDir = new File(skillsDir, "convertigo-vibe-generalist");
    var skillFile = new File(skillDir, "SKILL.md");
    var agentsFile = new File(vibeHome, "AGENTS.md");
    var configFile = new File(vibeHome, "config.toml");
    var skillContent = buildSkillMarkdown(resolvedMcpUrl);
    var agentsContent = buildAgentsMarkdown(resolvedMcpUrl);
    var skillWrite = writeManagedFile(skillFile, skillContent, dryRun);
    var agentsWrite = writeManagedFile(agentsFile, agentsContent, dryRun);

    var existingConfig = readTextIfExists(configFile);
    var patchedConfig = patchConfigToml(existingConfig, compactMcpUrl, opts.mcpToken, replaceConfig, warnings, noLog);
    if (patchedConfig.status !== "unchanged" && dryRun !== true) {
      writeText(configFile, patchedConfig.text);
    }

    return {
      skillStatus: skillWrite.status,
      agentsStatus: agentsWrite.status,
      configStatus: patchedConfig.status,
      resolvedVibeHome: String(vibeHome.getAbsolutePath()),
      resolvedMcpUrl: resolvedMcpUrl,
      configuredMcpUrl: compactMcpUrl,
      tokenConfigured: trim(opts.mcpToken).length > 0,
      noLog: noLog,
      skillPath: String(skillFile.getAbsolutePath()),
      agentsPath: String(agentsFile.getAbsolutePath()),
      configPath: String(configFile.getAbsolutePath()),
      replaceConfig: replaceConfig,
      warnings: warnings,
      nextSteps: [
        "Run Vibe with VIBE_HOME=" + String(vibeHome.getAbsolutePath()) + " for isolated generation runs.",
        "Provide MISTRAL_API_KEY through the shell environment or CI secret store before launching Vibe.",
        "Ask Vibe to use the convertigo-vibe-generalist skill and the Convertigo MCP server.",
        "For headless loops, pass --agent auto-approve --trust and repeat --enabled-tools once per allowed tool."
      ],
      dryRun: dryRun
    };
  };
})();

if (C8O.setupVibe.autoRun !== false) {
  var setupVibeResult = C8O.setupVibe.run({
    vibeHome: (typeof vibeHome !== "undefined") ? vibeHome : "",
    mcpUrl: (typeof mcpUrl !== "undefined") ? mcpUrl : "",
    mcpToken: (typeof mcpToken !== "undefined") ? mcpToken : "",
    mcpNoLog: (typeof mcpNoLog !== "undefined") ? mcpNoLog : "",
    dryRun: (typeof dryRun !== "undefined") ? dryRun : false,
    replaceConfig: (typeof replaceConfig !== "undefined") ? replaceConfig : false
  });
}

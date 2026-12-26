// Local Claude Code onboarding for lib_ConvertigoMCP.
// Generates the managed Convertigo skills and, when requested, declares the
// Convertigo MCP server in the .claude.json that Claude Code actually reads.
if (typeof C8O === "undefined") {
  var C8O = {};
}

C8O.setupCodex = C8O.setupCodex || {};
C8O.setupCodex.autoRun = false;
include("js/setup_codex.js");

C8O.setupClaude = C8O.setupClaude || {};

(function () {
  var helpers = C8O.setupCodex._helpers;
  var trim = helpers.trim;
  var CLAUDE_STATE_FILE = ".claude.json";

  function expandHome(raw) {
    if (raw === "~") {
      return helpers.userHomeDirectory();
    }
    if (raw.indexOf("~/") === 0 || raw.indexOf("~\\") === 0) {
      return helpers.userHomeDirectory() + raw.substring(1);
    }
    return raw;
  }

  function environmentConfigDir() {
    try {
      return trim(Packages.java.lang.System.getenv("CLAUDE_CONFIG_DIR"));
    } catch (_ignoreEnv) {
      return "";
    }
  }

  // Claude Code keeps skills and its .claude.json state in CLAUDE_CONFIG_DIR when
  // that variable is set. Without it, skills live in ~/.claude/skills but the
  // state file, which holds mcpServers, is ~/.claude.json in the home directory.
  // An explicit claudeHome is treated as a CLAUDE_CONFIG_DIR, as the Agent
  // Bridge uses it for isolated homes.
  C8O.setupClaude._resolveLayout = function (input) {
    var File = Packages.java.io.File;
    var raw = trim(input);
    if (!raw.length) {
      raw = environmentConfigDir();
    }
    if (raw.length) {
      var configDir = new File(expandHome(raw)).getCanonicalFile();
      return { home: configDir, skillsDir: new File(configDir, "skills"), stateFile: new File(configDir, CLAUDE_STATE_FILE) };
    }
    var userHome = new File(helpers.userHomeDirectory()).getCanonicalFile();
    var defaultDir = new File(userHome, ".claude");
    return { home: defaultDir, skillsDir: new File(defaultDir, "skills"), stateFile: new File(userHome, CLAUDE_STATE_FILE) };
  };

  function buildClaudeSkillMarkdown(mcpUrl) {
    return C8O.setupCommon.buildSkillMarkdown("claude", mcpUrl);
  }

  function buildClaudeNoCodeSkillMarkdown(mcpUrl) {
    return String(helpers.buildNoCodeSkillMarkdown(mcpUrl)).replace(/`_setupCodex`/g, "`_setupClaude`");
  }

  function parseJsonSafe(text, fallback) {
    try {
      var parsed = JSON.parse(String(text));
      return parsed === null || typeof parsed !== "object" ? fallback : parsed;
    } catch (_ignoreJson) {
      return fallback;
    }
  }

  // noLog true writes X-Convertigo-No-Log on the convertigo server, false removes it,
  // undefined leaves it as found. A Bridge-owned entry keeps the header the Bridge chose.
  function patchClaudeState(existingText, mcpUrl, mcpToken, warnings, enableFlow, noLog) {
    var state = parseJsonSafe(existingText, null);
    var created = state === null;
    if (state === null) {
      state = {};
    }
    if (!state.mcpServers || typeof state.mcpServers !== "object") {
      state.mcpServers = {};
    }
    var token = trim(mcpToken);
    var patchServer = function (name, url, serverNoLog) {
      var previous = state.mcpServers[name] && typeof state.mcpServers[name] === "object" ? state.mcpServers[name] : {};
      var previousHeaders = previous.headers && typeof previous.headers === "object" ? previous.headers : {};
      var headers = {};
      for (var key in previousHeaders) {
        if (Object.prototype.hasOwnProperty.call(previousHeaders, key)) {
          headers[key] = previousHeaders[key];
        }
      }
      headers["X-Convertigo-Guidance-Version"] = C8O.MCP_GUIDANCE_VERSION;
      headers["X-Convertigo-Agent-Provider"] = "claude";
      if (token.length) {
        headers.Authorization = "Bearer " + token;
      } else if (!trim(headers.Authorization).length) {
        warnings.push("No MCP bearer token was provided for " + name + "; add an Authorization: Bearer header before using the protected MCP endpoint.");
      }
      // Same cross-project contract as _setupVibe (see AGENT.md, "Who owns the
      // managed MCP url"): a url carrying `from_bridge=true` belongs to
      // lib_ConvertigoAgentBridge and is kept as it is; the headers below are
      // still ours to repair. Without the marker the url is rewritten exactly
      // as before.
      var previousUrl = trim(previous.url);
      var keepUrl = /(^|[?&])from_bridge=true(&|#|$)/i.test(previousUrl);
      if (!keepUrl && (serverNoLog === true || serverNoLog === false)) {
        for (var headerName in headers) {
          if (Object.prototype.hasOwnProperty.call(headers, headerName) && headerName.toLowerCase() === "x-convertigo-no-log") {
            delete headers[headerName];
          }
        }
        if (serverNoLog === true) {
          headers["X-Convertigo-No-Log"] = "true";
        }
      }
      state.mcpServers[name] = {
        type: "http",
        url: keepUrl ? previousUrl : url,
        headers: headers
      };
    };
    patchServer("convertigo", mcpUrl, noLog);
    if (enableFlow === true) {
      patchServer("convertigo-flow", helpers.flowMcpUrl(mcpUrl));
    }
    var nextText = JSON.stringify(state, null, 2) + "\n";
    var normalizedExisting = String(existingText == null ? "" : existingText).replace(/\n+$/, "\n");
    return {
      status: nextText === normalizedExisting ? "unchanged" : (created ? "created" : "updated"),
      text: nextText,
      tokenConfigured: token.length > 0
    };
  }

  C8O.setupClaude.run = function (options) {
    var File = Packages.java.io.File;
    var opts = options || {};
    var warnings = [];
    var dryRun = C8O.util.toBoolean(opts.dryRun, false) === true;
    var configureMcp = C8O.util.toBoolean(typeof opts.configureMcp === "undefined" || String(opts.configureMcp).length === 0 ? true : opts.configureMcp, true) === true;
    var layout = C8O.setupClaude._resolveLayout(opts.claudeHome);
    var claudeHome = layout.home;
    var resolvedMcpUrl = helpers.deriveMcpUrl(opts.mcpUrl, warnings);
    var compactMcpUrl = helpers.configuredMcpUrl(resolvedMcpUrl);
    var enableFlow = helpers.flowCapabilityAvailable();
    var noLog = C8O.util.mcpNoLogEnabled(opts.mcpNoLog);
    var skillsDir = layout.skillsDir;
    var generalistSkillFile = new File(new File(skillsDir, "convertigo-generalist"), "SKILL.md");
    var noCodeSkillDir = new File(skillsDir, "convertigo-nocode");
    var noCodeSkillFile = new File(noCodeSkillDir, "SKILL.md");
    var stateFile = layout.stateFile;
    var noCodeSkillContent = buildClaudeNoCodeSkillMarkdown(resolvedMcpUrl);
    var generalistWrite = helpers.writeManagedFile(generalistSkillFile, buildClaudeSkillMarkdown(resolvedMcpUrl), dryRun);
    var previousNoCodeSkill = helpers.readTextIfExists(noCodeSkillFile);
    var noCodeWrite = helpers.writeManagedFile(noCodeSkillFile, noCodeSkillContent, dryRun);
    // the drawers its SKILL.md names, next to it (setup_codex.js)
    var noCodeDrawerWrite = helpers.writeNoCodeSkillDrawers(noCodeSkillDir, noCodeSkillContent, previousNoCodeSkill,
      helpers.buildNoCodeSkillDrawers(noCodeSkillContent, warnings), dryRun, warnings);
    var noCodeStatus = helpers.combineSkillStatuses([noCodeWrite.status].concat(noCodeDrawerWrite.statuses));
    var combinedSkillStatus = helpers.combineSkillStatuses([generalistWrite.status, noCodeStatus]);

    var configStatus = "skipped";
    var tokenConfigured = false;
    if (configureMcp) {
      var existing = helpers.readTextIfExists(stateFile);
      var patched = patchClaudeState(existing, compactMcpUrl, opts.mcpToken, warnings, enableFlow, noLog);
      configStatus = patched.status;
      tokenConfigured = patched.tokenConfigured;
      if (patched.status !== "unchanged" && dryRun !== true) {
        helpers.writeText(stateFile, patched.text);
      }
    }

    var result = {
      skillStatus: combinedSkillStatus,
      configStatus: configStatus,
      configureMcp: configureMcp,
      resolvedClaudeHome: String(claudeHome.getAbsolutePath()),
      resolvedMcpUrl: resolvedMcpUrl,
      configuredMcpUrl: compactMcpUrl,
      tokenConfigured: tokenConfigured,
      noLog: configureMcp ? noLog : null,
      configPath: String(stateFile.getAbsolutePath()),
      skillPath: String(generalistSkillFile.getAbsolutePath()),
      skillPaths: {
        generalist: String(generalistSkillFile.getAbsolutePath()),
        nocode: String(noCodeSkillFile.getAbsolutePath())
      },
      skills: {
        generalist: { slug: "convertigo-generalist", status: generalistWrite.status, path: String(generalistSkillFile.getAbsolutePath()) },
        nocode: { slug: "convertigo-nocode", status: noCodeStatus, path: String(noCodeSkillFile.getAbsolutePath()),
          drawers: noCodeDrawerWrite.drawers, removedDrawers: noCodeDrawerWrite.removed }
      },
      warnings: warnings,
      nextSteps: [
        "Start a new Claude Code session so the updated skills and MCP configuration are loaded.",
        "Run `claude mcp list` to confirm the convertigo server is connected.",
        "Invoke the convertigo-generalist or convertigo-nocode skill for the current Convertigo surface."
      ],
      dryRun: dryRun
    };
    if (enableFlow) {
      result.resolvedFlowMcpUrl = helpers.flowMcpUrl(resolvedMcpUrl);
      result.configuredFlowMcpUrl = helpers.flowMcpUrl(compactMcpUrl);
    }
    return result;
  };
})();

if (C8O.setupClaude.autoRun !== false) {
  var setupClaudeResult = C8O.setupClaude.run({
    claudeHome: (typeof claudeHome !== "undefined") ? claudeHome : "",
    mcpUrl: (typeof mcpUrl !== "undefined") ? mcpUrl : "",
    mcpToken: (typeof mcpToken !== "undefined") ? mcpToken : "",
    mcpNoLog: (typeof mcpNoLog !== "undefined") ? mcpNoLog : "",
    dryRun: (typeof dryRun !== "undefined") ? dryRun : false,
    configureMcp: (typeof configureMcp !== "undefined") ? configureMcp : true
  });
}

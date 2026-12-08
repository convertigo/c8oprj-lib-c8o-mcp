/*
 * Shared skill generator for the Convertigo agent harnesses.
 *
 * Three layers:
 *  1. a short per-harness bootstrap defined here (tool naming, transport
 *     quirks, resource reads, file locations),
 *  2. one common Convertigo skill stored as Markdown in
 *     resources/convertigo_common_skill.md and installed identically by
 *     _setupCodex, _setupVibe and _setupClaude,
 *  3. the specialised guides, which stay MCP resources read on demand.
 *
 * This file is part of the guidance fingerprint (see js/guidance_version.js),
 * so any change to a bootstrap automatically changes C8O.MCP_GUIDANCE_VERSION.
 */

if (typeof C8O === "undefined" || typeof C8O.project === "undefined") {
  include("js/util.js");
}
include("js/catalog_loader.js");
include("js/guidance_version.js");

C8O.setupCommon = C8O.setupCommon || {};

(function () {
  var COMMON_SKILL_FILE = "convertigo_common_skill.md";
  var TASK_ROUTES_FILE = "convertigo_task_routes.json";
  var LEGACY_CLI_SKILL_FILE = "convertigo_legacy_cli_skill.md";
  var YAML_EDITING_GUIDE = "convertigo://guides/yaml-editing";

  function trim(value) {
    return value == null ? "" : String(value).replace(/^\s+|\s+$/g, "");
  }

  // Per-harness bootstrap. Keep each `bootstrap` array short: only what is
  // specific to the harness. Everything else belongs to the common skill.
  var HARNESSES = {
    codex: {
      id: "codex",
      label: "OpenAI Codex CLI",
      skillSlug: "convertigo-generalist",
      setupSequence: "_setupCodex",
      description: "Bootstrap Codex for general Convertigo work. Use it to discover Convertigo MCP guides first, choose between exploratory work and the CRUD fast path, and apply the correct naming and viewer rules.",
      readsMcpResources: true,
      copyResourceSkills: false,
      bootstrap: [
        "- Harness: OpenAI Codex CLI. The Convertigo MCP server is declared in `~/.codex/config.toml` under `[mcp_servers.convertigo]`; this skill lives in `~/.codex/skills/convertigo-generalist/SKILL.md`.",
        "- Codex exposes MCP tools under their plain MCP name on the `convertigo` server, so the tool ids used in this skill (`project-list`, `databaseobject-tree-apply`, `batch-call`, ...) are the names you call.",
        "- Codex reads MCP resources natively. Read a `convertigo://...` guide directly with the MCP resource read of the `convertigo` server; do not list catalogs when the route already names the URI.",
        "- Codex may issue several MCP calls in one turn. Group independent or ordered source-object changes into one `batch-call` with `{calls:[{tool:\"databaseobject-tree-apply\",arguments:{...}}],onError:\"stop\",optimizeMutations:true}`; the optimized batch performs one final refresh, save, and mobile-builder notification. Nested `calls[].tool` values are plain MCP tool ids. Keep the default compact response and use `responseDetail:\"full\"` only to diagnose a batch failure.",
        "- Named core tools in this skill are already routed. Do not inspect `ALL_TOOLS` to rediscover `batch-call`, `mobile-builder-open`, `log-view`, or browser tools.",
        "- Delegate functional and visual browser proofs to a verifier sub-agent, `subagent-run` with `profile:\"verifier\"` (or `browser-verify`): one call with the paths in plain language and the acceptance checks; its vision model drives the Studio viewer and returns a short report (see `convertigo://guides/common/subagents` and `convertigo://guides/common/proof`). The managed Playwright MCP server stays for a quick look: `playwright.browser_tabs({action:\"list\"})`, then `playwright.browser_find({text:\"<visible text>\"})`, and `playwright.browser_evaluate({function:\"...\"})` only when DOM state or timing must be measured.",
        "- If Codex is not yet configured for Convertigo, run the local Studio sequence `_setupCodex` from the lib_ConvertigoMCP project."
      ]
    },
    vibe: {
      id: "vibe",
      label: "Mistral Vibe CLI",
      skillSlug: "convertigo-vibe-generalist",
      setupSequence: "_setupVibe",
      description: "Route Mistral Vibe Convertigo work to the smallest provider-neutral MCP resource set and keep all project authoring inside Convertigo MCP tools.",
      readsMcpResources: false,
      copyResourceSkills: false,
      bootstrap: [
        "- Harness: Mistral Vibe CLI (ACP); MCP server `Convertigo` in `~/.vibe/config.toml`; this skill in `~/.vibe/skills/convertigo-vibe-generalist/SKILL.md`. A tool id of this skill is called `Convertigo_<tool-id>` (`Convertigo_project-save`).",
        "- Vibe calls these tools from `run_typescript` as `tools.mcp_Convertigo.<tool_id>(args)` (`-` written `_`). Before their first use, load the declarations of a lot's tools in one call (10 names at most), `search_tool_functions({mode:\"details\", functions:[\"mcp_Convertigo.databaseobject_tree_get\", ...]})`, not one `best_match` per tool.",
        "- Every `run_typescript` call is one more request that reads your whole context again. In one program the awaits run in order: chain dependent steps there (a write, its save, the call that proves it) and read independent things with `Promise.all`. The calls of one message run concurrently.",
        "- No native MCP resource read: read an exact guide URI with `Convertigo_requestable-execute` `{requestable:\"lib_ConvertigoMCP.mcp_resources_read\", variables:{uri:\"<exact-uri>\"}}` (`uri`, never `path`, never an external HTTP URL); the text is at `result.payload.result.contents[0].text`. One guide summary or exact drawer per call; old URIs redirect to the short summaries. Adapter details: `convertigo://guides/vibe/calls`; binding failures: `convertigo://guides/vibe/bindings`.",
        "- Vibe saves a script's result to a file past 16 000 characters (JSON indented by 2) and shows an excerpt; the MCP answers a longer one in pages (`partialAnswer`, below).",
        "- MCP arguments are structured values: `tree` an object, `calls` an array, never serialized text. Backslash-escaped quotes or an empty generated binding in a readback mean it was serialized twice: resend it structured.",
        "- Tool economy (`convertigo://guides/common/batching`): tree shortcuts, steps sourced by name, a large lot in one `Convertigo_batch-call` with a script-generated `callsFile`. Nested `calls[].tool` values are unprefixed MCP ids (`databaseobject-tree-apply`).",
        "- Keep your `todo` list current on a long task (one item per lot or step, the current one in_progress): the user sees it as the plan of the turn and nothing else of your progress. Update it with each PROGRESS.md write.",
        "- Filter in the script and return only what you look for, as values, never only its keys: `return r.tree.children.map(c => ({q: c.qname, c: c.className}))`, names and QNames of a large tree first, then the properties you need. Never return `JSON.stringify(r)` or a `.slice()` of it (escaped and cut). An answer over 14 000 characters comes as its first page, `partialAnswer`: in the same program read pages 2 to `pages` with `tools.mcp_Convertigo.answer_page({answerId, page})`, join every page's `partialAnswer.text` in order, `JSON.parse` it and return what you need; `remaining`, a next page or a cursor say what to ask next. After a result saved to a file, call the tool again narrower (deeper target, `childrenDepth:1`, `filter`), never read the file with bash or jq.",
        "- Read trees with `properties:\"changed\"`; `\"all\"` adds every default, for one node whose whole value you need (`childrenDepth:0`).",
        "- `browser_wait_for` (a Playwright tool) takes `time` in seconds, 30 at most: `{time: 2}`, never milliseconds such as 2000, which waits the whole 30 s. To wait for a page, pass a `text` it shows.",
        "- A `run_typescript` program stops after 60 s, and a Convertigo call from it fails after about one minute: one waiting call per program. Wait for the mobile builder with `timeoutSec` 45 or less, then `Convertigo_mobile-builder-open` again with `stateOnly:true` while it builds.",
        "- Browser proof is available only when a browser-control MCP server is configured for this Vibe home; otherwise report the result as implemented but functionally unvalidated.",
        "- Whatever your model, delegate functional and visual browser proofs to a verifier sub-agent, `Convertigo_subagent-run` with `profile:\"verifier\"`: its vision model drives the viewer through the Ionic selects and inputs and the Studio's build widget that make your own Playwright clicks time out (30 s each); GLM models of the gateway have no image input. Run it once per lot with every path and check of the lot, not after each small change nor by hand. To look at one screenshot yourself: `browser_take_screenshot` with a `filename` (else the image goes to your model), then `Convertigo_image-describe` with `path` and a precise `question`.",
        "- Delegate every build that creates objects (a page, sequences, transactions, tests) to a constructor sub-agent, `Convertigo_subagent-run` with `profile:\"constructor\"`, `task` and `inputs.project`: it builds, proves and saves the lot in its own GLM session and reports the QNames it created; read them back and prove the lot with a verifier run. Keep only small edits of existing objects for yourself.",
        "- A sub-agent call answers within about 50 s: while it answers `status:\"running\"`, call it again with `runId` alone until the report comes.",
        "- Isolated runs: a task-local `VIBE_HOME`, `enabled_skills = [\"convertigo-vibe-generalist\"]`, no copied API keys or `.env`, no edits to the Codex `convertigo-generalist` skill; `--enabled-tools` once per tool, never a comma-separated list."
      ]
    },
    claude: {
      id: "claude",
      label: "Claude Code",
      skillSlug: "convertigo-generalist",
      setupSequence: "_setupClaude",
      description: "Bootstrap Claude Code for general Convertigo work. Use it to discover Convertigo MCP guides first, choose between exploratory work and the CRUD fast path, and apply the correct naming and viewer rules.",
      readsMcpResources: true,
      copyResourceSkills: false,
      bootstrap: [
        "- Harness: Claude Code. The Convertigo MCP server is declared as `convertigo` in `~/.claude.json` (or `$CLAUDE_CONFIG_DIR/.claude.json` when `CLAUDE_CONFIG_DIR` is set); this skill lives in `~/.claude/skills/convertigo-generalist/SKILL.md` (or under `$CLAUDE_CONFIG_DIR/skills`).",
        "- Claude Code namespaces MCP tools: every tool id used in this skill is called as `mcp__convertigo__<tool-id>`, for example `mcp__convertigo__project-list` or `mcp__convertigo__batch-call`.",
        "- Claude Code reads MCP resources natively. Read a `convertigo://...` guide with the MCP resource tool of the `convertigo` server instead of guessing its content.",
        "- Claude Code may issue several MCP calls in one turn. Group independent or ordered source-object changes into one `batch-call`; nested `calls[].tool` values are plain MCP tool ids without the `mcp__convertigo__` prefix.",
        "- Studio viewer automation is not available in a Claude Code session unless a browser-control MCP server is configured separately. When browser proof is impossible, report the result as implemented but functionally unvalidated.",
        "- If Claude Code is not yet configured for Convertigo, run the local Studio sequence `_setupClaude` from the lib_ConvertigoMCP project."
      ]
    },
    generic: {
      id: "generic",
      label: "Unknown harness",
      skillSlug: "convertigo-generalist",
      setupSequence: "_setupCodex",
      description: "Bootstrap an unidentified coding agent for general Convertigo work through the Convertigo MCP server.",
      readsMcpResources: false,
      copyResourceSkills: true,
      bootstrap: [
        "- Harness: unknown. WARNING: this bootstrap was generated without a harness-specific adapter, so tool naming, transport limits, and resource reads were not verified for this agent.",
        "- Discover the real Convertigo tool names once from the live catalog (`tools/list` or the host tool list) before the first call. Tool ids in this skill are the plain MCP names; your host may prefix or namespace them.",
        "- If the host can read MCP resources, read `convertigo://...` guides directly. Otherwise read them through the tool `requestable-execute` with `requestable:\"lib_ConvertigoMCP.mcp_resources_read\"` and `variables:{uri:\"<exact-uri>\"}`, or from the specialised skill files copied next to this skill at install time.",
        "- A copied guide lives in the skill folder named after its URI: `convertigo://guides/<a>/<b>` is `guides-<a>-<b>/SKILL.md` (`convertigo://guides/ngx/events` is `guides-ngx-events/SKILL.md`) and `convertigo://resources/<name>` is `<name>/SKILL.md`.",
        "- Assume the MCP transport is serial until proven otherwise: issue one Convertigo tool call per assistant message.",
        "- Ask the user before the first project mutation, and report which harness you are so a dedicated bootstrap can be added to lib_ConvertigoMCP."
      ]
    }
  };

  function readProjectFile(folder, name) {
    return String(c8oReadCatalogFile(folder, name));
  }

  C8O.setupCommon.readProjectFile = readProjectFile;

  C8O.setupCommon.harness = function (harnessId) {
    var key = trim(harnessId).toLowerCase();
    return HARNESSES[key] || HARNESSES.generic;
  };

  C8O.setupCommon.harnessIds = function () {
    var ids = [];
    for (var key in HARNESSES) {
      if (Object.prototype.hasOwnProperty.call(HARNESSES, key)) {
        ids.push(key);
      }
    }
    return ids;
  };

  C8O.setupCommon.bootstrapLines = function (harnessId) {
    return C8O.setupCommon.harness(harnessId).bootstrap.slice(0);
  };

  C8O.setupCommon.commonSkillTemplate = function () {
    return C8O.setupCommon.readProjectFile("resources", COMMON_SKILL_FILE);
  };

  function routeList(values) {
    var items = values && values.length ? values : [];
    var formatted = [];
    for (var i = 0; i < items.length; i++) {
      formatted.push("`" + trim(items[i]) + "`");
    }
    return formatted.join(" -> ");
  }

  C8O.setupCommon.taskRouteLines = function () {
    var catalog = JSON.parse(C8O.setupCommon.readProjectFile("resources", TASK_ROUTES_FILE));
    if (!catalog || !catalog.routes || !catalog.routes.length) {
      throw new Error("Convertigo task route catalog has no routes.");
    }
    var lines = [];
    for (var i = 0; i < catalog.routes.length; i++) {
      var route = catalog.routes[i] || {};
      if (!trim(route.id).length || !trim(route.match).length || !route.required || !route.required.length) {
        throw new Error("Invalid Convertigo task route at index " + i + ".");
      }
      // Full matching/fallback prose stays in the route resource. The installed
      // skill is a compact index, not another copy of every guide.
      var line = "- `" + route.id + "`: " + routeList(route.required) + ".";
      lines.push(line);
    }
    return lines;
  };

  C8O.setupCommon.commonSkillBody = function (harnessId) {
    var harness = C8O.setupCommon.harness(harnessId);
    var values = {
      GUIDANCE_VERSION: String(C8O.MCP_GUIDANCE_VERSION),
      SETUP_SEQUENCE: harness.setupSequence,
      TASK_ROUTES: C8O.setupCommon.taskRouteLines().join("\n")
    };
    var text = C8O.setupCommon.commonSkillTemplate().replace(/\{\{([A-Z_]+)\}\}/g, function (match, key) {
      return Object.prototype.hasOwnProperty.call(values, key) ? values[key] : match;
    });
    return text.replace(/\s+$/, "");
  };

  C8O.setupCommon.buildSkillMarkdown = function (harnessId, mcpUrl) {
    var harness = C8O.setupCommon.harness(harnessId);
    var header = [
      "---",
      "name: " + harness.skillSlug,
      "description: " + harness.description,
      "---",
      "",
      "# Convertigo Generalist (" + harness.label + ")",
      "",
      "Layer 1 of this skill is the harness bootstrap below. Layer 2 is the common Convertigo skill, identical for every harness. Layer 3 are the specialised guides, read on demand the way the bootstrap describes.",
      "",
      "## Harness bootstrap",
      ""
    ].concat(C8O.setupCommon.bootstrapLines(harnessId)).concat([
      "",
      ""
    ]);
    var footer = [
      "",
      "## Local MCP endpoint",
      "",
      "- Expected local MCP entry: `" + trim(mcpUrl) + "`",
      "- Rerun `" + harness.setupSequence + "` for the current MCP endpoint when the endpoint or the guidance version changes.",
      ""
    ];
    return header.join("\n") + C8O.setupCommon.commonSkillBody(harnessId) + "\n" + footer.join("\n");
  };

  // Layer 3 fallback: harnesses that cannot read MCP resources receive the very
  // same guide files as local skill files. Same source, no fork.
  C8O.setupCommon.resourceSkillFiles = function () {
    var index = JSON.parse(C8O.setupCommon.readProjectFile("resources", "resources_index.json"));
    var files = [];
    for (var i = 0; i < index.length; i++) {
      var entry = index[i];
      // the guides of an edit profile reach its conversations through the MCP only; a former URI (aliasOf) is its summary
      if (entry && !trim(entry.aliasOf).length && !trim(entry.profile).length && trim(entry.file).length && /\.md$/i.test(trim(entry.file))) {
        files.push({ uri: trim(entry.uri), file: trim(entry.file), expandGuidance: entry.expandGuidance === true });
      }
    }
    return files;
  };

  // The skill of the c8o command for a legacy-format project edited as files (cli/c8o.mjs, the yaml edit profile): the
  // loop and the commands of resources/convertigo_legacy_cli_skill.md, then the summary of the yaml-editing guide (the
  // rules of the files) put in here, so that the skill and the guide never say two things. Served as the MCP resource
  // convertigo://skills/convertigo-legacy-cli, listed in the yaml profile only (c8o skill reads it).
  C8O.setupCommon.legacyCliSkillMarkdown = function () {
    var index = JSON.parse(C8O.setupCommon.readProjectFile("resources", "resources_index.json"));
    var guide = null;
    for (var i = 0; i < index.length && !guide; i++) {
      if (index[i] && index[i].uri === YAML_EDITING_GUIDE && trim(index[i].file).length) {
        guide = index[i];
      }
    }
    if (!guide) {
      throw new Error("No " + YAML_EDITING_GUIDE + " guide in resources_index.json.");
    }
    // its title is the section's; its own sections go one level down. The summary speaks to an MCP client (it reloads
    // with project-reload and proves with the MCP tools): here the loop of the skill says how c8o checks and loads, so
    // only the rules of the files stay, and a drawer is read with c8o guide <path>
    var summary = trim(C8O.setupCommon.readProjectFile("resources", guide.file).replace(/^# [^\n]*\n/, "")).replace(/^## /gm, "### ");
    var paragraphs = summary.split(/\n\n+/);
    if (paragraphs.length < 3 || !/^Read this before changing a project/.test(paragraphs[0]) || !/^Write only /.test(paragraphs[1]) ||
        !/ After the reload, [^\n]*$/.test(paragraphs[1])) {
      throw new Error("The summary of " + YAML_EDITING_GUIDE + " changed: adapt legacyCliSkillMarkdown to it.");
    }
    paragraphs.shift();
    paragraphs[0] = paragraphs[0].replace(/ After the reload, [^\n]*$/, "");
    var rules = paragraphs.join("\n\n").replace(/`convertigo:\/\/guides\/([^`]+)`/g, "`c8o guide $1`");
    var text = C8O.setupCommon.readProjectFile("resources", LEGACY_CLI_SKILL_FILE).replace(/\{\{([A-Z_]+)\}\}/g, function (match, key) {
      return key === "YAML_EDITING" ? rules : key === "GUIDANCE_VERSION" ? String(C8O.MCP_GUIDANCE_VERSION) : match;
    });
    return text.replace(/\s+$/, "") + "\n";
  };

  C8O.setupCommon.copyResourceSkills = function (skillsDir, harnessId, dryRun, writeManagedFile) {
    var harness = C8O.setupCommon.harness(harnessId);
    var copied = [];
    if (harness.copyResourceSkills !== true) {
      return copied;
    }
    var File = Packages.java.io.File;
    var files = C8O.setupCommon.resourceSkillFiles();
    for (var i = 0; i < files.length; i++) {
      var entry = files[i];
      // Keep the directory in the slug: drawers from different guides often
      // share a basename such as overview.md or proof.md.
      var slug = trim(entry.file).replace(/\.md$/i, "").replace(/[\\\/_]/g, "-");
      var target = new File(new File(skillsDir, slug), "SKILL.md");
      var content = C8O.setupCommon.readProjectFile("resources", entry.file);
      if (entry.expandGuidance) {
        content = content.replace(/\{\{GUIDANCE_VERSION\}\}/g, String(C8O.MCP_GUIDANCE_VERSION))
          .replace(/\{\{SETUP_SEQUENCE\}\}/g, harness.setupSequence)
          .replace(/\{\{TASK_ROUTES\}\}/g, "Read `convertigo://resources/convertigo-task-routes` for the current routes.");
      }
      writeManagedFile(target, content, dryRun);
      copied.push(slug);
    }
    return copied;
  };
})();

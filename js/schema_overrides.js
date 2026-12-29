if (typeof C8O === "undefined") {
  var C8O = {};
}

C8O.schemaOverrides = C8O.schemaOverrides || {};

(function () {
  function cloneObject(value, fallback) {
    try {
      return JSON.parse(JSON.stringify(value));
    } catch (_ignoreClone) {
      return fallback;
    }
  }

  function defaultObjectSchema() {
    return {
      type: "object",
      properties: {},
      additionalProperties: false
    };
  }

  function tagsInputSchema(mutation) {
    var schema = {
      type: "object",
      properties: {
        scope: { type: "string", enum: ["projectObjects", "workspaceProjects"], description: "projectObjects edits sequence tags in project; workspaceProjects edits local project organization." },
        project: { type: "string", description: "Required for projectObjects. Exact loaded project name, never a storage path." }
      },
      required: ["scope"],
      additionalProperties: false,
      allOf: [{ if: { properties: { scope: { const: "projectObjects" } } }, then: { required: ["project"] } }]
    };
    if (!mutation) {
      schema.properties.referenceProject = { type: "string", description: "Optional workspaceProjects preview of direct and indirect project references." };
      return schema;
    }
    schema.properties.revision = { type: "string", description: "Exact revision from tags-get or the preceding tags-apply. Stale or missing revisions are rejected." };
    schema.properties.action = { type: "string", enum: ["create", "update", "delete", "assign", "remove", "clear", "transfer", "reorder", "share", "republish", "resolve", "createFromReferences"], description: "One generic tag-domain command." };
    schema.properties.input = {
      type: "object",
      description: "Command object. create/update: definition and id for update. Memberships: canonical targets and ordered tagIds. delete: id, confirmed:true, memberCount. Flow configs: definition.metadata.flow.configs, using names advertised by tags-get. Preserve unavailable metadata when updating.",
      properties: {
        id: { type: "string" },
        definition: { type: "object", additionalProperties: true },
        targets: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 1000 },
        tagIds: { type: "array", items: { type: "string" }, description: "Explicit membership order, never alphabetically sorted." },
        confirmed: { type: "boolean" },
        memberCount: { type: "integer", minimum: 0 },
        fromTagId: { type: "string" },
        shared: { type: "boolean" },
        fromProject: { type: "string" },
        alignSources: { type: "boolean" },
        project: { type: "string", description: "createFromReferences root project." }
      },
      additionalProperties: false
    };
    schema.required.push("revision", "action", "input");
    return schema;
  }

  function batchCallInputSchema() {
    return {
      type: "object",
      properties: {
        calls: {
          type: "array",
          description: "Ordered tool calls. Each item uses {tool, arguments?, id?}; ids can be referenced later in the batch.",
          items: {
            type: "object",
            properties: {
              id: {
                type: "string",
                description: "Optional local id. Later calls can reference it through $ref substitutions."
              },
              tool: {
                type: "string",
                description: "MCP tool name, for example project-list or databaseobject-tree-get."
              },
              arguments: {
                type: "object",
                description: "Arguments object sent to the target tool.",
                additionalProperties: true
              }
            },
            required: ["tool"],
            additionalProperties: false
          }
        },
        callsFile: {
          type: "string",
          description: "Instead of calls: path of a .json file holding the calls array (or {calls:[...]}), in the temporary folder of the conversation (each turn names it) or under the Convertigo projects workspace. Use it for large generated batches so they are not re-typed as arguments. Absolute, or relative to the projects workspace."
        },
        onError: {
          type: "string",
          enum: ["stop", "continue"],
          description: "Allowed values: stop or continue. stop aborts on the first failure; continue records failures and keeps running.",
          default: "stop"
        },
        resumeFrom: {
          type: "string",
          description: "Zero-based call index to resume from after a previous partial run."
        },
        executionId: {
          type: "string",
          description: "Opaque execution id returned by a previous batch run."
        },
        optimizeMutations: {
          type: "boolean",
          description: "Default true. Defers refresh, save, and mobile-builder finalization until the batch ends.",
          default: true
        },
        reveal: {
          type: "boolean",
          description: "Set true when host UI reveal mode is enabled. The batch propagates reveal to supported calls and, for optimized tree mutations, reveals the final touched object after the deferred Studio refresh.",
          default: false
        },
        responseDetail: {
          type: "string",
          enum: ["compact", "full"],
          description: "Default compact. Compact keeps complete call payloads for reads, summarizes mutation payloads (touched objects as touchedCount + touchedRoots instead of every QName), and emits lightweight reference pointers instead of duplicating results. Use full only for detailed diagnostics.",
          default: "compact"
        }
      },
      required: [],
      additionalProperties: false
    };
  }

  function propertyEntrySchema() {
    return {
      type: "object",
      properties: {
        name: { type: "string", description: "Property name as returned by tree-get." },
        key: { type: "string", description: "Alias of name." },
        property: { type: "string", description: "Alias of name." },
        value: { description: "Property value. Keep the same shape returned by tree-get for structured values." },
        newValue: { description: "Alias of value." }
      },
      additionalProperties: true
    };
  }

  function propertiesInputSchema() {
    return {
      description: "Property updates as either a simple name/value map or an array of property entries from tree-get. UI identifier values must be valid TypeScript identifiers (for example clockDisplay, never clock-display). scriptContent is one atomic string: mode=merge does not merge its internal Begin/End sections, so preserve the complete value returned by tree-get and edit only the intended sections.",
      oneOf: [
        {
          type: "object",
          additionalProperties: true
        },
        {
          type: "array",
          items: propertyEntrySchema()
        }
      ]
    };
  }

  function treeNodeSchema() {
    return {
      type: "object",
      properties: {
        id: { type: "string", description: "Optional id of this node in the answer. To source a step of the same sequence, name it: sourceDefinition {\"step\":\"<step name>\",\"xpath\":\"./document\"}; no id or priority is needed." },
        name: { type: "string", description: "Object name when creating or matching a child." },
        className: {
          type: "string",
          description: "Object class token. For NGX dynamic entries, keep the logical form such as ngx.components.UIDynamicElement#Button."
        },
        properties: propertiesInputSchema(),
        children: {
          type: "array",
          description: "Child nodes to create or upsert below this node. When at=inside/before/after, tree itself must be the single node to create and include className and name; do not submit a children-only wrapper. Use separate batch-call entries to create siblings.",
          items: { type: "object", additionalProperties: true }
        }
      },
      additionalProperties: true
    };
  }

  function databaseobjectTreeGetInputSchema() {
    return {
      type: "object",
      properties: {
        target: { type: "string", description: "Existing QName. Case-sensitive. Required (or its alias qname)." },
        qname: { type: "string", description: "Alias of target." },
        project: { type: "string", description: "Alias of target." },
        childrenDepth: {
          type: "integer",
          minimum: 0,
          maximum: 20,
          default: 1,
          description: "Descendant levels to include. 0 returns only the target; default 1; max 20."
        },
        depth: {
          type: "integer",
          minimum: 0,
          maximum: 20,
          description: "Alias of childrenDepth."
        },
        properties: {
          type: "string",
          enum: ["none", "changed", "all"],
          default: "changed",
          description: "Allowed values: none, changed, all. changed keeps only properties that differ from defaults."
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 5000,
          default: 200,
          description: "Maximum nodes returned per call. 1 to 5000; default 200."
        },
        maxValueLength: {
          type: "integer",
          minimum: 0,
          description: "Longest property value returned whole; a longer one is cut in the middle and listed in the node's cutProperties. Default 2000, or 20000 when childrenDepth is 0; 0 returns every value whole."
        },
        _nextCursor: {
          type: "string",
          description: "Opaque cursor from a previous response. Internal pagination token."
        }
      },
      additionalProperties: false
    };
  }

  function databaseobjectTreeApplyInputSchema() {
    return {
      type: "object",
      properties: {
        target: {
          type: "string",
          description: "Existing QName. Case-sensitive. Patched when at=self; used as the anchor when at=inside, before, or after."
        },
        at: {
          type: "string",
          enum: ["self", "inside", "before", "after"],
          default: "self",
          description: "Allowed values: self, inside, before, after. self patches the target (a tree.name other than the target's, same class, renames it first, references in its project included); the others place the input tree relative to it."
        },
        mode: {
          type: "string",
          enum: ["merge", "replace"],
          default: "merge",
          description: "Allowed values: merge or replace. replace also removes children missing from the patched scope, except the own attributes and styles of the elements it patches (kept and named in the answer; one listed with the same attrName replaces an attribute; databaseobject-delete removes one). merge combines object properties, but string properties such as scriptContent are still replaced atomically. A child the tree adds goes where the tree lists it (after its previous sibling, or before the next existing one): in a sequence or a page, that order is the order it runs or shows. Existing children are not moved; the answer warns when the tree lists them in another order."
        },
        tree: Object.assign(treeNodeSchema(), {
          description: "Canonical node payload using the tree-get shape. Read-only top-level fields such as qname, depth, hasChildren, directChildrenCount, subtreeCount, and priority are ignored: the order of children is their order in the tree, never a priority value."
        }),
        reveal: {
          type: "boolean",
          default: false,
          description: "Set true when the host UI reveal mode is enabled, so Studio selects and reveals the patched or created object in the Project Explorer."
        },
        autoSave: {
          type: "boolean",
          default: true,
          description: "Default true: the project is saved after the change. false keeps it in memory, to group several changes before one project-save."
        },
        responseDetail: {
          type: "string",
          enum: ["compact", "full"],
          description: "Default compact: operations report appliedCount and appliedByAction instead of every applied entry, and touchedQNames lists root QNames only. Use full only to diagnose a mutation.",
          default: "compact"
        },
        changeExisting: {
          type: "array",
          items: { type: "string" },
          description: "Only when the user's request asks to change that sequence or transaction itself (its output, fields, SQL or steps), never for a page or a sequence that uses it: its QName, to let a change inside it through. Without it such a change is refused; once named, later changes to it in this conversation pass."
        }
      },
      required: ["target", "tree"],
      additionalProperties: false
    };
  }

  function requestableExecuteInputSchema() {
    return {
      type: "object",
      properties: {
        requestable: {
          type: "string",
          description: "Target requestable as <project>[.<connector>].<requestable>, or as the Studio QName <project>.sq:<sequence> or <project>.cn:<connector>.tr:<transaction>."
        },
        variables: {
          description: "Request variables as an object or a JSON string. Non-string values are serialized before execution.",
          oneOf: [
            { type: "string" },
            { type: "object", additionalProperties: true }
          ],
          default: "{}"
        },
        recordSchema: {
          type: "boolean",
          default: false,
          description: "Set true on transactions to update the response schema on disk. Ignored for sequences."
        },
        includeLogs: {
          type: "boolean",
          default: false,
          description: "Set true to append execution logs from this call."
        },
        authenticatedUser: {
          type: "string",
          description: "Optional user to run this call as (what the login sequence passes to context.setAuthenticatedUser, for example an email), for this call only. Without it the call has no authenticated user and sequences marked authenticatedContextRequired answer Authentication required."
        },
        before: {
          description: "Requestables to run first, in order, in the same session as this call: [{\"requestable\": \"<project>.<login sequence>\", \"variables\": {\"user\": \"...\", \"password\": \"...\"}}]. Use it for a call that needs a session another requestable sets (a login that stores the user or a role): a login run by an earlier requestable-execute keeps no session for the next call. The call does not run when one of them answers an error; their session ends with the call.",
          oneOf: [{ type: "array", items: { type: "object", additionalProperties: true } }, { type: "string" }]
        },
        allowDataReset: {
          type: "boolean",
          default: false,
          description: "Set true only when the user's own words ask to empty or reset the data: a transaction that empties or drops a table holding rows (DELETE without WHERE, TRUNCATE, DROP, the seed of an init_schema), directly or through a sequence that calls it, is refused without it. It covers the target of the call only, never before. A request to fix values (cents lost, a wrong label) is not one: UPDATE the rows concerned; deleting and inserting the demo rows again loses the rows the user entered."
        }
      },
      required: ["requestable"],
      additionalProperties: false
    };
  }

  // sql-select: one bounded SELECT on a read-only connection (js/tools_sql_select.js).
  function sqlSelectInputSchema() {
    return {
      type: "object",
      properties: {
        project: { type: "string", description: "Loaded project whose SQL connector holds the data." },
        connector: { type: "string", description: "SQL connector name. Optional when the project has one SQL connector." },
        sql: { type: "string", description: "One SELECT (or WITH ... SELECT) statement with its values written in it, such as SELECT status, COUNT(*) AS n FROM deals GROUP BY status. No {variable}, no write, one statement." },
        maxRows: { type: "integer", minimum: 1, maximum: 500, description: "Rows returned at most: default 50, 500 at most. The answer says when more rows matched (truncated)." }
      },
      required: ["project", "sql"],
      additionalProperties: false
    };
  }

  function sqlSelectOutputSchema() {
    return closedObjectSchema({
      status: { type: "string" },
      project: { type: "string" },
      connector: { type: "string" },
      statement: { type: "string" },
      columns: { type: "array", items: closedObjectSchema({ name: { type: "string" }, type: { type: "string" } }) },
      rows: { type: "array", items: { type: "object", additionalProperties: true } },
      rowCount: { type: "integer" },
      truncated: { type: "boolean" },
      maxRows: { type: "integer" },
      readOnly: { type: "boolean" },
      durationMs: { type: "integer" },
      warnings: { type: "array", items: { type: "string" } },
      note: { type: "string" }
    });
  }

  // seed-proof: a seed run twice between counts of the tables it writes (js/tools_seed_proof.js).
  function seedProofInputSchema() {
    return {
      type: "object",
      properties: {
        requestable: { type: "string", description: "The seed to prove: <project>.<sequence> or <project>.sq:<sequence> (a transaction: <project>.<connector>.<transaction>)." },
        variables: {
          description: "Variables given to each run, as requestable-execute takes them: an object or a JSON string (the demo password the seed needs, for example).",
          oneOf: [{ type: "string" }, { type: "object", additionalProperties: true }]
        },
        authenticatedUser: { type: "string", description: "Optional user each run is made as (what the login sequence passes to context.setAuthenticatedUser), as requestable-execute takes it." },
        tables: {
          description: "Tables to count, as connector.table (60 at most). Default: the tables the SQL transactions reached by the seed insert into, update, merge into or delete from.",
          oneOf: [{ type: "array", items: { type: "string" } }, { type: "string" }]
        }
      },
      required: ["requestable"],
      additionalProperties: false
    };
  }

  function seedProofOutputSchema() {
    var str = { type: "string" };
    var count = { type: ["integer", "null"] };
    return closedObjectSchema({
      status: str,
      requestable: str,
      verdict: { type: "string", enum: ["replayable", "failed"], description: "replayable: both runs answered ok and run 2 left every count as run 1 left it. Report the seed replayable only then." },
      reasons: { type: "array", items: str, description: "Why the verdict is failed: fix the seed, then prove it again." },
      freshRun: { type: "boolean", description: "true when every counted table was empty before run 1: run 1 is also the fresh-server proof." },
      note: str,
      tables: { type: "array", items: closedObjectSchema({ table: str, before: count, afterRun1: count, afterRun2: count, error: str }) },
      tablesOmitted: { type: "integer" },
      runs: { type: "array", items: closedObjectSchema({ run: { type: "integer" }, status: { type: "string", enum: ["ok", "error", "skipped"] }, ms: { type: "integer" }, error: str, note: str }) },
      notCounted: { type: "array", items: closedObjectSchema({ requestable: str, writes: str }), description: "Writes the seed makes that no table count covers (CouchDB, FullSync, HTTP, accounts)." },
      notCountedMore: { type: "integer" },
      warnings: { type: "array", items: str }
    });
  }

  // mobile-builder-build: the production build of an NGX app (js/tools_mobile_builder_build.js).
  function mobileBuilderBuildInputSchema() {
    return {
      type: "object",
      properties: {
        project: { type: "string", description: "Loaded project whose NGX application to build for production (DisplayObjects/mobile)." },
        buildId: { type: "string", description: "buildId of a running build, from a previous answer, to wait for it again. Empty: start a build, or wait for the one already running." },
        waitSec: { type: "integer", minimum: 0, maximum: 40, description: "Seconds to wait for the end of the build: default 40, 40 at most. A longer build answers status running with its buildId." },
        endpoint: { type: "string", description: "URL of the Convertigo server the app is served from, such as https://server/convertigo; its path gives the base href. Default: the application server URL of this engine." }
      },
      required: ["project"],
      additionalProperties: false
    };
  }

  function mobileBuilderBuildOutputSchema() {
    return closedObjectSchema({
      status: { type: "string", enum: ["running", "success", "failed", "stopped", "unsupported"], description: "unsupported: this engine has no production build entry point; the user clicks Build in the Studio." },
      project: { type: "string" },
      buildId: { type: "string", description: "Pass it back with buildId to wait for a running build." },
      started: { type: "boolean", description: "Whether this call started the build." },
      built: { type: "boolean", description: "Whether DisplayObjects/mobile now holds a production build." },
      outputFolder: { type: "string" },
      applicationPath: { type: "string", description: "Path of the built application on the server, ending with DisplayObjects/mobile/." },
      durationMs: { type: "integer" },
      errors: { type: "array", items: { type: "string" }, description: "Error lines of the build (compile errors with their place)." },
      logs: { type: "array", items: { type: "string" }, description: "Last lines of the build output." },
      message: { type: "string" },
      next: { type: "string" }
    });
  }

  function logViewInputSchema() {
    return {
      type: "object",
      properties: {
        filter: { type: "string", description: "Raw LogManager filter expression. Use only when the simpler filters are not enough." },
        text: { type: "string", description: "Full-text filter applied to message and extra fields." },
        q: { type: "string", description: "Alias of text." },
        level: { type: "string", description: "Log level such as trace, debug, info, warn, error, or fatal." },
        category: { type: "string", description: "Log category name." },
        project: { type: "string", description: "Project technical name." },
        requestable: { type: "string", description: "Sequence or transaction name." },
        connector: { type: "string", description: "Connector name." },
        transaction: { type: "string", description: "Transaction name." },
        thread: { type: "string", description: "Java thread name." },
        startDate: { type: "string", description: "Epoch millis or ISO date. Inclusive lower bound." },
        endDate: { type: "string", description: "Epoch millis or ISO date. Inclusive upper bound." },
        since: { type: "string", description: "Alias of startDate." },
        until: { type: "string", description: "Alias of endDate." },
        limit: { type: "integer", minimum: 1, maximum: 500, default: 100, description: "Maximum log lines returned. 1 to 500; default 100." },
        timeoutMs: { type: "integer", minimum: 0, maximum: 10000, default: 200, description: "Max wait time per fetch cycle in milliseconds. 0 disables waiting." },
        fetchSize: { type: "integer", minimum: 20, maximum: 1000, default: 200, description: "Internal LogManager page size per fetch cycle. Increase only for large scans." },
        order: { type: "string", enum: ["newest", "oldest"], default: "newest", description: "newest (default) returns the last lines first, from the last 24 hours unless since is given; oldest reads forward from since." }
      },
      additionalProperties: false
    };
  }

  function topicInputSchema(description) {
    return {
      description: description,
      oneOf: [
        { type: "string" },
        {
          type: "array",
          items: { type: "string" }
        }
      ]
    };
  }

  function marketplaceListInputSchema() {
    return {
      type: "object",
      properties: {
        search: { type: "string", description: "What the app needs, one capability per call, in English or French: table, tableau, liste, chart, graphique, csv, export, pdf, mail, login, calendar, carte... A capability word also lists the libraries that provide it (capabilities, first in entries)." },
        topics: topicInputSchema("Optional topic filter. Accepts a single topic or an array of topic names."),
        limit: { type: "integer", minimum: 1, maximum: 200, default: 20, description: "Maximum entries returned in the final result page. 1 to 200; default 20." },
        maxPages: { type: "integer", minimum: 1, maximum: 100, default: 20, description: "Maximum upstream pages scanned before returning. 1 to 100; default 20." },
        detail: { type: "string", enum: ["compact", "full"], default: "compact", description: "compact returns name, description, topics, status and shared component/action counts; full adds the shared lists and repository URLs." },
        cursor: { type: "string", description: "nextCursor of the previous answer, with the same search, for the next entries. Omit for the first ones." }
      },
      additionalProperties: false
    };
  }

  function marketplaceImportInputSchema() {
    return {
      type: "object",
      properties: {
        project: { type: "string", description: "Marketplace project name. For the standard NGX starter use template_ngxBuilderIonic." },
        importedProjectName: { type: "string", description: "New local project name. Required when the marketplace entry is a starter template. Canonical standard NGX call: {project:\"template_ngxBuilderIonic\", importedProjectName:\"<targetProject>\"}." },
        targetProject: { type: "string", description: "For a library: the project that uses it. The import adds the reference to the library in that project (needed to call its sequences, use its shared components and deploy with it); importing a library and referencing it does not modify the library." }
      },
      required: ["project"],
      additionalProperties: false
    };
  }

  function mobileBuilderOpenInputSchema() {
    return {
      type: "object",
      properties: {
        project: { type: "string", description: "Existing NGX project name. Use the exact project technical name; do not invent prefixes or date suffixes." },
        timeoutSec: { type: "integer", minimum: 0, maximum: 600, default: 45, description: "Seconds to wait for readiness when wait=true. Use 0 for a non-blocking poll. At most 45 (a longer wait is lowered: a tool call longer than about a minute fails on the client side); while the answer says building, call again." },
        logsLimit: { type: "integer", minimum: 5, maximum: 200, default: 40, description: "Maximum builder log lines returned for diagnostics. Default 40; max 200." },
        forceRestart: {
          type: "boolean",
          default: false,
          description: "Set true to restart an already running builder. Use only when the current builder is stuck or on the wrong state."
        },
        browserDebugPort: {
          type: "integer",
          minimum: 1024,
          maximum: 65535,
          description: "Optional exact JxBrowser CDP port reserved by the managed agent host. The integrated MCP transport supplies it automatically. The Electron Studio ignores it: its agent browser has one port for the Studio."
        },
        wait: {
          type: "boolean",
          default: true,
          description: "Set false to request/open the viewer and return immediately. With true, wait for the portable Engine source-generation cycle and, in Studio only, the optional HMR compile cycle."
        },
        stateOnly: {
          type: "boolean",
          default: false,
          description: "Set true to read the current viewer/editor state and URLs without opening, starting, or restarting the builder. Combine with wait=true after frontend mutations to wait for source generation and, in Studio, HMR success or compile_error."
        },
        reveal: {
          type: "boolean",
          default: false,
          description: "Set true when the host UI reveal mode is enabled, so Studio can visibly focus the mobile builder/editor while the agent works."
        }
      },
      required: ["project"],
      additionalProperties: false
    };
  }

  function ragQueryInputSchema() {
    return {
      type: "object",
      properties: {
        question: {
          type: "string",
          description: "Question sent to the Convertigo knowledge base."
        },
        history: {
          type: "string",
          description: "Optional prior conversation turns, usually serialized as JSON."
        },
        prompt: {
          type: "string",
          description: "Optional extra guidance for answer style or scope."
        }
      },
      required: ["question"],
      additionalProperties: false
    };
  }

  function booleanFlagSchema(defaultValue, description) {
    return {
      type: "boolean",
      default: defaultValue,
      description: description
    };
  }

  function integerSchema(minimum, maximum, defaultValue, description) {
    var schema = {
      type: "integer",
      minimum: minimum,
      default: defaultValue,
      description: description
    };
    if (maximum !== null && maximum !== undefined) {
      schema.maximum = maximum;
    }
    return schema;
  }

  function databaseobjectDeleteInputSchema() {
    return {
      type: "object",
      properties: {
        qname: { type: "string", description: "Existing QName. Case-sensitive." },
        target: { type: "string", description: "Alias of qname, as in databaseobject-tree-apply." },
        autoSave: booleanFlagSchema(true, "Set false to keep the deletion in memory and skip project export."),
        refresh: booleanFlagSchema(true, "Set false to skip Studio tree refresh.")
      },
      additionalProperties: false
    };
  }

  function databaseobjectMoveInputSchema() {
    return {
      type: "object",
      properties: {
        qname: { type: "string", description: "Existing QName. Case-sensitive." },
        target: {
          type: "string",
          description: "Existing target QName. Container when position=inside; sibling anchor when position=before or after."
        },
        position: {
          type: "string",
          enum: ["inside", "before", "after"],
          description: "Allowed values: inside, before, after. inside moves under the target; before or after reorders next to it."
        },
        at: { type: "string", enum: ["inside", "before", "after"], description: "Alias of position." },
        autoSave: booleanFlagSchema(true, "Set false to keep the move in memory and skip project export."),
        refresh: booleanFlagSchema(true, "Set false to skip Studio tree refresh.")
      },
      additionalProperties: false
    };
  }

  function databaseobjectRenameInputSchema() {
    return {
      type: "object",
      properties: {
        qname: { type: "string", description: "Existing QName. Case-sensitive." },
        name: { type: "string", description: "New object name. Use a valid Convertigo identifier for the target class." },
        update: {
          type: "string",
          enum: ["update_none", "update_local", "update_all"],
          description: "Allowed values: update_none, update_local, update_all. Controls how references are rewritten after the rename."
        },
        autoSave: booleanFlagSchema(true, "Set false to keep the rename in memory and skip project export."),
        refresh: booleanFlagSchema(true, "Set false to skip Studio tree refresh.")
      },
      additionalProperties: false
    };
  }

  function databaseobjectSchemaInputSchema() {
    return {
      type: "object",
      properties: {
        qname: { type: "string", description: "Existing QName. Case-sensitive." },
        target: { type: "string", description: "Alias of qname, as in databaseobject-tree-apply." },
        type: {
          type: "string",
          enum: ["xml", "json", "jsonschema"],
          default: "xml",
          description: "Allowed values: xml, json, jsonschema. Default: xml."
        },
        internal: booleanFlagSchema(false, "Set true to read the request schema of a requestable instead of its response schema.")
      },
      additionalProperties: false
    };
  }

  function databaseobjectSearchInputSchema() {
    return {
      type: "object",
      properties: {
        qname: { type: "string", description: "Optional root QName. Omit to search across all loaded projects. Alone (no filter, no objectType), answers the object at that QName. With *, a QName pattern: App.*.q_* keeps the objects under App whose QName matches, type prefixes (cn:, tr:, sq:...) optional. With project, a qname relative to it (sq:orders) makes one QName (App.sq:orders)." },
        filter: { type: "string", description: "Search text. Space-separated terms must all appear in the object's YAML (name, comment and every property value: shown texts, labels, SQL, expressions); pair with useRegExp=true for a regex." },
        query: { type: "string", description: "Alias of filter." },
        q: { type: "string", description: "Alias of filter." },
        text: { type: "string", description: "Alias of filter." },
        search: { type: "string", description: "Alias of filter." },
        project: { type: "string", description: "Alias of qname." },
        target: { type: "string", description: "Alias of qname." },
        limit: integerSchema(1, 1000, 200, "Maximum matches returned per call. 1 to 1000; default 200."),
        matchCase: booleanFlagSchema(false, "Set true for case-sensitive matching."),
        useRegExp: booleanFlagSchema(false, "Set true to treat filter as a Java regular expression."),
        objectType: { type: "string", description: "Optional object type filter: the type returned in matches (Step, Sequence, Transaction, Variable, Connector...) or a class token such as steps.SequenceStep. Use * or omit for any type." }
      },
      additionalProperties: false
    };
  }

  function paletteDescribeInputSchema() {
    return {
      type: "object",
      properties: {
        className: { type: "string", description: "Palette className, copied from palette-list on the intended parent. An NGX entry is ngx.components.<Class>#<logicalId> (ngx.components.UIDynamicElement#Button): its logical id is the palette one, never an HTML tag (ion-button) or a guessed name. palette-describe takes no target: the className alone describes the entry wherever it is created (palette-list takes the parent as target)." },
        verbose: booleanFlagSchema(false, "Default false returns the property list (names, types, defaults, allowed values). Set true to add property descriptions, hints and the creation template.")
      },
      additionalProperties: false
    };
  }

  function paletteListInputSchema() {
    return {
      type: "object",
      properties: {
        target: { type: "string", description: "QName of the parent whose creatable entries are listed, not a className. NGX palette names (ngx.components.<Class>#<logicalId>) are listed only for an NGX parent such as <Project>.Application.NgxApp.pg:<Page>. Append :FolderType only when you need a specific logical folder view." },
        includeBuiltIn: booleanFlagSchema(true, "Default true. Set false to hide built-in entries."),
        includeShared: booleanFlagSchema(true, "Default true. Set false to hide shared library entries."),
        filter: { type: "string", description: "Case-insensitive substring filter on category and item names. Use one specific term; a space-separated value is not an OR query." },
        limit: integerSchema(0, null, 0, "Maximum items returned. Leave empty or 0 for no limit.")
      },
      additionalProperties: false
    };
  }

  function projectListInputSchema() {
    return {
      type: "object",
      properties: {
        filter: { type: "string", description: "Case-insensitive filter on project name and comment." },
        limit: integerSchema(1, 100, 10, "Maximum projects returned per call. 1 to 100; default 10."),
        cursor: { type: "string", description: "nextCursor of the previous answer, with the same filter, for the next projects. Omit for the first ones." },
        nextCursor: { type: "string", description: "Alias of cursor." }
      },
      additionalProperties: false
    };
  }

  function projectListSymbolsInputSchema() {
    return {
      type: "object",
      properties: {
        project: { type: "string", description: "Optional project technical name. Omit to scan all loaded projects." },
        filter: { type: "string", description: "Optional case-insensitive filter on symbol name." },
        includeValues: booleanFlagSchema(false, "Set true to include full symbol values. Default false masks values in previews. A .secret symbol is listed by name, with hasValue."),
        scope: {
          type: "string",
          enum: ["project", "all"],
          description: "Optional symbol scope. Defaults to project when project is provided, otherwise all."
        },
        _nextCursor: { type: "string", description: "Opaque cursor from a previous response (summary.nextCursor). Internal pagination token." }
      },
      additionalProperties: false
    };
  }

  var SECURITY_SEVERITIES = ["info", "low", "medium", "high", "critical"];

  function projectSecurityAuditInputSchema() {
    return {
      type: "object",
      properties: {
        project: { type: "string", description: "Project technical name to audit." },
        includeEngine: booleanFlagSchema(true, "Set false to skip engine-wide checks (CORS policy, XSRF, crypto passphrase, admin password). Engine findings get their own score and never lower the project score."),
        includeFrontend: booleanFlagSchema(true, "Set false to skip the NGX frontend source scan."),
        minSeverity: {
          type: "string",
          enum: SECURITY_SEVERITIES,
          default: "low",
          description: "Lowest severity listed in findings. The score always counts every finding."
        },
        limit: integerSchema(1, 1000, 200, "Maximum findings listed. 1 to 1000; default 200. Summary counts stay complete."),
        suppress: {
          type: "array",
          description: "Accepted risks, each with its reason. Matching findings stay listed with suppressed=true and no longer lower score and grade; rawScore and rawGrade still count them. Omit qname to accept every finding of the rule. An exposure finding on a requestable anyone can call that writes data is not suppressed: suppressRefused says why and how to fix it.",
          items: {
            type: "object",
            properties: {
              ruleId: { type: "string", description: "Rule id such as EXP-03." },
              qname: { type: "string", description: "Exact finding qname." },
              reason: { type: "string", description: "Why the risk is accepted. Required: an entry without reason is not applied." }
            },
            required: ["ruleId", "reason"],
            additionalProperties: false
          }
        }
      },
      required: ["project"],
      additionalProperties: false
    };
  }

  function securityFindingSchema() {
    return openObjectSchema({
      ruleId: { type: "string" },
      severity: { type: "string", enum: SECURITY_SEVERITIES },
      category: { type: "string" },
      title: { type: "string" },
      qname: { type: "string" },
      evidence: openObjectSchema({}),
      recommendation: { type: "string" },
      confidence: { type: "string", enum: ["high", "medium", "low"] },
      anonymousReachable: { type: "boolean" },
      requestable: { type: "string" },
      suppressed: { type: "boolean" },
      suppressionReason: { type: "string" },
      suppressionRefused: { type: "string", description: "Why a matching accepted risk did not suppress this finding." },
      anonymousWrite: { type: "string", description: "An exposure finding on a requestable anyone can call that writes data, itself or through the sequences and libraries it calls: a defect to fix, never to suppress." }
    });
  }

  function securityRuleCheckSchema() {
    return openObjectSchema({
      ruleId: { type: "string" },
      category: { type: "string" },
      title: { type: "string" },
      status: { type: "string", enum: ["passed", "failed", "info", "suppressed", "notApplicable"], description: "info: only informational findings, no deduction." },
      findings: { type: "number", description: "Active findings of the rule." },
      suppressed: { type: "number" },
      maxSeverity: { type: "string" },
      deduction: { type: "number", description: "Points this rule removes from the score, after its cap." },
      cap: { type: "number" },
      reason: { type: "string", description: "Why the rule could not apply." },
      recommendation: { type: "string" }
    });
  }

  function projectSecurityAuditOutputSchema() {
    var grade = { type: "string", enum: ["A", "B", "C", "D", "F"] };
    return openObjectSchema({
      project: { type: "string" },
      projectVersion: { type: "string" },
      rulesetVersion: { type: "string" },
      auditedAt: { type: "string" },
      score: { type: "number", description: "0 to 100; 100 means no active finding. Accepted risks (suppress) do not count." },
      grade: grade,
      gradeCappedBy: { type: "string", description: "critical-finding (an active critical finding caps the grade at D), refused-suppression (an active finding whose suppression was refused caps it at B) or anonymous-write (an active exposure finding on a requestable anyone can call that writes data caps it at B)." },
      rawScore: { type: "number", description: "The score as if nothing were suppressed." },
      rawGrade: { type: "string", enum: ["A", "B", "C", "D", "F"], description: "The grade as if nothing were suppressed: report it next to grade." },
      rawGradeCappedBy: { type: "string" },
      suppressRefused: {
        type: "array",
        description: "Accepted risks not applied: an entry without reason, or an exposure finding on a requestable anyone can call that writes data (it stays active).",
        items: openObjectSchema({
          ruleId: { type: "string" },
          qname: { type: "string" },
          reason: { type: "string" },
          refused: { type: "string" }
        })
      },
      summary: openObjectSchema({
        critical: { type: "number" },
        high: { type: "number" },
        medium: { type: "number" },
        low: { type: "number" },
        info: { type: "number" },
        suppressed: { type: "number" },
        byCategory: openObjectSchema({}),
        rules: openObjectSchema({
          passed: { type: "number" },
          failed: { type: "number" },
          info: { type: "number" },
          suppressed: { type: "number" },
          notApplicable: { type: "number" }
        })
      }),
      categories: {
        type: "array",
        items: openObjectSchema({
          id: { type: "string" },
          score: { type: "number" },
          deduction: { type: "number" },
          findings: { type: "number" }
        })
      },
      rules: { type: "array", description: "Complete checklist, independent of minSeverity and limit; deductions add up to 100 - score.", items: securityRuleCheckSchema() },
      findings: { type: "array", items: securityFindingSchema() },
      access: {
        type: "object",
        description: "Who can call each sequence of the project: roleChecked (a role is checked inside or in a sequence it calls), signedInOnly (any signed-in user, whatever the role), anonymous, private. Describe the app's access rules from it.",
        properties: { roleChecked: stringArraySchema(), signedInOnly: stringArraySchema(), anonymous: stringArraySchema(), private: stringArraySchema(), note: { type: "string" } },
        additionalProperties: true
      },
      coverage: openObjectSchema({}),
      engine: openObjectSchema({
        score: { type: "number" },
        grade: grade,
        gradeCappedBy: { type: "string" },
        rawScore: { type: "number" },
        rawGrade: grade,
        studioMode: { type: "boolean" },
        rules: { type: "array", items: securityRuleCheckSchema() },
        findings: { type: "array", items: securityFindingSchema() }
      }),
      scoreModel: openObjectSchema({}),
      limitations: stringArraySchema(),
      warnings: stringArraySchema()
    });
  }

  function projectDeleteInputSchema() {
    return {
      type: "object",
      properties: {
        project: { type: "string", description: "Project technical name. Omit only when the current context project is unambiguous." },
        deleteCar: booleanFlagSchema(true, "Delete the exported .car archive when present. Default true.")
      },
      additionalProperties: false
    };
  }

  function jsonObjectOrStringSchema(description) {
    return {
      description: description,
      oneOf: [
        { type: "string" },
        { type: "object", additionalProperties: true }
      ]
    };
  }

  function nocodeFormsProjectProperty() {
    return {
      type: "string",
      default: "C8Oforms",
      description: "Loaded C8Oforms project name. Default: C8Oforms."
    };
  }

  function nocodeFormsTokenProperty() {
    return {
      type: "string",
      description: "Optional compatibility field. Leave empty in the integrated assistant; MCP bearer authentication supplies the No Code user credential out-of-band."
    };
  }

  // A thumbnail image: an image the user attached in the Tigo panel ({ attachment }), or base64 text ({ contentType,
  // base64 }). The tool checks the bytes either way. The edit operation schema answered only the second shape, and an
  // agent's { attachment } was refused by a strict client before it reached the tool (test-nocode, 26/11).
  function nocodeThumbnailImageSchema() {
    return {
      description: "The thumbnail image: { attachment: '<file name>' } for an image the user attached in the Tigo panel (PNG, JPEG or WebP), else { contentType, base64 }. The bytes are checked before the save: a truncated or altered image is refused, nothing saved.",
      anyOf: [
        {
          type: "object",
          properties: {
            attachment: {
              type: "string",
              description: "File name of an image the user attached, as the user's message lists it (logo.png)."
            }
          },
          required: ["attachment"],
          additionalProperties: false
        },
        {
          type: "object",
          properties: {
            contentType: {
              type: "string",
              enum: ["image/png", "image/jpeg", "image/webp"],
              description: "MIME type for the generated thumbnail image."
            },
            base64: {
              type: "string",
              description: "Base64 image payload for an image smaller than 512x512 px. Standard base64, URL-safe base64, missing padding, and a data:image/...;base64 prefix are accepted."
            }
          },
          required: ["contentType", "base64"],
          additionalProperties: false
        }
      ]
    };
  }

  function nocodeBaserowCatalogListInputSchema() {
    return {
      type: "object",
      properties: {
        token: {
          type: "string",
          description: "Optional compatibility field. Leave empty in the integrated assistant; MCP bearer authentication supplies the No Code user credential out-of-band."
        },
        includeColumns: {
          type: "boolean",
          default: false,
          description: "Set true to hydrate Baserow field details through lib_BaseRow.formscommon_FieldsList, for the tables of the workspaceId, databaseId or tableId given. Without one, the tree comes without columns and a note."
        },
        workspaceId: {
          type: "integer",
          description: "Optional Baserow workspace id filter. With includeColumns=true, fields are listed for all tables in the workspace."
        },
        workspaceName: {
          type: "string",
          description: "Optional Baserow workspace name filter (case and accents ignored), when its id is not known: the workspace the user names, with its bases and tables, listed even without a base. A name that matches none answers closestWorkspaces: ask the user which one, never create a workspace of that name without their answer."
        },
        databaseId: {
          type: "integer",
          description: "Optional Baserow database/application id filter. With includeColumns=true, fields are listed only for tables in that database."
        },
        tableId: {
          type: "integer",
          description: "Optional Baserow table id filter. With includeColumns=true, fields are listed only for this table."
        },
        databaseName: {
          type: "string",
          description: "Optional Baserow database name filter (case and accents ignored), when its id is not known: the base of the tables the turn context names, for example."
        },
        tableName: {
          type: "string",
          description: "Optional Baserow table name filter (case and accents ignored), when its id is not known."
        },
        view: {
          type: "string",
          enum: ["compact", "names", "full"],
          default: "compact",
          description: "compact (default): workspaces > bases > tables once, columns with type, select options and link target. names: the workspaces and their bases with a count of tables, in one page, to find the one the user names. full: every raw Baserow property, repeated per workspace, base and table."
        }
      },
      required: [],
      additionalProperties: false
    };
  }

  // nocode-baserow-rows-delete: the rows of a table by ids, a filter (the one of rows-list) or all, counted in mode plan,
  // deleted in mode apply against the count of the plan.
  function nocodeBaserowRowsDeleteInputSchema() {
    var filter = nocodeBaserowRowsListInputSchema().properties.filter;
    return {
      type: "object",
      properties: {
        table: { description: "Id of the Baserow table (a number): from nocode-baserow-catalog-list, or forms_config.table_id_int of a source or an action read by nocode-form-get. Its path Workspace~>Base~>Table is accepted too." },
        ids: { type: "array", items: { type: "integer" }, description: "Ids of the rows to delete, as nocode-baserow-rows-list answers them (1000 at most). Give exactly one of ids, filter and all." },
        filter: filter,
        all: { type: "boolean", description: "true deletes every row of the table (to empty it)." },
        mode: { type: "string", enum: ["plan", "apply"], default: "plan", description: "plan (the default) counts the rows that match and answers the first of them, deleting nothing; apply deletes them. Tell the user the count before an apply." },
        expectedCount: { type: "integer", minimum: 0, description: "With mode apply and a filter or all: the count the plan answered. Another count now (the table changed) is refused and nothing is deleted." },
        token: nocodeFormsTokenProperty()
      },
      required: ["table"],
      additionalProperties: false
    };
  }

  // 2026-12-10-2 M7: rows written in a table of the user's catalog, by field name, with the user's own Baserow account.
  function nocodeBaserowRowsWriteInputSchema(update) {
    return {
      type: "object",
      properties: {
        table: { description: "Id of the Baserow table (a number): from nocode-baserow-catalog-list, or forms_config.table_id_int of a source or an action read by nocode-form-get. Its path Workspace~>Base~>Table is accepted too." },
        rows: {
          type: "array",
          minItems: 1,
          maxItems: 200,
          items: { type: "object", additionalProperties: true },
          description: update ?
            "The rows to change, 200 at most: each { id, <field name>: <value>, ... } with its id (nocode-baserow-rows-list answers it) and the fields it changes; the other fields keep their values. A select by its option (its value or its id), a link by the ids of the rows it links (the whole list), a checkbox true or false. A computed field (formula, lookup, rollup, count...) or a file field is refused." :
            "The rows to create, 200 at most: each an object of field names and values, as nocode-baserow-rows-list answers them, without id. A select by its option (its value or its id), a link by the ids of the rows it links, a checkbox true or false. A computed field (formula, lookup, rollup, count...) or a file field is refused."
        },
        mode: { type: "string", enum: ["apply", "plan"], default: "apply", description: "apply (the default) writes the rows; plan checks them and writes nothing." },
        token: nocodeFormsTokenProperty()
      },
      required: ["table", "rows"],
      additionalProperties: false
    };
  }

  // 2026-12-10-2 M2: the installed application of a published form, through APIV2_Publish without a new version.
  function nocodeFormPwaUpdateInputSchema() {
    var color = function (text) { return { type: "string", pattern: "^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$", description: text }; };
    return {
      type: "object",
      properties: {
        project: nocodeFormsProjectProperty(),
        id: { type: "string", description: "Draft form document id of the published application (nocode-form-list), without the published_ prefix." },
        name: { type: "string", maxLength: 45, description: "Name of the installed application. Given without shortName, a short name that was the same as the name takes the new name too (30 characters at most); one set apart stays, and the answer says so (notes)." },
        shortName: { type: "string", maxLength: 30, description: "Short name, under the icon on a phone (about 12 characters show)." },
        themeColor: color("Theme color #RRGGBB: the status bar of the installed application. The main color of the application (its settings, Styles), when it has one, wins (warning theme_color_of_application)."),
        backgroundColor: color("Background color #RRGGBB of the splash screen of the installed application."),
        icon: {
          anyOf: [
            { type: "string" },
            { type: "object", properties: { base64: { type: "string" }, contentType: { type: "string" } }, required: ["base64"], additionalProperties: false }
          ],
          description: "Icon: a PNG or JPEG image in base64, a data URL (data:image/png;base64,...), or { base64, contentType }. Checked to be such an image: 2 MB and 48 to 4096 pixels a side at most; 512 x 512 is best (a smaller or not square one answers a warning). A PNG with a palette (indexed colors) is taken and sent in true colors (warning icon_converted)."
        },
        iconColor: color("In place of icon: an icon of one color #RRGGBB, as No Code Studio draws one."),
        pwaId: { type: "string", description: "pwaId of an update that answered status running: given with id, the call waits for that same update and answers its result; with a pwaId the tool never updates again." },
        token: nocodeFormsTokenProperty()
      },
      required: ["id"],
      additionalProperties: false
    };
  }

  function nocodeBaserowRowsListInputSchema() {
    var condition = {
      type: "object",
      description: "{ column, operator, value }, or { all: [...] } / { any: [...] } holding conditions and groups.",
      properties: {
        column: { type: "string", description: "Field name of the table." },
        operator: { type: "string", description: "Baserow filter type: contains, contains_not, equal, not_equal, empty, not_empty, higher_than, lower_than, single_select_equal, single_select_is_any_of, boolean, link_row_has, multiple_select_has... (baserowShorthand.operators). A date column: date_is, date_is_not, date_is_before, date_is_on_or_before, date_is_after, date_is_on_or_after, date_is_within, with the value \"Europe/Paris?2026-12-23?exact_date\" (time zone?date?exact_date) or \"Europe/Paris??today\"; never equal or higher_than." },
        value: { description: "A literal: a text, a number, a boolean, or a list for single_select_is_any_of. A select is compared by its label, a link by the id of the linked row (link_row_has) or its text (contains)." },
        all: { type: "array", items: { type: "object" }, description: "Every condition or group holds (AND)." },
        any: { type: "array", items: { type: "object" }, description: "At least one condition or group holds (OR)." }
      },
      additionalProperties: true
    };
    return {
      type: "object",
      properties: {
        table: {
          description: "Id of the Baserow table (a number): from nocode-baserow-catalog-list, or forms_config.table_id_int of a source or an action read by nocode-form-get. Its path Workspace~>Base~>Table (forms_config.table_id) is accepted too."
        },
        fields: {
          type: "array",
          items: { type: "string" },
          description: "Field names to return, besides the row id. Default: every field of the table; name only those you need on a wide table."
        },
        filter: condition,
        sort: {
          type: "string",
          description: "Order of the rows, \"Name,-Date\" (a minus sorts descending). Default: the order of the table (row id)."
        },
        page: {
          type: "integer",
          minimum: 1,
          default: 1,
          description: "Page to read, from 1; the answer gives nextPage when another page follows."
        },
        size: {
          type: "integer",
          minimum: 1,
          maximum: 50,
          default: 20,
          description: "Rows per page: 20 by default, 50 at most."
        },
        token: nocodeFormsTokenProperty()
      },
      required: ["table"],
      additionalProperties: false
    };
  }

  // nocode-baserow-schema-get (js/nocode_baserow.js schemaGet): tables and a base named as nocode-baserow-catalog-list
  // gives them, the tables they link and their rows on demand.
  function nocodeBaserowSchemaGetInputSchema() {
    var tableRef = {
      anyOf: [
        { type: "integer", description: "Table id." },
        { type: "string", description: "Table name, or its path Workspace~>Base~>Table." },
        {
          type: "object",
          properties: { id: { type: "integer" }, path: { type: "string" }, name: { type: "string" } },
          additionalProperties: true
        }
      ]
    };
    return {
      type: "object",
      properties: {
        tables: {
          type: "array",
          items: tableRef,
          description: "Tables to read: their ids from nocode-baserow-catalog-list (or forms_config.table_id_int of a source), names, or paths Workspace~>Base~>Table (forms_config.table_id). With base, the names are looked for in that base."
        },
        base: {
          anyOf: [{ type: "integer" }, { type: "string" }],
          description: "A base: its id from nocode-baserow-catalog-list, its name or Workspace~>Base. Alone, every table of the base is read; with tables, the tables named are looked for in it."
        },
        linked: {
          type: "boolean",
          default: true,
          description: "true (default) also reads the tables the asked ones link (in their base), so that links, lookups and rollups stay whole; they are marked linked: true in tables. false reads the tables asked only: a link to another table is left out and listed in omitted."
        },
        rows: {
          type: "boolean",
          default: false,
          description: "true also reads every row of each table (2,000 at most per table, or the read is refused), keyed by _key, the Baserow row id: for a copy of the data. To read or check data, use nocode-baserow-rows-list. Default false: the structure only."
        },
        describeId: {
          type: "string",
          description: "describeId of a read that answered status running (many tables or rows): given alone, the call waits for that same read and answers its result."
        },
        token: nocodeFormsTokenProperty()
      },
      additionalProperties: false
    };
  }

  // nocode-attachment-read and attachment-read (js/attachment_read.js): an attachment chosen by its file name, never a path.
  function attachmentReadInputSchema(nocode) {
    var properties = {
      name: {
        type: "string",
        description: "File name of the attachment, as the user's message lists it (\"liste.xlsx\"). Omit it to list the user's attachments, the newest first."
      },
      sheet: {
        type: "string",
        description: "Spreadsheet only: the sheet to read, by its name or its number from 1 (sheets in the answer lists them). The first visible sheet by default."
      },
      offset: {
        type: "integer",
        minimum: 0,
        description: "nextOffset of the previous answer: rows of the sheet after its header, or characters of a document. 0 by default."
      },
      limit: {
        type: "integer",
        minimum: 1,
        maximum: 500,
        default: 100,
        description: "Spreadsheet only: rows per answer, 100 by default, 500 at most. A long answer stops earlier and gives nextOffset."
      }
    };
    if (nocode) {
      properties.token = nocodeFormsTokenProperty();
    }
    return { type: "object", properties: properties, additionalProperties: false };
  }

  function attachmentReadOutputSchema() {
    return openObjectSchema({
      status: { type: "string", description: "ok, or error with error {code, message}." },
      attachment: openObjectSchema({
        name: { type: "string" },
        format: { type: "string", description: "xlsx, ods, csv, pdf, docx, odt, pptx or text." },
        bytes: { type: "integer" },
        modified: { type: "string" }
      }),
      sheets: { type: "array", description: "Spreadsheet: every sheet with its data rows and columns.", items: openObjectSchema({}) },
      sheet: openObjectSchema({
        name: { type: "string" },
        header: { type: "array", items: {} },
        rows: { type: "array", items: { type: "array", items: {} } },
        totalRows: { type: "integer" },
        nextOffset: { type: "integer" }
      }),
      document: openObjectSchema({
        text: { type: "string" },
        totalChars: { type: "integer" },
        nextOffset: { type: "integer" }
      }),
      attachments: { type: "array", description: "Without a name: the user's attachments, the newest first.", items: openObjectSchema({}) },
      total: { type: "integer" },
      notes: { type: "array", items: { type: "string" } }
    });
  }

  function nocodeFormListInputSchema() {
    return {
      type: "object",
      properties: {
        name: {
          type: "string",
          description: "Part of the form name, matched without case nor accents (\"conges\" finds \"Demande de congés\"). Omit to list every form of the user."
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 40,
          default: 20,
          description: "Forms per answer: 20 by default, 40 at most. total counts them all; to count, one call is enough."
        },
        cursor: {
          type: "string",
          description: "nextCursor of the previous answer, with the same name, to read the next forms. Omit for the first ones."
        },
        token: nocodeFormsTokenProperty()
      },
      additionalProperties: false
    };
  }

  function nocodeBaserowViewProperty() {
    return {
      type: "string",
      enum: ["compact", "full"],
      default: "compact",
      description: "compact (default): workspaces > bases > tables once, columns with type, select options and link target. full: every raw Baserow property, repeated per workspace, base and table."
    };
  }

  function nocodeBaserowSchemaApplyInputSchema() {
    var baserowFieldSchema = {
      type: "object",
      properties: {
        name: { type: "string", description: "Baserow field name." },
        type: {
          type: "string",
          enum: [
            "text",
            "long_text",
            "number",
            "boolean",
            "date",
            "email",
            "phone_number",
            "url",
            "file",
            "single_select",
            "multiple_select",
            "link_row",
            "link",
            "lookup",
            "rollup",
            "count",
            "formula",
            "rating",
            "duration",
            "uuid",
            "autonumber",
            "password"
          ],
          description: "Baserow field type. link is accepted as an alias for link_row."
        },
        required: { type: "boolean", description: "Business-required marker kept for planning; Baserow fields themselves are nullable unless type options enforce otherwise." },
        description: { type: "string", description: "Optional Baserow field description." },
        values: {
          type: "array",
          description: "Choices of a single_select or multiple_select: strings, or Baserow option objects { value, color }. On an existing field, a choice given by its id ({ id, value, color }) or by its value takes the value and the color given, a value the field does not have is added, and the choices left out stay as they are (none is deleted); a string gives no color to a choice the field has.",
          items: {
            oneOf: [
              { type: "string" },
              { type: "object", additionalProperties: true }
            ]
          }
        },
        targetTable: { type: "string", description: "For link_row, the linked table: a table of this schema, or a table of the same base by name, id or path Workspace~>Base~>Table (it need not be listed in the schema)." },
        multiple: { type: "boolean", description: "For link_row, whether multiple linked rows are allowed when supported by Baserow." },
        createRelatedField: { type: "boolean", description: "For link_row, whether Baserow should create the reciprocal related field." },
        relatedFieldName: { type: "string", description: "Optional name of the reciprocal link field Baserow creates in the linked table (it is renamed once the link exists)." },
        through: { type: "string", description: "For lookup/rollup/count, the existing link_row field name." },
        targetField: { type: "string", description: "For lookup/rollup, the field name to report from the linked table." },
        rollupFunction: { type: "string", enum: ["sum", "avg", "min", "max", "count", "countall", "any", "every", "join", "median", "mode", "stddev_pop", "stddev_sample", "variance_pop", "variance_sample"], description: "For rollup: how the targetField values of the linked rows are combined (sum by default). Given for an existing rollup, it changes its function." },
        formula: { type: "string", description: "Formula expression for formula fields. Formulas are created after the links of the same call; the formula of an existing formula field is changed to this one, or saved again when it is the same and Baserow shows the field in error." },
        rename: { type: "string", description: "New name of this existing field (name is its current name). The lookup('<link>', '<field>') of the formulas of the other tables of the base reading it are written with the new name (rewrite_lookup), and the fields in error reading a changed field are saved again (recalculated)." },
        delete: { type: "boolean", description: "true deletes this existing field and every value it holds (never the primary field). A plan lists it; an apply deletes it only with confirmDelete: true, given once the user agreed." },
        confirmDelete: { type: "boolean", description: "With delete: true, the user agreed to delete this field and its values." },
        decimals: { type: "integer", minimum: 0, maximum: 10, description: "For number: decimal places (Baserow number_decimal_places). Without it: 0 for integer, 2 for decimal, else the most decimals of the sample rows (a coordinate needs 5 or 6). For formula and rollup: the decimal places of a number result, also changed on an existing one." },
        negative: { type: "boolean", description: "For number: whether values below 0 are accepted (Baserow number_negative). Default true; false (or unsigned: true, or min: 0) refuses them." },
        unsigned: { type: "boolean", description: "For number: true refuses values below 0 (negative: false)." },
        min: { type: "number", description: "For number: a minimum of 0 or more refuses values below 0 (negative: false), a minimum below 0 accepts them; only its sign is used." },
        baserowOptions: { type: "object", additionalProperties: true, description: "Raw Baserow create-field options for advanced/current field types; they win over decimals and negative. An existing number field is widened (number_negative true, more decimals) when the schema or its sample rows need it, never narrowed." }
      },
      required: ["name"],
      additionalProperties: false
    };
    var tableSchema = {
      type: "object",
      properties: {
        id: { type: "integer", description: "Existing Baserow table id. If omitted, the table is matched by name in the target base." },
        name: { type: "string", description: "Baserow table name." },
        primaryField: { type: "string", description: "The primary field, the row label (what a link, a choice and Baserow show for a row). A new table is created with it (of the type its field gives, a date or a formula too). On an existing table, naming another field it has makes that field the primary one (never a link); a name that is none of its fields is refused." },
        upsertKey: { type: "string", description: "Business key used to update existing sample rows instead of creating duplicates. When provided, the tool reads the rows of the table and updates matches through lib_BaseRow.TableUpdateRow." },
        fields: {
          type: "array",
          description: "Baserow fields/columns to ensure. Use link_row for relationships and lookup for reported fields.",
          items: baserowFieldSchema
        },
        columns: {
          type: "array",
          description: "Alias of fields.",
          items: baserowFieldSchema
        },
        sampleRows: {
          type: "array",
          description: "Rows to insert or upsert as sample data. Keys are matched case-insensitively to real Baserow field names, so business keys like nom can populate the native Nom primary field. Link fields can contain target row ids or previously inserted sample row keys.",
          items: { type: "object", additionalProperties: true }
        },
        views: {
          type: "array",
          description: "Views to create. Filters use Baserow filter types, for example single_select_equal, link_row_has, contains.",
          items: {
            type: "object",
            properties: {
              name: { type: "string" },
              type: { type: "string", default: "grid" },
              filterType: { type: "string", enum: ["AND", "OR"], default: "AND" },
              public: { type: "boolean", default: false },
              filters: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    field: { type: "string" },
                    type: { type: "string" },
                    value: {}
                  },
                  required: ["field", "type"],
                  additionalProperties: true
                }
              }
            },
            required: ["name"],
            additionalProperties: true
          }
        }
      },
      required: ["name"],
      additionalProperties: false
    };
    return {
      type: "object",
      properties: {
        token: {
          type: "string",
          description: "Optional compatibility field. Leave empty in the integrated assistant; MCP bearer authentication supplies the No Code user credential out-of-band."
        },
        mode: {
          type: "string",
          enum: ["plan", "apply"],
          default: "plan",
          description: "plan returns the computed operations without persisting; apply creates/mutates through lib_BaseRow primitives and connector transactions."
        },
        create: {
          type: "object",
          properties: {
            workspace: { type: "boolean", default: false, description: "Allow creating a new Baserow workspace. Default false: a workspaceName that matches none of the user's workspaces is answered workspace_not_found with closestWorkspaces." },
            newWorkspaceConfirmed: { type: "boolean", default: false, description: "The user confirmed a new workspace although a workspace of a close name exists (workspace_name_close, closestWorkspaces). Never set it without their answer." },
            base: { type: "boolean", default: true, description: "Allow creating a new Baserow database/base in the workspace. Default true." },
            tables: { type: "boolean", default: true },
            fields: { type: "boolean", default: true },
            views: { type: "boolean", default: true },
            sampleRows: { type: "boolean", default: true }
          },
          additionalProperties: false
        },
        readBack: {
          type: "boolean",
          default: true,
          description: "Read the resulting catalog and fields back through lib_BaseRow after planning/applying."
        },
        view: nocodeBaserowViewProperty(),
        applyId: {
          type: "string",
          description: "applyId of an apply that answered status running (a large schema or many rows): given alone, no schema, the call waits for that same apply and answers its result. Never send the schema of a running apply again."
        },
        schema: {
          description: "Canonical Baserow schema. Agents may translate Markdown, YAML, PDFs, or ER diagrams to this strict JSON before calling the tool.",
          oneOf: [
            {
              type: "object",
              properties: {
                workspaceId: { type: "integer" },
                workspaceName: { type: "string" },
                baseId: { type: "integer", description: "Existing Baserow database/application id." },
                databaseId: { type: "integer", description: "Alias of baseId." },
                baseName: { type: "string" },
                databaseName: { type: "string", description: "Alias of baseName." },
                tables: {
                  type: "array",
                  items: tableSchema
                }
              },
              required: ["tables"],
              additionalProperties: false
            },
            { type: "string" }
          ]
        }
      },
      required: [],
      additionalProperties: false
    };
  }

  function nocodeFormContractGetInputSchema() {
    return {
      type: "object",
      properties: {
        project: nocodeFormsProjectProperty(),
        includeAllTypes: {
          type: "boolean",
          default: false,
          description: "Set true for the AllTypes.json component prototypes, a page of whole prototypes per call (page). Default false returns the compact contract."
        },
        page: { type: "integer", minimum: 1, default: 1, description: "With includeAllTypes: the page of prototypes (its answer gives pages and next)." },
        sections: {
          type: "array",
          items: { type: "string" },
          description: "Without it the contract answers quickReference, a compact reference of the reduced JSON (with its Baserow sources and saves, or, from C8Oforms 2.4, a pointer to the section baserowShorthand that holds them), and sectionIndex, what each section holds. With it, only the sections named, so name quickReference too, in one call: [\"quickReference\"] for a form or a questionnaire, [\"quickReference\",\"generationQuality\"] for an application, [\"quickReference\",\"editTool\"] for a change; add [\"baserowShorthand\"] for no-code database data when quickReference.baserow points to it, [\"styles\"], [\"componentAuthoring\"], [\"flowAuthoring\"] or [\"dynamicReferences\"] only for what the core does not show. A large section comes in parts, each asked by its dotted name in sections (sections:[\"flowAuthoring.steps\"]; there is no parts argument), listed in sectionIndex. One answer stays under 12,500 characters and a part fits in one: read it once, whole (from a script, return it whole), and look in that answer for what you need instead of asking it again; what does not fit comes back in remaining, ask all of it in the next call."
        }
      },
      additionalProperties: false
    };
  }

  function nocodeFormCompileInputSchema() {
    return {
      type: "object",
      properties: {
        project: nocodeFormsProjectProperty(),
        reduced: jsonObjectOrStringSchema("Reduced creative form JSON generated by the MCP client. Use contract-get first for component types and contextualDefaults. Scalar defaultFrom supports user, clock, field, query, expression and literal sources; initial is distinct from reactive calculation.")
      },
      required: ["reduced"],
      additionalProperties: false
    };
  }

  function nocodeFormValidateInputSchema() {
    return {
      type: "object",
      properties: {
        project: nocodeFormsProjectProperty(),
        form: jsonObjectOrStringSchema("The whole C8Oforms document (an object) to validate before saving it, never a form id: a saved form was validated by the create, edit or update that saved it.")
      },
      required: ["form"],
      additionalProperties: false
    };
  }

  function nocodeFormCreateInputSchema() {
    return {
      type: "object",
      properties: {
        project: nocodeFormsProjectProperty(),
        reduced: jsonObjectOrStringSchema("Reduced creative form JSON (required, except with createId). For Baserow, supply table configuration and mappings but omit form_id/source_id/source_owner: creation finalizes them automatically and verifies readback. If saved=true with status=partial, resume the returned same-id recovery; do not recreate. The same reduced form sent again within 10 minutes answers the form already made (repeated); another form takes another name. Thumbnail upload: reduced.thumbnailImage={attachment:'<file name>'} (an image the user attached) or {contentType:'image/png',base64:'...'} is checked, then persisted as the thumbnail attachment through APIV2_updateFormulaireDocument."),
        createId: {
          type: "string",
          description: "createId of a creation that answered status running (a large form): given alone, no reduced, the call waits for that same creation and answers its result with the id of the form. Never send the reduced form of a running creation again."
        },
        token: nocodeFormsTokenProperty(),
        reveal: {
          type: "boolean",
          default: false,
          description: "Set true when the host UI reveal mode is enabled, so No Code Studio can switch to the created form editor."
        }
      },
      required: [],
      additionalProperties: false
    };
  }

  function nocodeFormUpdateInputSchema() {
    return {
      type: "object",
      properties: {
        project: nocodeFormsProjectProperty(),
        id: {
          type: "string",
          description: "C8Oforms document id to fetch through APIV2_getDocument before patching."
        },
        rev: {
          type: "string",
          description: "Optional revision you read (rev of nocode-form-get or of your last write). A form at another revision now is refused before anything is saved (conflict, revision_changed): read it again."
        },
        patch: jsonObjectOrStringSchema("JSON Merge Patch object (required, except with updateId) applied to the fetched form, then validated and persisted only through C8Oforms APIs. To upload a thumbnail image, include patch.thumbnailImage={attachment:'<file name>'} (an image the user attached) or {contentType:'image/png',base64:'...'}; it is checked, consumed by the tool and not stored in the form JSON."),
        updateId: {
          type: "string",
          description: "updateId of an update that answered status running (a large form): given alone with id, no patch, the call waits for that same update and answers its result. Never send the patch of a running update again."
        },
        whole: {
          type: "boolean",
          default: false,
          description: "Optional. The answer says what the write changed (changed: added, moved, updated, removed, with ids and names) and, apart, what it took out of the application (removed), not the form. true also answers the saved form whole: many answer pages on an application, rarely needed (read a part with nocode-form-get instead)."
        },
        token: nocodeFormsTokenProperty(),
        reveal: {
          type: "boolean",
          default: false,
          description: "Set true when the host UI reveal mode is enabled, so No Code Studio can switch to the edited form and show the changes."
        }
      },
      required: ["id"],
      additionalProperties: false
    };
  }

  // nocode-app-create: the agent writes only this business spec; the tool chooses the components, the Baserow
  // encodings and the SmartSource references, so the shape is spelled out here instead of in the contract.
  function nocodeAppCreateInputSchema() {
    var screen = function (description) { return { description: description, oneOf: [{ type: "boolean" }, { type: "object", additionalProperties: true }] }; };
    return {
      type: "object",
      properties: {
        project: nocodeFormsProjectProperty(),
        spec: {
          type: "object",
          description: "Business spec of the application. Field and column names are the Baserow column names in the user's language: they are the list headers and the names of the inputs.",
          properties: {
            name: { type: "string", description: "Visible name of the application." },
            language: { type: "string", enum: ["fr", "en"], default: "fr", description: "Language of the labels, buttons and messages." },
            description: { type: "string", description: "Optional one-line description, shown under the name on the home page." },
            mode: { type: "string", enum: ["apply", "plan"], default: "apply", description: "apply creates the tables, the fields and the form; plan answers the same outline and writes nothing." },
            theme: {
              description: "The look of the application: a preset name, or { preset, primary } with the user's brand color (from their charter, logo or site; a color too light for a text is darkened for the texts and buttons). It sets the bar at the top, the page background, the thumbnail, the buttons, the inputs and named styles the user changes in one place. Default clean.",
              oneOf: [
                { type: "string", enum: ["clean", "fresh", "warm", "institutional", "modern", "dense"] },
                {
                  type: "object",
                  properties: {
                    preset: { type: "string", enum: ["clean", "fresh", "warm", "institutional", "modern", "dense"], description: "clean: neutral indigo (default); fresh: teal green, field, health, education; warm: terracotta, retail, hospitality, events; institutional: deep blue-grey, colored top bar; modern: violet product look; dense: compact data screens, dark top bar." },
                    primary: { type: "string", description: "The brand color, #RRGGBB." },
                    background: { type: "string", description: "The page background, #RRGGBB (default: the preset's)." },
                    radius: { type: "integer", description: "Corner radius of the cards in pixels, 0 to 24 (default: the preset's)." },
                    density: { type: "string", enum: ["comfortable", "compact"] },
                    bar: { type: "string", enum: ["surface", "primary", "dark"], description: "The bar at the top: white, the brand color or dark." }
                  },
                  additionalProperties: false
                }
              ]
            },
            home: { description: "true or { title, subtitle }: a home page with a button per screen. Added by default when the application has several entities or a dashboard; without it the list is the first page and opens the form and the detail.", oneOf: [{ type: "boolean" }, { type: "object", additionalProperties: true }] },
            baserow: {
              type: "object",
              description: "Where new tables go: { baseId } for a base of nocode-baserow-catalog-list, or { workspaceId, baseName } for a new base. Omitted: the base of the existing tables, else a base named after the application in the user's only workspace (several workspaces: the tool answers them and asks for one).",
              properties: { baseId: { type: "integer" }, workspaceId: { type: "integer" }, baseName: { type: "string" } },
              additionalProperties: false
            },
            entities: {
              type: "array",
              description: "One entry per business record (a request, a ticket, a visit).",
              items: {
                type: "object",
                properties: {
                  name: { type: "string", description: "Singular business name in the user's language, lower case: demande, ticket." },
                  plural: { type: "string", description: "Plural, default name + s." },
                  feminine: { type: "boolean", description: "French grammatical gender: true gives Nouvelle demande, Demande enregistrée." },
                  masculine: { type: "boolean", description: "The default gender; true is the same as feminine false." },
                  gender: { type: "string", enum: ["f", "m"], description: "Alias of feminine (f) or masculine (m)." },
                  table: { description: "The id of an existing table from nocode-baserow-catalog-list (its columns are read and reused), or the name of a new table (default: the plural, capitalized).", oneOf: [{ type: "integer" }, { type: "string" }] },
                  fields: {
                    type: "array",
                    description: "Columns of a new table, in order; the first text field is its primary field. For an existing table: optional, to choose and order its columns, mark some required or add missing ones.",
                    items: {
                      type: "object",
                      properties: {
                        name: { type: "string", description: "Column name, as it should read in the list header." },
                        type: { type: "string", enum: ["text", "long_text", "number", "date", "single_select", "boolean", "email", "phone_number", "url", "rating", "link_row"], default: "text", description: "boolean becomes a single select Oui/Non (Yes/No)." },
                        required: { type: "boolean" },
                        options: { type: "array", items: { type: "string" }, description: "Choices of a single_select." },
                        decimals: { type: "integer", description: "Decimal places of a number (0 by default)." },
                        "default": { type: "string", enum: ["user", "user.email", "today"], description: "Prefill: the connected user's name or e-mail, or today's date." },
                        targetTable: { type: "string", description: "link_row: the entity name or the table it points to." },
                        label: { type: "string", description: "Input label when it should differ from the column name." }
                      },
                      required: ["name"],
                      additionalProperties: false
                    }
                  },
                  screens: {
                    type: "object",
                    description: "The screens wanted for this entity; default { list: true, form: true }. Give a screen the title the user calls it (\"Historique\", \"Nouvelle visite\"): its page, its header and the buttons that open it are named after it; without one the plural, \"Nouvelle visite\", the singular.",
                    properties: {
                      list: screen("true or { title, subtitle, columns: at most 5 columns shown, search: [text columns] or true, filters: [single select columns, at most 2], sort: \"Column\" or \"-Column\" }. The search bar stays visible; the search is an OR across its columns, ANDed with the filters."),
                      form: screen("true or { title, subtitle }: entry page whose save adds a row, shows a toast, refreshes the list, empties the page and goes back."),
                      detail: screen("true or { title, subtitle }: read-only page of the row selected in the list (needs list)."),
                      dashboard: screen("true or { title, subtitle, kpis, breakdown, groupBy, aggregations, chart, month, recent }. true composes it from the columns: KPI cards (the count, the rows still to handle by their status, totals and the average of the numbers), a card per value of the status with its count, a chart by another choice column and one by month of the first date, the latest rows. kpis replaces the KPI: [{ label, value: \"count\" | \"sum:Column\" | \"avg:Column\" | \"min:Column\" | \"max:Column\", values: [values of the breakdown column counted], hint }], at most 4, false for none. breakdown: the single select column the cards and the KPI group by (default: the status). groupBy, aggregations [\"count\", \"sum:Amount=Total amount\"] and chart (bar | line | area | pie | donut) replace the charts by your own. month: false (no chart by month), recent: false (no latest rows).")
                    },
                    additionalProperties: false
                  }
                },
                required: ["name"],
                additionalProperties: false
              }
            }
          },
          required: ["name", "entities"],
          additionalProperties: false
        },
        createId: {
          type: "string",
          description: "createId of a creation that answered status running: given alone, no spec, the call waits for that same creation and answers its result. Never send the spec of a running creation again."
        },
        token: nocodeFormsTokenProperty()
      },
      required: [],
      additionalProperties: false
    };
  }

  // gregoryv, test-nocode 28/10: nocode-report-create listed every argument as an optional free text, and the agent
  // learned area, then severity, then subjectId from three refusals. The schema says what a finding needs (the lists of
  // C8O.reporting.AREAS and SEVERITIES); the descriptions come from the sequence variables.
  var REPORT_AREAS = ["tool", "guide", "prompt", "scenario", "fixture", "product-knowledge-gap"];
  var REPORT_SEVERITIES = ["low", "medium", "high"];

  function reportCreateInputSchema(nocode) {
    var properties = {
      area: { type: "string", enum: REPORT_AREAS },
      subjectId: { type: "string", minLength: 1 },
      severity: { type: "string", enum: REPORT_SEVERITIES },
      summary: { type: "string", minLength: 1 },
      suggestion: { type: "string" }
    };
    if (!nocode) {
      ["evidence", "rolePrompt", "project", "runMode", "runId", "provider", "model"].forEach(function (name) {
        properties[name] = { type: "string" };
      });
    }
    return {
      type: "object",
      properties: properties,
      required: ["area", "subjectId", "severity", "summary"],
      additionalProperties: false
    };
  }

  function reportCreateOutputSchema(nocode) {
    var properties = {
      status: { type: "string", enum: ["written", "error"] },
      message: { type: "string" },
      reportId: { type: "string" },
      createdAt: { type: "string" },
      error: openObjectSchema({
        code: { type: "string" },
        message: { type: "string" },
        fields: { type: "array", items: openObjectSchema({ field: { type: "string" }, problem: { type: "string", enum: ["missing", "invalid"] } }) }
      })
    };
    if (!nocode) {
      ["mode", "path", "relativePath"].forEach(function (name) {
        properties[name] = { type: "string" };
      });
    }
    return openObjectSchema(properties);
  }

  function nocodeFormPreviewCaptureInputSchema() {
    return {
      type: "object",
      properties: {
        project: nocodeFormsProjectProperty(),
        formId: {
          type: "string",
          description: "Id of the form whose preview to capture, from the current No Code context (its latest saved version is shown, published or not)."
        },
        page: {
          type: "string",
          description: "Page to capture: its pageTechName, its name or its number from 1. Empty: the first page."
        },
        device: {
          type: "string",
          enum: ["desktop", "mobile"],
          description: "desktop (1280 px, default) or mobile (390 px): use mobile when the layout on a phone matters."
        },
        question: {
          type: "string",
          description: "Optional: what the description must check, in addition to the exact texts, the layout and the visual defects."
        },
        captureId: {
          type: "string",
          description: "The captureId of a pending answer: keeps waiting for that capture instead of requesting a new one."
        },
        token: nocodeFormsTokenProperty()
      },
      required: ["formId"],
      additionalProperties: false
    };
  }

  // nocode-form-preview-inspect (js/nocode_preview_inspect.js): the form, its page, the device and a short path.
  function nocodeFormPreviewInspectInputSchema() {
    return {
      type: "object",
      properties: {
        project: nocodeFormsProjectProperty(),
        formId: {
          type: "string",
          description: "Id of the form whose preview to inspect, from the current No Code context (its latest saved version, published or not)."
        },
        page: {
          type: "string",
          description: "Page to inspect: its pageTechName, its name or its number from 1. Empty: the first page."
        },
        device: {
          type: "string",
          enum: ["desktop", "mobile"],
          description: "desktop (1280 x 800, default) or mobile (390 x 844)."
        },
        steps: {
          type: "array",
          maxItems: 10,
          description: "Optional short path played after the first read, in the same call: what each step changed is answered (texts, field values computed, the steps of a flow). Nothing is written: a flow runs as a dry run and a call a step would send that may write data is held.",
          items: {
            type: "object",
            properties: {
              action: { type: "string", enum: ["fill", "click", "run", "page", "wait"], description: "fill a text field, click a control (an option of an open list too), run the flow of a button or a flow by its name as a dry run, go to a page, or wait." },
              target: { type: "string", description: "A ref of controls (e12) from this call's read, the name of a control as shown, for run a button or a flow name, or for page its pageTechName, name or number from 1." },
              value: { type: "string", description: "fill: the text to type." },
              ms: { type: "integer", minimum: 100, maximum: 5000, description: "wait: how long (1000 by default); else the pause after the step." }
            },
            required: ["action"],
            additionalProperties: false
          }
        },
        detail: {
          type: "array",
          maxItems: 3,
          items: { type: "string" },
          description: "Optional, up to 3 elements read in detail after the steps: refs (e12) of controls or names they show. Answers their HTML (secret values masked, 8 KB at most) and computed styles (box, margin, padding, border, display, overflow, font, colors, z-index)."
        },
        parents: {
          type: "integer",
          minimum: 0,
          maximum: 5,
          description: "With detail: how many boxes around each element to read too (tag, class, layout styles). 0 by default."
        },
        inspectId: {
          type: "string",
          description: "The inspectId of a pending answer: keeps waiting for that inspection instead of requesting a new one."
        },
        token: nocodeFormsTokenProperty()
      },
      required: ["formId"],
      additionalProperties: false
    };
  }

  // nocode-form-preview-inspect: inspected with the measures of the preview, pending with an inspectId, unavailable with a
  // reason, or error. Outside Tigo (no_conversation), the viewer of the form on this server.
  function nocodeFormPreviewInspectOutputSchema() {
    var size = openObjectSchema({ width: { type: "integer" }, height: { type: "integer" } });
    var finding = openObjectSchema({ kind: { type: "string" }, ref: { type: "string" }, message: { type: "string" }, info: { type: "boolean", description: "Not a defect by itself." } });
    return openObjectSchema({
      status: { type: "string", description: "inspected, pending, unavailable or error (error {code, message})." },
      reason: { type: "string", description: "unavailable: why (no_conversation, no_page, hidden_tab, unsupported, inspect_failed, unknown_page, timeout)." },
      inspectId: { type: "string" },
      secondsLeft: { type: "integer", description: "pending: about how many seconds before the final answer (inspected or unavailable)." },
      message: { type: "string" },
      formId: { type: "string" },
      device: { type: "string" },
      viewport: size,
      ready: { type: "boolean", description: "false: the application did not finish opening within 20 s." },
      page: openObjectSchema({ number: { type: "integer" }, count: { type: "integer" }, name: { type: "string" }, pageTechName: { type: "string" } }),
      durationMs: { type: "integer" },
      text: { type: "string", description: "The visible texts of the page, cut." },
      controls: { type: "array", items: { type: "string" }, description: "One line per control or heading: ref role \"name\" = \"value\" (flags) [x,y wxh]." },
      issues: { type: "array", items: finding, description: "What is wrong with the layout at this width." },
      pageHeight: { type: "integer", description: "The height of the page when it scrolls." },
      errors: { type: "array", items: openObjectSchema({ message: { type: "string" }, where: { type: "string" }, count: { type: "integer" } }) },
      errorsNote: { type: "string", description: "Why errors may be incomplete." },
      consoleWarnings: { type: "integer" },
      failedCalls: { type: "array", items: openObjectSchema({ call: { type: "string" }, status: { type: "integer" }, count: { type: "integer" }, studio: { type: "boolean", description: "A file of No Code Studio itself, not of the form." } }) },
      held: { type: "array", items: { type: "string" }, description: "Calls a step would have sent that may write data: never sent." },
      dialogs: { type: "array", items: openObjectSchema({}) },
      popups: { type: "array", items: { type: "string" } },
      steps: { type: "array", items: openObjectSchema({}), description: "Each step: ok or error, what appeared and disappeared, values (fields it changed), flows (each run with notSent: what it would have sent), flowSteps (each step of a flow with its value and the vars its formulas gave; skipped: a step the dry run did not play), wouldOpen (the page a skipped step would have opened), calls, overlays, held calls, new errors; the last one also its controls and issues." },
      details: { type: "array", items: openObjectSchema({}), description: "The elements asked in detail: html, shadowHtml, styles, parents; or error." },
      traceNote: { type: "string", description: "Why flow steps are missing." },
      left: { type: "string", description: "A step left the application: the path stopped there." },
      next: { type: "string" },
      previewUrl: { type: "string", description: "no_conversation: the viewer of the form on this server, to inspect in your own browser signed in as the user." },
      pageUrl: { type: "string" },
      error: openObjectSchema({ code: { type: "string" }, message: { type: "string" } })
    });
  }

  // nocode-form-preview-capture (js/nocode_preview_capture.js): captured with the image and its description, pending with a
  // captureId, unavailable with a reason, or error. Outside Tigo (no_conversation), the viewer of the form on this server.
  function nocodeFormPreviewCaptureOutputSchema() {
    var size = openObjectSchema({ width: { type: "integer" }, height: { type: "integer" } });
    return openObjectSchema({
      status: { type: "string", description: "captured, pending, unavailable or error (error {code, message})." },
      reason: { type: "string", description: "unavailable: why (no_conversation, sharing_off, declined, sharing_unavailable, no_page, unsupported, unsupported_browser, render_timeout, capture_failed, unknown_page, timeout)." },
      captureId: { type: "string" },
      secondsLeft: { type: "integer", description: "pending: about how many seconds before the final answer (captured or unavailable)." },
      message: { type: "string" },
      formId: { type: "string" },
      page: { type: "string" },
      device: { type: "string" },
      path: { type: "string", description: "captured: the PNG in the conversation attachments." },
      width: { type: "integer" },
      height: { type: "integer" },
      description: { type: "string" },
      model: { type: "string" },
      usage: openObjectSchema({}),
      firstUsage: openObjectSchema({}),
      warning: { type: "string" },
      descriptionError: { type: "string" },
      previewUrl: { type: "string", description: "no_conversation: the viewer of the form on this server (the latest saved version, published or not), to open in your own browser signed in as the user; without a browser, to give to the user for the visual check." },
      pageUrl: { type: "string", description: "no_conversation with a page found: that page alone, without the navigation of the application." },
      viewport: size,
      error: openObjectSchema({ code: { type: "string" }, message: { type: "string" } })
    });
  }

  // workflow-* tools (js/workflow_tools.js): the arguments of lib_WorkflowEngine, typed. The definition syntax is in the
  // guide convertigo://guides/workflow-engine (drawers definition and definition-options), not repeated here.
  function workflowInputSchema(seq) {
    var key = { type: "string", pattern: "^[A-Za-z0-9_-]{1,80}$", description: "Key of the workflow (workflow-list)." };
    var revision = { type: "integer", minimum: 1, description: "draftRevision of the draft as read with workflow-get or returned by the last workflow-draft-put." };
    var definition = { type: "object", additionalProperties: true, description: "A whole workflow definition: workflowKey, title, fields, startForm, initialState, states (label, roles, on, always, view, ui, service...), progress, ui. Syntax: convertigo://guides/workflow-engine/definition." };
    var schemas = {
      tools_workflow_list: {
        properties: {
          view: { type: "string", enum: ["design", "startable"], default: "design", description: "design: every workflow (draft and published state) and the templates, designers only. startable: the published workflows the token user can start." },
          includeArchived: { type: "boolean", default: false, description: "Design view: also the archived workflows." }
        }
      },
      tools_workflow_get: {
        properties: {
          workflowKey: key,
          version: { description: "draft (default): the draft to edit, with its draftRevision; published: the current published version; or a published version number.", oneOf: [{ type: "string", enum: ["draft", "published"] }, { type: "integer", minimum: 1 }] }
        },
        required: ["workflowKey"]
      },
      tools_workflow_draft_create: {
        properties: {
          title: { type: "string", description: "Title shown to the users of the workflow." },
          workflowKey: { type: "string", pattern: "^[A-Za-z0-9_-]{1,80}$", description: "Key of the new workflow; it cannot change once published. Default: the key of the template when free, else derived from the title." },
          description: { type: "string" },
          templateKey: { type: "string", description: "Template from workflow-list (templates[].templateKey), e.g. purchase-request or Project:key." },
          definition: definition,
          fromForm: { type: "string", description: "Published No Code Studio form (published_<id>) whose answers start the requests; needs C8Oforms. Its fields become the fields of the workflow." },
          circuit: { type: "string", enum: ["approval", "two-levels"], default: "approval", description: "With fromForm: a manager approves, rejects or sends back (approval), or a manager then a director (two-levels)." },
          language: { type: "string", enum: ["en", "fr", "es", "it", "zh-CN"], default: "en", description: "With fromForm: language of the texts of the steps." }
        }
      },
      tools_workflow_draft_put: {
        properties: {
          workflowKey: key,
          expectedRevision: revision,
          definition: definition,
          patch: { type: "object", additionalProperties: true, description: "JSON merge patch of the draft (RFC 7386), instead of definition: objects merge, null removes a key, a list is replaced whole. Example: {\"states\":{\"review\":{\"color\":\"purple\"}},\"fields\":{\"oldField\":null}}." },
          notes: { type: "string", description: "Notes of the draft, kept with its next publication." }
        },
        required: ["workflowKey", "expectedRevision"]
      },
      tools_workflow_validate: {
        properties: {
          workflowKey: key,
          definition: definition
        }
      },
      tools_workflow_simulate: {
        properties: {
          workflowKey: key,
          source: { type: "string", enum: ["draft", "published"], default: "draft", description: "Which definition of workflowKey: the draft (designers) or a published version." },
          version: { type: "integer", minimum: 1, description: "A published version (source published by default when given); without it, the current one." },
          definition: definition,
          instanceId: { type: "string", description: "A request: the dry run of one event on it as it is now, with the rights of the token user." },
          state: { type: "string", description: "State key to start from; default the initial state." },
          data: { type: "object", additionalProperties: true, description: "Data of the simulated request, e.g. the result a service step would have stored." },
          businessKey: { type: "string" },
          event: { type: "string", description: "One action to try from the state." },
          payload: { type: "object", additionalProperties: true, description: "Values of the form of that action, by field name." },
          path: {
            type: "array",
            maxItems: 20,
            description: "Actions chained from the state, each from where the previous one led; stops at the first refused.",
            items: { type: "object", properties: { event: { type: "string" }, payload: { type: "object", additionalProperties: true } }, required: ["event"], additionalProperties: false }
          },
          full: { type: "boolean", default: false, description: "Also the whole view model of the engine (large)." }
        }
      },
      tools_workflow_publish: {
        properties: {
          workflowKey: key,
          expectedRevision: { type: "integer", minimum: 1, description: "draftRevision the user checked (workflow-get or the last workflow-draft-put). A draft saved after it is refused." },
          confirm: { type: "boolean", description: "true only when the user explicitly asked to publish this workflow in the conversation. Without it nothing is published and the answer says what would be." },
          notes: { type: "string", description: "Notes of the version." }
        },
        required: ["workflowKey", "expectedRevision"]
      },
      tools_workflow_requests: {
        properties: {
          instanceId: { type: "string", description: "One request to read; the list arguments are then ignored." },
          scope: { type: "string", enum: ["inbox", "started", "involved", "all"], default: "inbox", description: "inbox: the tasks of the token user and its roles; started: the requests it started; involved: those it acted on; all: every request (WorkflowAdmin, or the readers of the workflow named by workflowKey)." },
          workflowKey: key,
          status: { type: "string", enum: ["active", "completed", "cancelled", "all"] },
          state: { type: "string", description: "Only the requests at this state key." },
          businessKey: { type: "string" },
          search: { type: "string", description: "Text searched in the title, the business key and the id." },
          includeTests: { type: "boolean", default: false, description: "Also the test requests started on drafts." },
          limit: { type: "integer", minimum: 1, maximum: 200, default: 20 },
          skip: { type: "integer", minimum: 0, default: 0, description: "Requests to skip: the next page when hasMore is true." },
          full: { type: "boolean", default: false, description: "With instanceId: also the whole view model of the engine." }
        }
      },
      tools_workflow_catalog: {
        properties: {
          project: { type: "string", description: "Only this loaded project. The agent stack and the workflow libraries (lib_WorkflowEngine, lib_WorkflowEngine_ui_ngx) are listed only when named." },
          kind: { type: "string", enum: ["all", "sequences", "pages", "components", "forms"], default: "all" },
          search: { type: "string", description: "Text searched in the qualified names, routes, titles and comments." },
          limit: { type: "integer", minimum: 1, maximum: 500, default: 150, description: "Sequences, pages and components listed at most, in all; truncated tells when more match." }
        }
      }
    };
    var schema = schemas[seq];
    if (!schema) {
      return null;
    }
    var out = { type: "object", properties: schema.properties, additionalProperties: false };
    if (schema.required) {
      out.required = schema.required;
    }
    return out;
  }

  // nocode-workflow-* tools (js/nocode_workflow_tools.js): the Workflow Studio of No Code Studio, for a No Code user.
  function nocodeWorkflowInputSchema(seq) {
    var key = { type: "string", pattern: "^[A-Za-z0-9_-]{1,80}$", description: "Key of the workflow (nocode-workflow-list)." };
    var revision = { type: "integer", minimum: 1, description: "draftRevision read with nocode-workflow-get or returned by the last change." };
    var language = { type: "string", enum: ["en", "fr", "es", "it", "zh-CN"], default: "en", description: "Language of the user: the texts of the templates, of the workflow and of its forms." };
    var definition = { type: "object", additionalProperties: true, description: "The whole workflow definition as nocode-workflow-get answers it: workflowKey, title, fields, startForm, initialState, states (label, roles, on, ui.form...), progress, roleDirectory. Values are {{ }} templates ({{ amount }}, {{ api.user.email }}), conditions C8Oforms conditions ({ field, operator, value }, { all: [...] }, { any: [...] }), never =expressions; a user in a list of roles is their e-mail address." };
    var schemas = {
      tools_nocode_workflow_list: {
        properties: { language: language }
      },
      tools_nocode_workflow_get: {
        properties: { workflowKey: key },
        required: ["workflowKey"]
      },
      tools_nocode_workflow_create: {
        properties: {
          title: { type: "string", description: "Name of the workflow, in the language of the user." },
          templateKey: { type: "string", description: "A template of nocode-workflow-list (templates[].templateKey)." },
          fromForm: { type: "string", description: "A published No Code Studio form (published_<id> or <id>) whose fields make the workflow; its submit gets the action Start a workflow and it is published again." },
          circuit: { type: "string", enum: ["approval", "two-levels"], default: "approval", description: "With fromForm: a manager approves, rejects or sends back (approval), or a manager then a director (two-levels)." },
          description: { type: "string" },
          language: language
        },
        required: ["title"]
      },
      tools_nocode_workflow_update: {
        properties: {
          workflowKey: key,
          expectedRevision: revision,
          definition: definition,
          patch: { type: "object", additionalProperties: true, description: "JSON merge patch of the draft (RFC 7386), instead of definition: objects merge, null removes a key, a list is replaced whole. Example: {\"states\":{\"review\":{\"roles\":[\"Managers\",\"jane@example.com\"],\"on\":{\"approve\":{\"guard\":{\"field\":\"amount\",\"operator\":\"greater\",\"value\":0}}}}}}. A role directory: {\"roleDirectory\":{\"table\":{\"id\":912},\"emailColumn\":\"Email\",\"roleColumn\":\"Role\"}}, a table of nocode-baserow-catalog-list." },
          notes: { type: "string", description: "Notes of the draft, kept with its next publication." }
        },
        required: ["workflowKey", "expectedRevision"]
      },
      tools_nocode_workflow_form_create: {
        properties: {
          workflowKey: key,
          expectedRevision: revision,
          kind: { type: "string", enum: ["start", "step", "invite"], default: "step", description: "start: the form that starts a request; step: the form of a step (stateKey); invite: the form an outside respondent fills for a service step (stateKey)." },
          stateKey: { type: "string", description: "Key of the state in definition.states, for a step or an invitation." },
          fields: { type: "array", items: { type: "string" }, description: "For an invitation: the names of the workflow fields the respondent fills." },
          language: language
        },
        required: ["workflowKey", "expectedRevision"]
      },
      tools_nocode_workflow_publish: {
        properties: {
          workflowKey: key,
          expectedRevision: { type: "integer", minimum: 1, description: "draftRevision the user checked. A draft saved after it is refused." },
          confirm: { type: "boolean", description: "true only when the user explicitly asked to publish this workflow in the conversation. Without it nothing is published and the answer says what would be, forms included." },
          notes: { type: "string", description: "Notes of the version." }
        },
        required: ["workflowKey", "expectedRevision"]
      }
    };
    var schema = schemas[seq];
    if (!schema) {
      return null;
    }
    var out = { type: "object", properties: schema.properties, additionalProperties: false };
    if (schema.required) {
      out.required = schema.required;
    }
    return out;
  }

  // What every workflow-* tool answers: status first; actor is the user the call acted as and the roles the engine gave it.
  function workflowOutputSchema() {
    return openObjectSchema({
      status: { type: "string", enum: ["ok", "confirmation_required", "bad_request", "auth_required", "forbidden", "not_found", "conflict", "invalid", "unavailable", "error"] },
      actor: openObjectSchema({
        user: { type: "string" },
        roles: stringArraySchema(),
        isDesigner: { type: "boolean" },
        isAdmin: { type: "boolean" }
      }),
      error: openObjectSchema({ code: { type: "string" }, message: { type: "string" }, hint: { type: "string" } })
    });
  }

  function nocodeFormVersionCreateInputSchema() {
    return {
      type: "object",
      properties: {
        project: nocodeFormsProjectProperty(),
        id: {
          type: "string",
          description: "Draft form document id of the application from the current No Code context (nocode-form-list, nocode-form-get), without the published_ prefix."
        },
        name: {
          type: "string",
          maxLength: 120,
          description: "Name of the version, as the user sees it in the version history of No Code Studio: what it keeps, for example \"Before the new menu\" (120 characters at most)."
        },
        token: nocodeFormsTokenProperty()
      },
      required: ["id", "name"],
      additionalProperties: false
    };
  }

  // The groups of No Code Studio (js/nocode_groups.js): a name, and the users to put in it by their e-mail addresses.
  function nocodeGroupMembersProperty(required) {
    return {
      type: "array",
      maxItems: 50,
      items: { type: "string" },
      description: (required ? "" : "Optional: ") + "the e-mail addresses of users of No Code Studio to put in the group (50 at most), as the user gave them."
    };
  }

  function nocodeGroupInputSchema(seq) {
    var project = nocodeFormsProjectProperty();
    var token = nocodeFormsTokenProperty();
    if (seq === "tools_nocode_group_list") {
      return {
        type: "object",
        properties: {
          project: project,
          name: { type: "string", description: "Optional: only the groups whose name contains this text (case ignored)." },
          token: token
        },
        additionalProperties: false
      };
    }
    if (seq === "tools_nocode_group_create") {
      return {
        type: "object",
        properties: {
          project: project,
          name: { type: "string", maxLength: 100, description: "Name of the new group, exactly as workflow steps will name it in their roles." },
          members: nocodeGroupMembersProperty(false),
          token: token
        },
        required: ["name"],
        additionalProperties: false
      };
    }
    return {
      type: "object",
      properties: {
        project: project,
        group: { type: "string", description: "Name of an existing group, exactly as nocode-group-list gives it." },
        members: nocodeGroupMembersProperty(true),
        token: token
      },
      required: ["group", "members"],
      additionalProperties: false
    };
  }

  function nocodeFormPublishInputSchema() {
    return {
      type: "object",
      properties: {
        project: nocodeFormsProjectProperty(),
        id: {
          type: "string",
          description: "Draft form document id from the current No Code context, without the published_ prefix."
        },
        rev: {
          type: "string",
          description: "Revision of the draft the user checked: form._rev from nocode-form-get, or rev from the last create/edit/update. A newer saved revision is refused as a conflict and nothing is published."
        },
        confirm: {
          type: "boolean",
          description: "Set true only when the user explicitly asked to publish this form in the conversation. Never publish on your own initiative or as a next step of a create or an edit."
        },
        access: {
          type: "string",
          enum: ["authenticated", "anonymous"],
          description: "First publication only. authenticated (default): only signed-in users the form is shared with may answer. anonymous: anyone with the link may answer without signing in; use it only when the user asked for such a link. Omit it on a republication, which keeps the current access."
        },
        publishId: {
          type: "string",
          description: "publishId of a publication that answered status running: given with id, rev and confirm as its next says, the call waits for that same publication and answers its result; with a publishId the tool never publishes again."
        },
        accessKey: {
          type: "string",
          description: "After the user's go on a go card (nocode-publish-ask): its access.key. Who the publication reaches is read again just before it; when it changed since the go, nothing is published (access_moved)."
        },
        token: nocodeFormsTokenProperty()
      },
      required: ["id", "rev", "confirm"],
      additionalProperties: false
    };
  }

  function nocodeFormEditOperationSchema() {
    return {
      type: "object",
      description: "One semantic form edit. Prefer names when stable; use ids when available from a prior fetch/result. Use fieldObject for new components with the same reduced component shape accepted by nocode-form-compile.",
      properties: {
        action: {
          type: "string",
          // The operations are those of the C8Oforms of the server (its contract, section editTool): no list here, a
          // newer C8Oforms may add one.
          description: "Semantic edit action. finalize_baserow_bindings resumes an already saved creation, as the only operation, using real ids and the authenticated creator; never retry create. Other common choices: add_page, update_page, add_field, update_field, move_field, add_flow, update_flow (completes a flow the form has, never add_flow with its id), add_flow_element."
        },
        page: { type: "string", description: "Page technical name or visible page name. Use pageName for clarity when matching by visible name." },
        pageTechName: { type: "string", description: "Target pageTechName." },
        pageName: { type: "string", description: "Target visible page name." },
        field: { type: "string", description: "Field id or technical name. Use fieldName for clarity when matching by component name." },
        fieldId: { type: "string", description: "Target field id." },
        fieldName: { type: "string", description: "Target field name." },
        flow: { type: "string", description: "Flow id or name, depending on the operation." },
        flowId: { type: "string", description: "Target flow id." },
        flowName: { type: "string", description: "Target flow name." },
        element: { description: "For add/update flow element, the element object; otherwise target element id/name may be supplied as string." },
        elementId: { type: "string", description: "Target flow element id." },
        elementName: { type: "string", description: "Target flow element name." },
        parent: { type: "string", description: "Parent field/flow element id when adding or moving inside a container." },
        parentId: { type: "string", description: "Parent field/flow element id when adding or moving inside a container." },
        parentFieldId: { type: "string", description: "Parent field id when adding or moving a field inside a layout/container." },
        parentElementId: { type: "string", description: "Parent flow element id when adding or moving inside an if/loop/action container." },
        refKey: { type: "string", enum: ["childrenRefs", "childrenRefsElse"], description: "Flow child reference branch. Default childrenRefs." },
        index: { type: "integer", minimum: 0, description: "Destination place from 0: among the parent's children, or among the top-level components of the page for a field (a page or a flow element in its own list); a top-level place past the last component of the page is refused. Omit to append." },
        before: { type: "string", description: "add_field, move_field: put the field just before this component (name or id), in its container when it has one." },
        after: { type: "string", description: "add_field, move_field: put the field just after this component (name or id), in its container when it has one." },
        fromIndex: { type: "integer", minimum: 0, description: "Source index for move_page when no page identifier is supplied." },
        toIndex: { type: "integer", minimum: 0, description: "Destination index for move_page; for move_flow_element the same as index (where the contract lists it for move_flow_element)." },
        fromFlowId: { type: "string", description: "Source flow id for move_flow_element." },
        fromFlowName: { type: "string", description: "Source flow name for move_flow_element." },
        toFlowId: { type: "string", description: "Destination flow id for move_flow_element." },
        toFlowName: { type: "string", description: "Destination flow name for move_flow_element." },
        name: { type: "string", description: "Visible/technical name used by add or update operations." },
        description: { type: "string", description: "Description HTML/text used by root, page, or field operations." },
        language: { type: "string", description: "Root language for set_root." },
        styleSheet: { type: ["string", "null"], description: "set_root: the style sheet of the application (config.styleSheet, CSS for every page; null or empty takes it off). The style sheet of a page is update_page patch { styleSheet }. See styleRendering of nocode-form-contract-get." },
        backgroundColor: { type: "string", description: "Wallpaper color for set_media/set_root." },
        thumbnailColor: { type: "string", description: "Application/form thumbnail color for set_media/set_root." },
        thumbnailImage: nocodeThumbnailImageSchema(),
        navigationMode: { type: "string", enum: ["tabs", "buttons", "custom"], description: "Navigation used for an added page. Omit to inherit the adjacent page's navigation; custom disables automatic tabs/buttons." },
        pageObject: { type: "object", additionalProperties: true, description: "Page payload for add_page/update_page, for example {name:'Details', iconName:'people', enabledTab:true}." },
        fieldObject: { type: "object", additionalProperties: true, description: "Component payload for add_field/add_component. Use reduced component shape: {type:'text', name:'child_name', description:'Child name', mandatory:true} or {type:'layout', name:'row', children:[...]}." },
        patch: { type: "object", additionalProperties: true, description: "JSON merge patch for set_root/update_page/update_field/update_flow/update_flow_element. For component config, patch under config, e.g. {config:{mandatory:false, label:'Name'}}. update_flow: {name, triggers, elements}, each list whole. update_flow_element with another type: the step is replaced (its id, name and place kept), not merged." },
        pageData: { type: "object", additionalProperties: true, description: "Page object for add_page/update_page." },
        flowData: { type: "object", additionalProperties: true, description: "Flow object for add_flow/update_flow." }
      },
      required: ["action"],
      additionalProperties: true,
      examples: [
        { action: "add_page", name: "Details", index: 1, navigationMode: "tabs" },
        { action: "add_field", pageName: "Details", fieldObject: { type: "text", name: "child_name", description: "Child name", mandatory: true } },
        { action: "add_field", parentFieldId: "1779979310404", fieldObject: { type: "select", name: "status", description: "Status", values: ["Open", "Closed"] } },
        { action: "update_field", fieldName: "child_name", patch: { config: { mandatory: false } } },
        { action: "remove_field", fieldName: "child_name" },
        { action: "move_field", fieldName: "status", pageName: "Details", index: 0 },
        { action: "add_flow_element", flowId: "flow_save", element: { type: "toast", message: "Saved" } },
        { action: "update_flow", flowId: "flow_open", patch: { triggers: [{ on: "page_enter", page: "Details" }] } }
      ]
    };
  }

  function nocodeFormEditInputSchema() {
    return {
      type: "object",
      properties: {
        project: nocodeFormsProjectProperty(),
        id: {
          type: "string",
          description: "C8Oforms document id to fetch through APIV2_getDocument before editing."
        },
        rev: {
          type: "string",
          description: "Optional revision you read (rev of nocode-form-get or of your last write). A form at another revision now is refused before anything is saved (conflict, revision_changed): read it again."
        },
        operations: {
          description: "Ordered semantic edit operations, or one operation object. Use this instead of nocode-form-update for structural edits. Examples: [{action:'add_page', name:'Details'}], [{action:'add_field', pageName:'Details', fieldObject:{type:'text', name:'child_name', description:'Child name'}}], [{action:'remove_field', fieldName:'obsolete_field'}]. The tool applies them in memory, validates, then persists only through C8Oforms.APIV2_updateFormulaireDocument.",
          oneOf: [
            {
              type: "array",
              items: nocodeFormEditOperationSchema()
            },
            nocodeFormEditOperationSchema(),
            { type: "string" }
          ]
        },
        operation: Object.assign(nocodeFormEditOperationSchema(), {
          description: "Alias for operations when sending a single operation object, for example {action:'add_page', name:'Details'}."
        }),
        editId: {
          type: "string",
          description: "editId of an edit that answered status running (a large form): given alone with id, no operations, the call waits for that same edit and answers its result. Never send the operations of a running edit again."
        },
        whole: {
          type: "boolean",
          default: false,
          description: "Optional. The answer says what the write changed (changed: added, moved, updated, removed, with ids and names) and, apart, what it took out of the application (removed), not the form. true also answers the saved form whole: many answer pages on an application, rarely needed (read a part with nocode-form-get instead)."
        },
        token: nocodeFormsTokenProperty(),
        reveal: {
          type: "boolean",
          default: false,
          description: "Set true when the host UI reveal mode is enabled, so No Code Studio can switch to the edited form and show the changes."
        }
      },
      required: ["id"],
      additionalProperties: false,
      examples: [
        {
          id: "1712345678901",
          operations: [
            { action: "add_page", name: "Details", navigationMode: "tabs" },
            { action: "add_field", pageName: "Details", fieldObject: { type: "text", name: "child_name", description: "Child name", mandatory: true } }
          ]
        },
        {
          id: "1712345678901",
          operations: { action: "update_field", fieldName: "child_name", patch: { config: { mandatory: false } } }
        }
      ]
    };
  }

  function nullableObjectSchema(properties) {
    var schema = openObjectSchema(properties);
    schema.type = ["object", "null"];
    return schema;
  }

  function openObjectSchema(properties) {
    return {
      type: "object",
      properties: properties || {},
      additionalProperties: true
    };
  }

  function closedObjectSchema(properties) {
    return {
      type: "object",
      properties: properties || {},
      additionalProperties: false
    };
  }

  function nullableSchema(schema) {
    return {
      oneOf: [
        cloneObject(schema, schema || {}),
        { type: "null" }
      ]
    };
  }

  function stringArraySchema() {
    return {
      type: "array",
      items: { type: "string" }
    };
  }

  // answer-page (js/mcp_answer_pages.js): the pages of an answer over the budget a client shows at once.
  function answerPageInputSchema() {
    return {
      type: "object",
      properties: {
        answerId: { type: "string", description: "partialAnswer.answerId of the answer to read." },
        page: { type: "integer", minimum: 1, default: 2, description: "The page to read, 1 to partialAnswer.pages, in order (default 2)." }
      },
      required: ["answerId"],
      additionalProperties: false
    };
  }

  // Every field typed: Vibe types a tool's answer for its scripts from the output schema. described adds the
  // descriptions (answer-page's own schema); every other output schema declares it without them (decorateOutput).
  function partialAnswerSchema(described) {
    var schema = openObjectSchema({
      tool: { type: "string" },
      answerId: { type: "string" },
      page: { type: "integer" },
      pages: { type: "integer" },
      chars: { type: "integer" },
      howTo: { type: "string" },
      next: { type: "string" },
      last: { type: "boolean" },
      kept: { type: "boolean" },
      text: { type: "string" }
    });
    if (described) {
      schema.properties.chars.description = "Characters of the whole answer's JSON text.";
      schema.properties.next.description = "The call that reads the next page.";
      schema.properties.kept.description = "false: too large to keep, this is its beginning only.";
      schema.properties.text.description = "A piece of the answer's JSON text: the texts of pages 1 to pages joined in order are the whole answer.";
    }
    return schema;
  }

  function answerPageOutputSchema() {
    return openObjectSchema({ partialAnswer: partialAnswerSchema(true) });
  }

  // next-steps (js/next_steps.js): the agent's offers at the end of a turn, shown under its answer in the Tigo panel.
  // The project mode of No Code (js/nocode_pm_tools.js): the cards of the Tigo panel. Closed inputs with the public names
  // (the router passes requests, options and checks to variables of other names); open outputs, every field typed.
  function pmToolsInputSchema(seq) {
    // The bounds and counts come from js/nocode_pm_tools.js, which cuts to the same bounds at run time, and each
    // description says its bound: in the second real trial (11/12) the models wrote longer texts four times and were
    // refused by the schema, which no description announced.
    if (typeof C8O.nocodePmTools === "undefined" || !C8O.nocodePmTools.BOUNDS) {
      include("js/nocode_pm_tools.js");
    }
    var pm = C8O.nocodePmTools;
    // the bound in characters and in words: a model counts words better than characters (a detail of 113 characters, 19
    // words, was refused by the client for a bound of 110 said in characters only, test-nocode 11/12)
    var bounded = function (key, description) {
      var max = pm.BOUNDS[key];
      return { type: "string", maxLength: max, description: description + " " + max + " characters at most, about " + Math.floor(max / 7) + " words." };
    };
    var token = nocodeFormsTokenProperty();
    var project = nocodeFormsProjectProperty();
    var requestIdProperty = { type: "string", pattern: "^r[0-9a-z]{5}$", description: "The id of a request, as the context of the turn lists it (r and five letters or digits)." };
    var formIdProperty = { type: "string", description: "The open application, as the context of the turn names it (Current form/application id)." };
    if (seq === "tools_nocode_requests_update") {
      return {
        type: "object",
        properties: {
          requests: {
            type: "array",
            minItems: 1,
            maxItems: pm.MAX_REQUESTS,
            description: "1 to " + pm.MAX_REQUESTS + " requests of the user for the open application; call again for more.",
            items: {
              type: "object",
              properties: {
                id: { type: "string", pattern: "^r[0-9a-z]{5}$", description: "An existing request, as the context of the turn lists it; leave it out for a new one." },
                title: bounded("title", "What the user asks, in their language (Ajouter le motif d'absence)."),
                status: { type: "string", enum: ["not_started", "in_progress", "done", "dropped"], description: "not_started (default for a new one), in_progress, done, or dropped when the user gives it up. To decide and to validate come from the cards." },
                page: bounded("page", "Optional: the page it is about, as No Code Studio names it."),
                note: bounded("note", "Optional: one line under the title, in the user's language."),
                after: { type: "string", pattern: "^r[0-9a-z]{5}$", description: "Optional: the id of a request it waits for." },
                attachment: bounded("attachment", "Optional: the name of the attached file it comes from (a pasted capture), never its content.")
              },
              additionalProperties: false
            }
          },
          project: project,
          token: token
        },
        required: ["requests"],
        additionalProperties: false
      };
    }
    if (seq === "tools_nocode_decision_ask") {
      return {
        type: "object",
        properties: {
          question: bounded("question", "The question, in the user's language: asked only when the answer changes what you build."),
          why: bounded("why", "Optional: what the answer changes, in the user's language."),
          topic: bounded("topic", "Optional: a few words naming the decision (Motif d'absence)."),
          requestId: requestIdProperty,
          options: {
            type: "array",
            minItems: pm.MIN_OPTIONS,
            maxItems: pm.MAX_OPTIONS,
            description: pm.MIN_OPTIONS + " to " + pm.MAX_OPTIONS + " choices, the recommended one first, each written in the user's language. The panel adds Other answer and Decide later itself.",
            items: {
              type: "object",
              properties: {
                label: bounded("label", "The choice as the user reads it."),
                detail: bounded("detail", "Optional: what this choice gives or costs."),
                short: bounded("short", "Optional: a few words for the line Decided."),
                recommended: { type: "boolean", description: "true on the one choice you recommend, at most one." }
              },
              required: ["label"],
              additionalProperties: false
            }
          },
          project: project,
          token: token
        },
        required: ["question", "options"],
        additionalProperties: false
      };
    }
    if (seq === "tools_nocode_validation_ask") {
      return {
        type: "object",
        properties: {
          id: formIdProperty,
          requestId: requestIdProperty,
          page: bounded("pageRef", "The page to look at: the name it shows, its pageTechName or its number from 1."),
          title: bounded("title", "Optional: the title of the card, else the one of the request, in the user's language."),
          summary: bounded("summary", "Optional: one line under the title, in the user's language."),
          project: project,
          token: token
        },
        required: ["id", "requestId", "page"],
        additionalProperties: false
      };
    }
    return {
      type: "object",
      properties: {
        id: formIdProperty,
        checks: { type: "array", maxItems: pm.MAX_CHECKS, items: { type: "string", maxLength: pm.BOUNDS.check }, description: "Optional: up to " + pm.MAX_CHECKS + " lines saying what you checked, " + pm.BOUNDS.check + " characters at most each." },
        note: bounded("publishNote", "Optional: a remark for the card."),
        project: project,
        token: token
      },
      required: ["id"],
      additionalProperties: false
    };
  }

  function pmToolsOutputSchema(seq) {
    var error = openObjectSchema({ code: { type: "string" }, message: { type: "string" } });
    var dropped = { type: "array", items: openObjectSchema({ index: { type: "integer" }, reason: { type: "string" }, why: { type: "string" } }) };
    var base = {
      status: { type: "string", description: "ok, or error with error {code, message}: panel_unsupported means ask in the text of your answer." },
      id: { type: "string" },
      error: error,
      next: { type: "string" }
    };
    if (seq === "tools_nocode_requests_update") {
      base.requests = { type: "array", items: openObjectSchema({ id: { type: "string" }, title: { type: "string" }, status: { type: "string" }, page: { type: "string" }, note: { type: "string" }, after: { type: "string" }, attachment: { type: "string" } }) };
      base.created = stringArraySchema();
      base.dropped = dropped;
    } else if (seq === "tools_nocode_decision_ask") {
      base.question = { type: "string" };
      base.why = { type: "string" };
      base.topic = { type: "string" };
      base.requestId = { type: "string" };
      base.options = { type: "array", items: openObjectSchema({ label: { type: "string" }, detail: { type: "string" }, short: { type: "string" }, recommended: { type: "boolean" } }) };
    } else if (seq === "tools_nocode_validation_ask") {
      base.requestId = { type: "string" };
      base.title = { type: "string" };
      base.summary = { type: "string" };
      base.page = openObjectSchema({ name: { type: "string" }, pageTechName: { type: "string" } });
      base.after = openObjectSchema({ url: { type: "string" } });
      base.before = { type: ["object", "null"], properties: { url: { type: "string" }, version: { type: "string" } }, additionalProperties: true };
      base.neverPublished = { type: "boolean" };
      base.pages = stringArraySchema();
    } else {
      var account = openObjectSchema({ who: { type: "string" }, kind: { type: "string" }, roles: stringArraySchema() });
      base.rev = { type: "string" };
      base.access = openObjectSchema({
        status: { type: "string", description: "computed (by C8Oforms) or unavailable: never say who loses the access when it is not computed." },
        reason: { type: "string" },
        key: { type: "string", description: "Pass it as accessKey to nocode-form-publish after the user's go." },
        losing: { type: "array", items: account },
        losingCount: { type: "integer" },
        gaining: { type: "array", items: account },
        gainingCount: { type: "integer" },
        reach: openObjectSchema({ users: { type: "integer" }, groups: { type: "integer" }, anyone: { type: "boolean" } }),
        firstPublication: { type: "boolean" },
        settingsChanged: { type: "boolean" }
      });
      base.version = { type: "string" };
      base.current = { type: ["object", "null"], properties: { version: { type: "string" }, access: { type: "string" } }, additionalProperties: true };
      base.validation = openObjectSchema({ errorCount: { type: "integer" }, warningCount: { type: "integer" } });
      base.checks = stringArraySchema();
      base.note = { type: "string" };
      base.errorCount = { type: "integer" };
    }
    return openObjectSchema(base);
  }

  function nextStepsInputSchema() {
    return {
      type: "object",
      properties: {
        steps: {
          type: "array",
          minItems: 1,
          maxItems: 3,
          description: "1 to 3 offers your answer makes, the most useful first.",
          items: {
            type: "object",
            properties: {
              label: { type: "string", maxLength: 60, description: "What the button shows: a few words in the user's language (Supprimer les données d'exemple)." },
              prompt: { type: "string", maxLength: 350, description: "The whole request a click puts in the input bar, in the user's language, as the user would send it." },
              kind: { type: "string", enum: ["prompt", "ui-action"], default: "prompt", description: "prompt, or ui-action for a screen of No Code Studio the user opens himself: its prompt says where to click." },
              target: { type: "string", maxLength: 40, description: "What it acts on: publish, validate, database, sample-data, design, page:<name>, table:<name>; for ui-action share, qr, templates or preview." }
            },
            required: ["label", "prompt"],
            additionalProperties: false
          }
        }
      },
      required: ["steps"],
      additionalProperties: false
    };
  }

  function nextStepsOutputSchema() {
    return openObjectSchema({
      status: { type: "string", description: "ok, or error with error {code, message}." },
      steps: {
        type: "array",
        description: "The steps kept, cleaned: what the panel shows.",
        items: openObjectSchema({ label: { type: "string" }, prompt: { type: "string" }, kind: { type: "string" }, target: { type: "string" } })
      },
      shown: { type: "boolean", description: "true when a Tigo panel shows them; false: say them in your answer." },
      dropped: { type: "array", items: openObjectSchema({ index: { type: "integer" }, label: { type: "string" }, reason: { type: "string" }, why: { type: "string" } }) },
      next: { type: "string" },
      error: openObjectSchema({ code: { type: "string" }, message: { type: "string" } })
    });
  }

  // skill-install (js/skill_package.js): the skill of a client that has none or an out-of-date one.
  function skillInstallInputSchema() {
    return {
      type: "object",
      properties: {
        harness: { type: "string", default: "generic", description: "Your harness: codex, claude, vibe or generic. Sets targetDir and the setup the skill names." },
        skill: { type: "string", default: "convertigo-nocode", description: "convertigo-nocode (default) or convertigo-generalist. One skill per call." },
        installedVersion: { type: "string", description: "The `Skill guidance version` of the installed SKILL.md; empty when the skill is not installed." },
        installedFiles: {
          type: "array",
          description: "The files of the installed skill folder, {path, sha256} or plain names: answers what to create, update or delete.",
          items: { anyOf: [{ type: "string" }, closedObjectSchema({ path: { type: "string" }, sha256: { type: "string" } })] }
        },
        plan: { type: "boolean", default: false, description: "true: the files with their checksums and the obsolete ones, without content." },
        file: { type: "string", description: "One file by its plain name (a drawer such as checks.md, or SKILL.md): its content alone." },
        all: { type: "boolean", default: false, description: "true: every file with its content (long: it comes in answer pages)." }
      },
      additionalProperties: false
    };
  }

  function skillInstallOutputSchema() {
    var str = { type: "string" };
    var strings = stringArraySchema();
    return openObjectSchema({
      status: { type: "string", enum: ["install", "plan", "up_to_date", "ok", "not_applicable", "invalid", "error"] },
      skill: str,
      version: { type: "string", description: "The guidance version this MCP serves; the installed SKILL.md carries it." },
      installedVersion: str,
      upToDate: { type: "boolean" },
      harness: str,
      targetDir: { type: "string", description: "The skill folder to write the files in." },
      message: str,
      howTo: strings,
      files: { type: "array", description: "Each file: path, chars, bytes, sha256, action (write, create, update, unchanged) and its resource URI.", items: openObjectSchema({}) },
      obsolete: strings,
      remaining: strings,
      missingFiles: strings,
      refusedPaths: strings,
      content: { type: "string", description: "The content of SKILL.md (or of the file asked): apply it at once." },
      contents: { type: "array", items: openObjectSchema({ path: str, content: str }) },
      path: str,
      writeTo: str,
      chars: { type: "integer" },
      bytes: { type: "integer" },
      sha256: str,
      resource: str
    });
  }

  // project-brief, project-notes-write and viewer-sign-in (js/project_brief.js, js/viewer_session.js).
  function projectBriefInputSchema() {
    return {
      type: "object",
      properties: {
        project: { type: "string", description: "The project to describe (exact technical name)." },
        page: { type: "string", description: "A page name: adds every object of that page, one line each with its QName suffix, and the CSS rules of the classes it uses." },
        classes: {
          description: "CSS classes whose rules to add, for example [\"app-kpi\", \"app-cols-4\"].",
          oneOf: [{ type: "array", items: { type: "string" } }, { type: "string" }]
        },
        tables: { type: "boolean", default: true, description: "false skips reading the tables and fields of the SQL connectors." }
      },
      required: ["project"],
      additionalProperties: false
    };
  }

  function projectBriefOutputSchema() {
    var str = { type: "string" };
    var strings = stringArraySchema();
    var rule = closedObjectSchema({ source: str, selector: str, media: str, declarations: str });
    return openObjectSchema({
      project: str,
      version: str,
      notes: openObjectSchema({
        path: { type: "string", description: "The notes file of the project, written with project-notes-write." },
        present: { type: "boolean" },
        chars: { type: "number" },
        text: { type: "string", description: "The notes (secrets masked): the conventions and decisions of earlier turns. Follow them." },
        truncated: { type: "boolean" },
        masked: { type: "number", description: "Values masked as secrets." },
        otherFiles: strings
      }),
      app: {
        description: "The NGX application, null when the project has none.",
        oneOf: [{ type: "null" }, openObjectSchema({
          qname: str,
          rootPage: str,
          menus: { type: "array", items: openObjectSchema({ name: str, qname: str, pages: strings }) },
          guard: { oneOf: [{ type: "null" }, openObjectSchema({ qname: str, type: str, redirectUnauthenticatedTo: str, protectedPages: strings, guestOnlyPages: strings, allowByDefault: { type: ["boolean", "null"] } })] },
          sharedComponents: strings
        })]
      },
      pages: {
        type: "array",
        items: openObjectSchema({
          name: str,
          qname: str,
          segment: { type: "string", description: "Route segment of the page." },
          title: str,
          inMenu: { type: "boolean" },
          calls: { type: "array", items: str, description: "Requestables the page calls (CallSequenceAction)." },
          opens: { type: "array", items: str, description: "Pages it navigates to." },
          ownStyle: { type: "boolean", description: "true when the page has a style of its own." },
          components: { type: "array", items: str, description: "Its main components: lists with their columns and fields, KPI cards, forms, buttons." }
        })
      },
      page: openObjectSchema({
        page: str,
        qname: { type: "string", description: "The QName of the page: an object's QName is this, a dot, and the path at the start of its line." },
        lines: { type: "array", items: str, description: "One object per line: its QName suffix, then <tag> bean props {attribute QName suffix name=value}, text, event or action." },
        truncated: { type: "boolean" }
      }),
      pageSummary: { oneOf: [{ type: "null" }, openObjectSchema({ name: str, qname: str, segment: str, title: str, inMenu: { type: "boolean" }, calls: strings, opens: strings, ownStyle: { type: "boolean" }, components: strings })] },
      sequences: {
        type: "array",
        items: openObjectSchema({
          name: str,
          access: { type: "string", description: "roleChecked, signedInOnly, anonymous or private." },
          inputs: strings,
          calls: strings,
          session: { type: "string", description: "open (signs a user in), close (signs out) or empty." }
        })
      },
      data: {
        type: "array",
        items: openObjectSchema({
          name: str,
          kind: str,
          transactions: { type: "number" },
          tables: { type: "array", items: openObjectSchema({ name: str, view: { type: "boolean" }, fields: strings }) },
          error: str
        })
      },
      auth: openObjectSchema({
        signIn: strings,
        signOut: strings,
        loginPages: strings,
        roles: strings,
        testSession: { type: "string", description: "How to check the pages behind the sign-in in the Studio browser." }
      }),
      references: { type: "array", items: openObjectSchema({ project: str, used: { type: "boolean" } }) },
      styles: openObjectSchema({
        sources: { type: "array", items: openObjectSchema({ name: str, qname: str, kind: { type: "string", description: "app, theme, page or shared." }, page: str, chars: { type: "number" }, rules: { type: "number" } }) },
        classes: { type: "array", items: openObjectSchema({ name: str, definedIn: strings, usedIn: strings, rules: { type: "array", items: rule } }) },
        undefinedClasses: strings,
        variables: openObjectSchema({ app: strings, ionColors: strings, other: { type: "number" } }),
        pagesWithoutStyle: strings,
        appStyles: strings,
        mainAppStyle: { type: "string", description: "The app style the pages' classes come from: where a style shared by several pages goes." },
        pageStyle: { type: "string", description: "With page: the UIStyle of that page, empty when it has none." },
        theme: strings
      }),
      warnings: strings,
      next: strings
    });
  }

  function projectNotesWriteInputSchema() {
    return {
      type: "object",
      properties: {
        project: { type: "string", description: "The project whose notes to write." },
        text: { type: "string", description: "The Markdown of the notes (replace) or of the section to add (append). Never a password, token or key." },
        mode: { type: "string", enum: ["replace", "append"], default: "replace" }
      },
      required: ["project", "text"],
      additionalProperties: false
    };
  }

  function projectNotesWriteOutputSchema() {
    return openObjectSchema({
      project: { type: "string" },
      path: { type: "string" },
      status: { type: "string", enum: ["created", "replaced", "appended"] },
      chars: { type: "number" }
    });
  }

  // databaseobject-copy (js/tools_databaseobject_copy.js): a copy of an object and its children, priorities renewed.
  function databaseobjectCopyInputSchema() {
    return {
      type: "object",
      properties: {
        source: { type: "string", description: "QName of the object to copy, for example App.Application.NgxApp.pg:Model or App.sq:model_sequence." },
        target: { type: "string", description: "The parent to copy into (at inside), or the sibling to copy next to (at before or after)." },
        at: { type: "string", enum: ["inside", "before", "after"], default: "inside", description: "inside: last child of target; before or after: next to target, under its parent." },
        position: { type: "string", enum: ["inside", "before", "after"], description: "Alias of at." },
        name: { type: "string", description: "Name of the copy; default the source name. A name the target parent already has is refused." },
        retargetProject: { type: "boolean", default: false, description: "For a copy into another project: the copy's references to the source project name the target project instead." },
        autoSave: { type: "boolean", default: true, description: "Set false to keep the copy in memory and skip the project save." }
      },
      required: ["source", "target"],
      additionalProperties: false
    };
  }

  // project-changes (js/write_journal.js): the writes and the runs of the conversation, one line each.
  function projectChangesInputSchema() {
    return {
      type: "object",
      properties: {
        project: { type: "string", description: "Only the objects, files and runs of this project (exact technical name)." },
        since: { type: "number", description: "Only what happened from this time on, in milliseconds since 1970." }
      },
      additionalProperties: false
    };
  }

  function databaseobjectCopyOutputSchema() {
    return openObjectSchema({
      status: { type: "string" },
      source: { type: "string" },
      qname: { type: "string", description: "QName of the copy: adapt it with databaseobject-tree-apply." },
      parentQName: { type: "string" },
      name: { type: "string" },
      className: { type: "string" },
      at: { type: "string" },
      objects: { type: "number", description: "Objects created: the copy and everything under it." },
      prioritiesRenewed: { type: "number" },
      referencesRenewed: { type: "number" },
      sourceProjectReferences: { type: "number" },
      retargeted: { type: "boolean" },
      saved: { type: "boolean" },
      saveMessage: { type: "string" },
      structure: nullableSchema(openObjectSchema({
        lines: stringArraySchema(),
        truncated: { type: "boolean" },
        how: { type: "string" }
      })),
      warnings: stringArraySchema(),
      errors: stringArraySchema(),
      next: { type: "string" }
    });
  }

  function projectChangesOutputSchema() {
    var lines = function (description) {
      return { type: "array", items: { type: "string" }, description: description };
    };
    var count = { type: "number" };
    return openObjectSchema({
      scope: { type: "string", enum: ["conversation", "token"], description: "Whose journal: this conversation, or the calls of this bearer token when the host names no conversation." },
      project: { type: "string" },
      since: { type: "string" },
      calls: { type: "number", description: "Calls recorded (writes and runs) in this answer." },
      from: { type: "string", description: "Time of the first call listed (UTC)." },
      to: { type: "string", description: "Time of the last call listed (UTC)." },
      objects: lines("One line per object: its QName, its final state (created, changed, renamed from, moved from, reordered, deleted, created then deleted), the tools that touched it and how many times, and when. +N inside counts the objects under it that changed with it."),
      files: lines("One line per file written: project notes, js files, stubs."),
      runs: lines("One line per requestable run with requestable-execute: runs, errors, the last status."),
      projects: lines("One line per project touched, with its counts."),
      omitted: openObjectSchema({ objects: count, files: count, runs: count, projects: count }),
      more: { type: "string" },
      notListed: { type: "string" },
      note: { type: "string" },
      kept: { type: "string" },
      temporary: lines("Objects this conversation created that are still there and named as a probe or a test (zz_, tmp_, probe...): delete them before the report."),
      temporaryNote: { type: "string" },
      existingChanged: lines("Sequences and transactions that existed before this conversation and that it changed: the final report names each one."),
      existingChangedNote: { type: "string" },
      modelDrift: lines("Pages copied from a model in this conversation that differ from it now (zones deleted, moved, emptied or restyled): the final report says so."),
      modelDriftNote: { type: "string" },
      howToUse: { type: "string" }
    });
  }

  function viewerSignInInputSchema() {
    return {
      type: "object",
      properties: {
        project: { type: "string", description: "The project whose application is open in the Studio browser. Empty: the project of the last mobile-builder-open of this conversation." },
        user: { type: "string", description: "The account to sign in as: its login, usually an e-mail. No password." },
        page: { type: "string", description: "Route segment to open once signed in, such as dashboard." },
        url: { type: "string", description: "The viewerHomeUrl of mobile-builder-open, when the browser does not show the application yet. Empty: the address the last mobile-builder-open of this conversation gave." },
        cdpEndpoint: { type: "string", description: "Only when the agent host sends no viewer debug port: the loopback CDP endpoint of the Studio browser (browserDebugUrl of mobile-builder-open)." }
      },
      required: ["user"],
      additionalProperties: false
    };
  }

  function viewerSignInOutputSchema() {
    return openObjectSchema({
      status: { type: "string", description: "signed_in, signed_in_page_asks_sign_in, refused, no_viewer or failed." },
      project: { type: "string" },
      user: { type: "string" },
      signedIn: { type: "boolean", description: "The engine session of the browser is signed in." },
      sessionUser: { type: "string", description: "The user the engine sees for the browser (user.Get)." },
      url: { type: "string", description: "The page the browser shows now." },
      signInPageShown: { type: "boolean", description: "The page still shows a password field." },
      message: { type: "string" }
    });
  }

  function errorEntrySchema() {
    return openObjectSchema({
      code: { type: "string" },
      message: { type: "string" },
      phase: { type: "string" },
      qname: { type: "string" }
    });
  }

  function warningEntrySchema() {
    return {
      oneOf: [
        { type: "string" },
        openObjectSchema({
          code: { type: "string" },
          message: { type: "string" }
        })
      ]
    };
  }

  function revealOutputSchema() {
    return openObjectSchema({
      requested: { type: "boolean" },
      status: { type: "string" },
      action: { type: "string" },
      target: { type: "string" },
      qname: { type: "string" },
      targetQName: { type: "string" },
      project: { type: "string" },
      formId: { type: "string" },
      selected: { type: "boolean" },
      expanded: { type: "boolean" },
      revealed: { type: "boolean" },
      editorOpened: { type: "boolean" },
      viewerUrl: { type: "string" },
      browserDebugUrl: { type: "string" },
      message: { type: "string" },
      error: { type: "string" }
    });
  }

  function saveResultSchema() {
    return closedObjectSchema({
      project: { type: "string" },
      saved: { type: "boolean" },
      message: { type: "string" },
      versionChecked: { type: "boolean" },
      versionDirty: { type: "boolean" },
      versionBumped: { type: "boolean" },
      previousVersion: { type: "string" },
      version: { type: "string" },
      headVersion: { type: "string" },
      versionReason: { type: "string" },
      versionMessage: { type: "string" }
    });
  }

  function mobileBuilderMutationSchema() {
    return closedObjectSchema({
      project: { type: "string" },
      requested: { type: "boolean" },
      triggered: { type: "boolean" },
      message: { type: "string" }
    });
  }

  function studioRefreshSchema() {
    return openObjectSchema({
      refreshed: { type: "boolean" },
      qname: { type: "string" },
      message: { type: "string" }
    });
  }

  function batchStopSchema() {
    return closedObjectSchema({
      opIndex: { type: "number" },
      opId: { type: "string" },
      type: { type: "string" },
      phase: { type: "string" },
      code: { type: "string" },
      message: { type: "string" },
      qname: { type: "string" }
    });
  }

  function batchResumeSchema() {
    return closedObjectSchema({
      executionId: { type: "string" },
      fromOpIndex: { type: "number" },
      totalOperations: { type: "number" },
      remaining: { type: "number" },
      canResume: { type: "boolean" },
      failedOpIds: stringArraySchema()
    });
  }

  function batchSummarySchema() {
    return closedObjectSchema({
      planned: { type: "number" },
      applied: { type: "number" },
      successfulCalls: { type: "number" },
      partialCalls: { type: "number" },
      failedCalls: { type: "number" },
      skippedCalls: { type: "number" },
      notRunCalls: { type: "number" }
    });
  }

  function treeApplySummarySchema() {
    return closedObjectSchema({
      planned: { type: "number" },
      applied: { type: "number" },
      created: { type: "number" },
      deleted: { type: "number" },
      moved: { type: "number" },
      updatedProperties: { type: "number" },
      replaced: { type: "number" },
      failedOps: { type: "number" },
      partialOps: { type: "number" },
      successfulOps: { type: "number" },
      skippedOps: { type: "number" },
      notRunOps: { type: "number" }
    });
  }

  function mutationReportSchema() {
    return openObjectSchema({
      index: { type: "number" },
      callId: { type: "string" },
      opId: { type: "string" },
      tool: { type: "string" },
      sequence: { type: "string" },
      type: { type: "string" },
      status: { type: "string" },
      phase: { type: "string" },
      qname: { type: "string" },
      optimizedMutation: { type: "boolean" },
      warnings: {
        type: "array",
        items: warningEntrySchema()
      },
      errors: {
        type: "array",
        items: errorEntrySchema()
      },
      applied: {
        type: "array",
        items: openObjectSchema({})
      },
      payload: {}
    });
  }

  function batchMutationFinalizeSchema() {
    return closedObjectSchema({
      optimized: { type: "boolean" },
      optimizedCalls: { type: "number" },
      touchedQNames: stringArraySchema(),
      touchedCount: { type: "number" },
      touchedRoots: stringArraySchema(),
      refreshQName: { type: "string" },
      studioRefresh: nullableSchema(studioRefreshSchema()),
      reveal: nullableSchema(revealOutputSchema()),
      mobileBuilder: {
        type: "array",
        items: mobileBuilderMutationSchema()
      },
      saveResults: {
        type: "array",
        items: saveResultSchema()
      },
      errors: {
        type: "array",
        items: errorEntrySchema()
      }
    });
  }

  function batchCallOutputSchema() {
    return closedObjectSchema({
      status: { type: "string" },
      message: { type: "string" },
      responseDetail: { type: "string" },
      onError: { type: "string" },
      saved: { type: "boolean" },
      durationMs: { type: "number" },
      timestamp: { type: "number" },
      summary: batchSummarySchema(),
      stop: nullableSchema(batchStopSchema()),
      resume: batchResumeSchema(),
      failedOpIds: stringArraySchema(),
      references: openObjectSchema({}),
      calls: {
        type: "array",
        items: mutationReportSchema()
      },
      errors: {
        type: "array",
        items: errorEntrySchema()
      },
      saveResults: {
        type: "array",
        items: saveResultSchema()
      },
      mobileBuilder: {
        type: "array",
        items: mobileBuilderMutationSchema()
      },
      mutationFinalize: batchMutationFinalizeSchema()
    });
  }

  function treeApplyOutputSchema() {
    return closedObjectSchema({
      status: { type: "string" },
      message: { type: "string" },
      targetQName: { type: "string" },
      onError: { type: "string" },
      strict: { type: "boolean" },
      dryRun: { type: "boolean" },
      autoSave: { type: "boolean" },
      triggerMobileBuilder: { type: "boolean" },
      saved: { type: "boolean" },
      durationMs: { type: "number" },
      timestamp: { type: "number" },
      summary: treeApplySummarySchema(),
      warnings: {
        type: "array",
        items: warningEntrySchema()
      },
      stop: nullableSchema(batchStopSchema()),
      resume: batchResumeSchema(),
      failedOpIds: stringArraySchema(),
      operations: {
        type: "array",
        items: mutationReportSchema()
      },
      errors: {
        type: "array",
        items: errorEntrySchema()
      },
      saveResults: {
        type: "array",
        items: saveResultSchema()
      },
      mobileBuilder: {
        type: "array",
        items: mobileBuilderMutationSchema()
      },
      touchedQNames: stringArraySchema(),
      reveal: revealOutputSchema()
    });
  }

  function treeNodeOutputSchema() {
    return openObjectSchema({
      qname: { type: "string" },
      name: { type: "string" },
      className: { type: "string" },
      depth: { type: "number" },
      hasChildren: { type: "boolean" },
      directChildrenCount: { type: "number" },
      subtreeCount: { type: "number" },
      priority: { type: "string" },
      partial: { type: "boolean" },
      properties: openObjectSchema({}),
      cutProperties: openObjectSchema({}),
      children: {
        type: "array",
        items: openObjectSchema({})
      }
    });
  }

  function databaseobjectTreeGetOutputSchema() {
    return closedObjectSchema({
      rootQName: { type: "string" },
      view: { type: "string" },
      startOffset: { type: "number" },
      returnedNodes: { type: "number" },
      scannedNodes: { type: "number" },
      maxDepth: { type: "number" },
      maxNodes: { type: "number" },
      rootCount: { type: "number" },
      truncated: { type: "boolean" },
      hasMore: { type: "boolean" },
      totalNodes: { type: "number" },
      nextCursor: { type: "string" },
      tree: treeNodeOutputSchema(),
      forest: {
        type: "array",
        items: treeNodeOutputSchema()
      }
    });
  }

  function databaseobjectSearchOutputSchema() {
    return closedObjectSchema({
      scanned: { type: "number" },
      returned: { type: "number" },
      hasMore: { type: "boolean" },
      nextCursor: { type: "string" },
      matches: {
        type: "array",
        items: openObjectSchema({
          qname: { type: "string" },
          name: { type: "string" },
          className: { type: "string" },
          priority: { type: "string" },
          context: { type: "string" },
          type: { type: "string" },
          comment: { type: "string" }
        })
      }
    });
  }

  function logLineSchema() {
    return openObjectSchema({
      index: { type: "number" },
      time: { type: "string" },
      level: { type: "string" },
      category: { type: "string" },
      thread: { type: "string" },
      message: { type: "string" },
      extra: { type: "string" },
      extras: openObjectSchema({})
    });
  }

  function nullableNumberSchema() {
    return {
      oneOf: [
        { type: "number" },
        { type: "null" }
      ]
    };
  }

  function logViewQueryOutputSchema() {
    return closedObjectSchema({
      startIndex: { type: "number" },
      limit: { type: "number" },
      returned: { type: "number" },
      scanned: { type: "number" },
      hasMore: { type: "boolean" },
      nextCursor: { type: "string" },
      filterExpression: { type: "string" },
      text: { type: "string" },
      startDate: nullableNumberSchema(),
      endDate: nullableNumberSchema(),
      timeoutMs: { type: "number" },
      order: { type: "string" },
      cutMessages: { type: "number" },
      note: { type: "string" }
    });
  }

  function subagentUsageSchema(tools) {
    return closedObjectSchema({
      tool: { type: "string", enum: tools },
      callId: { type: "string" },
      runId: { type: "string", description: "Run id, also the folder subagents/<runId> of the Studio user workspace." },
      profile: { type: "string" },
      model: { type: "string" },
      requests: { type: "number", description: "Model calls of the run." },
      inputTokens: { type: "number" },
      cachedTokens: { type: "number" },
      outputTokens: { type: "number" },
      reasoningTokens: { type: "number" },
      totalTokens: { type: "number" },
      cost: { type: ["number", "null"], description: "Cost of all the calls, null when one of them is not priced." },
      costSource: { type: "string", enum: ["", "gateway", "journal"], description: "gateway: charged by the gateway; journal: the sub-agent's estimate from its configured prices." },
      currency: { type: "string" },
      durationMs: { type: "number" }
    });
  }

  // The conversation's model gave way to the default one (the gateway refused it or failed before it answered).
  function modelFallbackSchema() {
    var schema = closedObjectSchema({
      from: { type: "string", description: "The conversation's model, tried first." },
      to: { type: "string", description: "The model that answered instead." },
      reason: { type: "string" }
    });
    schema.description = "Set when the conversation's model was refused or failed and the call went on with the default model.";
    return schema;
  }

  function subagentActivitySchema() {
    return {
      type: "array",
      description: "The latest steps of the sub-agent, and what it says it checks (kind thought).",
      // The activity lines carry their journal id (A... steps, N... network, T... thoughts): undeclared, a strict client
      // refused every running answer as a failed call.
      items: closedObjectSchema({ id: { type: "string" }, kind: { type: "string", enum: ["thought"] }, at: { type: "number" }, turn: { type: "number" }, text: { type: "string" } })
    };
  }

  function subagentRunOutputSchema() {
    return closedObjectSchema({
      execution: nullableObjectSchema({}),
      status: { type: "string", enum: ["finished", "running"], description: "running: call subagent-run again with runId alone to wait for the report." },
      runId: { type: "string" },
      profile: { type: "string" },
      model: { type: "string" },
      task: { type: "string" },
      elapsedMs: { type: "number" },
      activity: subagentActivitySchema(),
      message: { type: "string" },
      report: { type: "object", additionalProperties: true, description: "The profile's report. verifier: verdict, summary, checks, visualDefects, autoDefects (found by the script: overflow, generic-title, console-error, failed-request), designSuggestions (aesthetic advice, never part of the verdict), screenshots, finalUrl." },
      reportFile: { type: "string", description: "Full report with the step trace, relative to the Studio user workspace." },
      stopReason: { type: "string", description: "finished, or the budget (step, time, cost) that ended the run." },
      modelCalls: { type: "number" },
      actions: { type: "number" },
      durationMs: { type: "number" },
      modelFallback: modelFallbackSchema(),
      usage: subagentUsageSchema(["subagent-run"])
    });
  }

  // The finishing pass of browser-verify (design:true): per page, the six points of the checklist and what was measured.
  function designReviewSchema(shot) {
    return closedObjectSchema({
      round: { type: "number", description: "The finishing round of this project: 1, then 2 (the re-check of the failed pages)." },
      roundsLeft: { type: "number", description: "Automatic rounds left for this project." },
      toFix: {
        type: "array",
        description: "The failed points, major first (14 at most, texts cut at 200 characters): fix them, then review those pages once more.",
        items: closedObjectSchema({ page: { type: "string" }, id: { type: "string" }, severity: { type: "string" }, finding: { type: "string" }, fix: { type: "string" } })
      },
      moreInReport: { type: "number", description: "Failed points left out of toFix: they are in reportFile." },
      pages: {
        type: "array",
        items: closedObjectSchema({
          name: { type: "string" },
          summary: { type: "string" },
          passed: stringArraySchema(),
          failed: { type: "number" },
          screenshots: closedObjectSchema({ desktop: shot, phone: shot })
        })
      },
      skipped: stringArraySchema(),
      errors: stringArraySchema(),
      consoleErrors: stringArraySchema()
    });
  }

  function browserVerifyOutputSchema() {
    var shot = { type: "string", description: "Screenshot file, relative to the Studio user workspace (readable by image-describe)." };
    return closedObjectSchema({
      status: { type: "string", enum: ["finished", "running", "skipped"], description: "running: call browser-verify again with verificationId alone to get the report. skipped: a design review that was not run (turned off, or its rounds used up): reason says why." },
      reason: { type: "string", description: "With status skipped: why the design review did not run." },
      verificationId: { type: "string" },
      signedInAs: { type: "string", description: "The account the browser was signed in as before the walk (signInAs)." },
      elapsedMs: { type: "number", description: "With status running: time since the verification started." },
      message: { type: "string", description: "With status running: what to do next." },
      activity: subagentActivitySchema(),
      verdict: { type: "string", enum: ["passed", "failed", "partial"], description: "passed only when every check passed and no blocking defect was seen; partial when something could not be checked." },
      partial: { type: "boolean", description: "true when the time budget or a gateway failure cut the walk: the report holds what was seen until then, the checks not seen are not_checked." },
      partialReason: { type: "string", description: "With partial: why the walk stopped." },
      summary: { type: "string" },
      checks: {
        type: "array",
        items: closedObjectSchema({
          id: { type: "string" },
          path: { type: "string" },
          check: { type: "string" },
          status: { type: "string", enum: ["passed", "failed", "not_checked"] },
          evidence: { type: "string", description: "What the sub-agent saw: exact text, value, or screenshot finding." },
          // The proof fields every check of the verifier carries since 0.3.0-beta.1: undeclared in this closed schema, a
          // strict client (Vibe) refused every finished answer as a failed call (PipelineCrm3 run, 13/11).
          evidenceRefs: stringArraySchema(),
          actionRefs: stringArraySchema(),
          observedText: { type: "string", description: "Exact excerpt of the cited observation." },
          expectedErrorCode: { type: "string", description: "The Flow refusal code a check expected, else empty." },
          screenshot: shot
        })
      },
      visualDefects: {
        type: "array",
        items: closedObjectSchema({
          severity: { type: "string", enum: ["blocking", "major", "minor"] },
          description: { type: "string" },
          location: { type: "string" },
          screenshot: shot
        })
      },
      autoDefects: {
        type: "array",
        description: "Defects the script found on each page seen, without the model: overflow (a text wider than its box), generic-title (\"Section 2\"), console-error, failed-request. Fix them as visual defects.",
        items: closedObjectSchema({
          kind: { type: "string", enum: ["overflow", "generic-title", "console-error", "failed-request"] },
          description: { type: "string" },
          location: { type: "string" }
        })
      },
      designSuggestions: {
        type: "array",
        description: "Aesthetic review of the pages seen (hierarchy, alignment, density, contrast, consistency, color): advice only, never part of the verdict.",
        items: closedObjectSchema({
          aspect: { type: "string", enum: ["hierarchy", "alignment", "density", "contrast", "consistency", "color", "typography", "other"] },
          suggestion: { type: "string" },
          location: { type: "string" },
          screenshot: shot
        })
      },
      screenshots: {
        type: "array",
        items: closedObjectSchema({ name: { type: "string" }, path: shot, url: { type: "string" } })
      },
      design: designReviewSchema(shot),
      reportFile: { type: "string", description: "Full report with the step trace, relative to the Studio user workspace." },
      finalUrl: { type: "string" },
      stopReason: { type: "string", description: "finished, or the budget that ended the run." },
      modelCalls: { type: "number" },
      browserActions: { type: "number" },
      durationMs: { type: "number" },
      modelFallback: modelFallbackSchema(),
      usage: subagentUsageSchema(["browser-verify"])
    });
  }

  function imageDescribeOutputSchema() {
    return closedObjectSchema({
      description: { type: "string", description: "The vision model's answer." },
      model: { type: "string" },
      reasoning: { type: "string", description: "Reasoning level actually used: none, high, or model default." },
      usage: closedObjectSchema({
        tool: { type: "string", enum: ["image-describe"] },
        callId: { type: "string", description: "Gateway call id." },
        model: { type: "string" },
        inputTokens: { type: "number" },
        cachedTokens: { type: "number" },
        outputTokens: { type: "number" },
        reasoningTokens: { type: "number" },
        totalTokens: { type: "number" },
        cost: { type: ["number", "null"], description: "Gateway cost of the call, null when the gateway does not give it." },
        currency: { type: "string" },
        durationMs: { type: "number" }
      }),
      image: closedObjectSchema({
        source: { type: "string", enum: ["file", "base64"] },
        path: { type: "string" },
        mimeType: { type: "string" },
        bytes: { type: "number" }
      }),
      truncated: { type: "boolean" },
      warning: { type: "string" },
      modelFallback: modelFallbackSchema()
    });
  }

  function logViewOutputSchema() {
    return closedObjectSchema({
      lines: {
        type: "array",
        items: logLineSchema()
      },
      query: logViewQueryOutputSchema(),
      nextCursor: { type: "string" }
    });
  }

  function requestableLogQuerySchema() {
    return closedObjectSchema({
      category: { type: "string" },
      contextId: { type: "string" },
      project: { type: "string" },
      requestable: { type: "string" },
      connector: { type: "string" },
      transaction: { type: "string" },
      startMillis: { type: "number" },
      endMillis: { type: "number" },
      limit: { type: "number" },
      scanned: { type: "number" },
      cutMessages: { type: "number", description: "Messages cut in the middle (over 2 000 characters)." },
      droppedLines: { type: "number", description: "Oldest lines left out to stay near 16 000 characters; log-view reads them." }
    });
  }

  function requestableLogsSchema() {
    return closedObjectSchema({
      lines: {
        type: "array",
        items: logLineSchema()
      },
      lineCount: { type: "number" },
      hasMore: { type: "boolean" },
      query: requestableLogQuerySchema()
    });
  }

  function requestableExecuteOutputSchema() {
    return closedObjectSchema({
      result: openObjectSchema({}),
      logs: requestableLogsSchema()
    });
  }

  function mobileBuilderLogLineSchema() {
    return closedObjectSchema({
      time: { type: "string" },
      level: { type: "string" },
      category: { type: "string" },
      message: { type: "string" },
      extra: { type: "string" }
    });
  }

  function mobileBuilderCompileErrorSchema() {
    return closedObjectSchema({
      time: { type: "string" },
      level: { type: "string" },
      category: { type: "string" },
      message: { type: "string" },
      extra: { type: "string" },
      // where the error is and the generated source line it names, to find the bean that wrote it
      file: { type: "string" },
      line: { type: "number" },
      column: { type: "number" },
      generatedFile: { type: "string" },
      generatedLine: { type: "string" }
    });
  }

  // High-level generators (js/tools_generators.js): the specs stay open objects, their keys are
  // described here so a caller can write a valid spec without reading the guides first.
  function generatorInputSchema(seq) {
    var open = function (description) { return { type: "object", additionalProperties: true, description: description }; };
    var openArray = function (description) { return { type: "array", items: { type: "object", additionalProperties: true }, description: description }; };
    var project = { type: "string", description: "Application project (exact technical name)." };
    if (seq === "tools_sql_transaction_create") {
      return {
        type: "object",
        properties: {
          project: project,
          connector: { type: "string", description: "SqlConnector name; optional when the project has only one." },
          name: { type: "string", description: "Transaction name: q_<what> for a read, w_<what> for a write." },
          sql: { type: "string", description: "SQL text with {variables}. Refused when it breaks a rule of convertigo://guides/sql: unaliased or non camelCase selected columns (write col AS \"camelCase\"), '{x}%' inside a literal, {x} IS NULL, IN ({x}), a bare number added to a date." },
          select: open("Structured read instead of sql: {from:\"orders o JOIN customer c ON c.id = o.customer_id\", columns:{id:\"o.id\", orderNumber:\"o.order_number\"} (or an array of columns, aliased in camelCase), where:[{variable:\"ownerId\", column:\"o.owner_id\"}, {variable:\"search\", columns:[\"o.order_number\",\"o.label\"], op:\"contains\"}, {variable:\"ids\", column:\"p.id\", op:\"in\"}, {variable:\"actif\", column:\"p.actif\", op:\"bool\"}, {sql:\"p.actif = TRUE\"}], orderBy, groupBy, limit}. Each filter is optional ({x} = '' OR ...) unless required:true; ops =, <>, <, <=, >, >=, contains, startsWith, in (comma-separated list: POSITION, FIND_IN_SET on MariaDB/MySQL, CHARINDEX on SQL Server, INSTR on Oracle), bool ('true'/'false')."),
          insert: open("Structured insert: {table, values:{column: \"variable\" | {sql:\"CURRENT_TIMESTAMP\"}}}."),
          update: open("Structured update: {table, set:{column: \"variable\" | {sql}}, where:{column: \"variable\"}}."),
          deleteFrom: open("Structured delete: {table, where:{column: \"variable\"}}."),
          variables: open("Defaults and descriptions of the declared variables: {name: {value, description}} or {name: defaultValue}. Variables are declared from the {placeholders}; an unknown name is refused."),
          autoCommit: { type: "string", enum: ["0", "1", "2"], description: "0 manual, 1 after each query, 2 once at the end (default for a write with several statements separated by ;)." },
          maxResult: { type: "string", description: "Optional max number of rows." },
          comment: { type: "string" },
          transactions: openArray("Several transactions in one call: an array of {name, connector?, sql | select | insert | update | delete, variables?, autoCommit?, ifExists?}. Replaces the single-transaction arguments; an element's ifExists overrides the top-level one."),
          ifExists: { type: "string", enum: ["fail", "replace", "keep"], default: "fail", description: "replace rewrites the SQL and variables of an existing transaction in place (its callers keep working); keep leaves it untouched." }
        },
        required: ["project"],
        additionalProperties: false
      };
    }
    if (seq === "tools_business_sequence_create") {
      return {
        type: "object",
        properties: {
          project: project,
          name: { type: "string", description: "Business sequence name, e.g. order_list. It must not exist yet." },
          connector: { type: "string", description: "Default SqlConnector of the reads and writes that give SQL or a transaction name alone; optional when the project has one." },
          script: { type: "string", default: "js/app.js", description: "Business rules file, included by the init step. Must exist (project-js-set)." },
          logic: { type: "string", description: "Function of script called by the logic step, e.g. App.orderList. It receives ctx = {me (user row), input: {<inputs> as strings}, reads: {<read name>: [rows] of a SQL read, or the JSON a transaction or sequence returns}, today} and returns {success, data, errors:[{code,message,field}], meta}, plus optional writes: {<write name>: row | [rows]} whose fields are the variables of the write transaction or sequence. Never called when the role or perimeter check already failed." },
          inputs: { type: "array", items: { anyOf: [{ type: "string" }, { type: "object", additionalProperties: true }] }, description: "Sequence variables: names or {name, value (default), description}. They reach logic as ctx.input.<name> strings and the reads as JS variables of the same name." },
          auth: { anyOf: [{ type: "boolean" }, open("")], description: "Default {required:true}: authenticatedContextRequired, user reloaded with userTransaction (default q_user_by_email; any connector as \"<connector>.<transaction>\") or userSequence (\"<sequence>\" or \"<library>.<sequence>\", answering the user fields), variable email = session user, refused with UNAUTHENTICATED when missing, or when activeField (a boolean column of the user row, no default: give it only if the user table has one) is false, FORBIDDEN when roleField (default role) is not in roles. false for an anonymous business sequence." },
          roles: { type: "array", items: { type: "string" }, description: "Roles allowed (auth.roles); empty means any active user." },
          reads: openArray("Reads, in order: [{name, then what to call: transaction:\"q_orders\" (the default SqlConnector, else the only transaction of that name) | \"<connector>.<transaction>\" (any connector: HTTP/REST, SQL or other; \"<library>.<connector>.<transaction>\" in a referenced library) | sequence:\"<sequence>\" | \"<library>.<sequence>\" (the app must reference the library: marketplace-import({project, targetProject})) | sql/select (creates q_<name>); vars:{variable:\"JS expression\"} (e.g. {ownerId:\"me.role === 'ADMIN' ? ownerId : me.id\"}; others take the input of the same name; vars apply to this call only: an input they change gets its value back after it), path:\"items\" (not SQL: keep this part of the JSON), perimeter:{field:\"ownerId\", userField:\"id\", bypassRoles:[\"ADMIN\"], mode:\"filter\" (drop rows) | \"deny\" (FORBIDDEN, no row returned)}, required:true (NOT_FOUND when no row or empty JSON), allowFailure:true (a sequence read only: an answer with success false is not READ_FAILED, it reaches logic as ctx.reads.<name> = {success, data, errors, meta} so logic can check a business refusal; an engine error still answers READ_FAILED)}]. ctx.reads.<name> holds the SQL rows, or the JSON the transaction or sequence returns (without attr, error and HttpInfo; the array or object of a JSON HTTP transaction unwrapped). An HTTP transaction must have httpInfo:true. A failing read (document.error, HTTP status >= 400, success false from a sequence without allowFailure) answers READ_FAILED."),
          writes: openArray("Writes, after logic and only when it succeeds: [{name, transaction:\"w_order_insert\" | \"<connector>.<transaction>\" | sequence:\"<sequence>\" | \"<library>.<sequence>\" | sql/insert/update/delete (creates w_<name>)}]. Each row of resp.writes.<name> runs the call once with its fields as variables; a failure (document.error, HTTP status >= 400, success false from a sequence) answers WRITE_FAILED and the later rows and writes are skipped. Several statements that must be atomic belong in one transaction (sql with ;). Each write needs a name of its own, used by no read either (a read config and a write configSet, not two config): the same name twice is refused and nothing is created."),
          errors: open("Override codes or messages: {unauthenticated, forbidden, notFound, readFailed, writeFailed, logic: {code, message} | \"message\"}."),
          session: open("Login or logout business sequence. {login:\"resp.data.email\"}: a JS expression of the user id (it sees resp, me, input, reads); when logic and the writes succeed the business sequence calls context.setAuthenticatedUser with it, so the following calls are authenticated; needs auth:false. {logout:true}: when logic succeeds the business sequence removes the authenticated user and ends the HTTP session (call it with __disableAutologin=true)."),
          accessibility: { type: "string", enum: ["Hidden", "Private", "Public"], default: "Hidden" },
          comment: { type: "string" }
        },
        required: ["project", "name", "logic"],
        additionalProperties: false
      };
    }
    return {
      type: "object",
      properties: {
        project: project,
        name: { type: "string", description: "PascalCase page name; it must not exist yet." },
        title: { type: "string", description: "Toolbar title (and section title unless heading is given)." },
        kind: { type: "string", enum: ["list", "detail", "form", "dashboard", "logout"] },
        sequence: { type: "string", description: "Business sequence called at page enter (required except for a form without data). Every variable of the business sequence is passed explicitly: filter, param, vars entry, else ''." },
        facade: { type: "string", description: "Former name of sequence." },
        params: { type: "array", items: { type: "string" }, description: "navParams data keys copied into locals of the same name at page enter (e.g. [\"id\"] for a detail page)." },
        locals: open("Extra locals set at page enter: {local: \"TypeScript expression\"}, e.g. {today: \"new Date().toISOString().substring(0, 10)\"}; templates read them as local?.<name>."),
        vars: open("Extra business sequence variables: {variable: \"TypeScript expression\"}, e.g. {status: \"'LATE'\"}."),
        filters: openArray("List filters bound to locals filter<Name> and passed to the business sequence variable of the same name: [{name:\"search\", label, type:\"search\"|\"text\"|\"date\"|\"select\", options:[{value, label}] (fixed ones, such as {value:\"\", label:\"All\"}), optionsFrom:{items:\"owners\" (path in the page business sequence data), item, value:\"id\", label:\"name\"}, value}]. A Filter button reloads the list (cacheTtl 0)."),
        filterLabel: { type: "string", description: "Text of the filter button, in the app's language (English default \"Filter\")." },
        list: open("List page: {items:\"items\" (path in the data of the answer of sequence, out.data: \"items\", not \"data.items\"; the answer gives each binding in bindings), item:\"row\", title:\"orderNumber\", subtitle, note, badge:{field, labels:{CODE:\"Label\"}, colors:{CODE:\"success\"} (without colors, each code takes the color its label says: success for done or valid, danger for late or refused, warning for waiting, medium for inactive; the result gives badgeColors)}, columns:[{label, field, labels?, prefix?, suffix?}] (a table on a wide screen: a header row and aligned cells, label and value lines on a phone; titleLabel, the header of the title column, is required unless a column repeats the title field; a column of the title or subtitle field is left out, a column of the note field replaces the note, a column of the badge field or of its label field shows the badge; a note or badge without column goes in the title cell unless noteLabel or badgeLabel gives it a column; a native table shows at most 7 columns besides the title column), empty (text when there is no row, English default \"No record.\"), emptyIcon (ionicons name shown above it), onItem:{page, kind:\"push\", data:{id:\"id\"}}, select:{field:\"id\", actions:[{label, page, kind, data:{ids:\"selection\"}} | {label, sequence, vars:{ids:\"selection\"}, page}]} (a checkbox per row; \"selection\" is the comma-separated list of the checked keys; the buttons stay disabled until a row is checked), grid:true | {pageSize:20, csv:true, xlsx:true, locale:\"fr\"} | false (the AG Grid of the marketplace library lib_ExtendedComponents_ui_ngx, a standard Convertigo component: sorting, filtering and paging on every column, CSV or XLSX export button, row click and select kept; imported and referenced in the app when missing. A table of 5 cells or more once the repeated columns are left out (title, columns, note, badge) gets it unless grid:false; in a grid the subtitle, the note and the badge are columns headed by subtitleLabel, noteLabel and badgeLabel)}. A field is a path in the row or {field, labels, prefix, suffix, format}: format number (up to 2 decimals), integer, amount (2 decimals), percent or currency:EUR shows a number with the grouping and decimals of the app's language (locale; an amount in a currency without useless decimals; a field named as money, such as amount, price, cost, revenue or montant, gets the app's currency (currency) when no format is given, and number when the app has none or a prefix or suffix gives the unit; a total or a value gets number; a value that is not a number is shown as it is)."),
        detail: open("Detail page: {record:\"order\" (path in out.data, optional), fields:[{label, field, labels?}]} rendered as a label/value list."),
        form: open("Form page: {submit:\"order_submit\", fields:[{name (the submit variable), label, type: text|email|password|number|tel|url|date|time|textarea|select|toggle, required, helper, value (TypeScript initial value, computed at page enter: new Date()..., c8oPage.navParams... are fine), from (path in the page business sequence data, e.g. \"livre.titre\": an edit form shows the record the page loaded; value cannot, it is computed before the data arrives), disabled (true, or a TypeScript condition computed at page enter like value, e.g. \"!!c8oPage.navParams?.data?.ids\": the field is read-only and still submitted; never write c8oPage in a control property yourself, the template has no c8oPage), options:[{value,label}] | optionsFrom:{items:\"items\" (path in the data of the answer of the page sequence, which must return that list: the result says where, and the page shows empty, English default \"No option to choose from.\", when it is missing), item, value:\"id\", label:\"orderNumber\", empty}, multiple (sent comma-separated), maxLength, rows}], vars:{variable:\"TypeScript\"} (variables not in the form), success:{message (English default \"Saved.\"), page, kind:\"root\"|\"push\"|\"pop\", data}, cancel:{page, kind} | false, submitLabel (default \"Save\"), cancelLabel (default \"Cancel\")}. Give every text in the app's language: the defaults are English and the result warns when one was used. Submit: UIForm onSubmit > CallSequenceAction with Form SmartSources > toast and navigation, or the first error message."),
        dashboard: open("Dashboard page: {kpis:[{label, field:\"counters.activeOrders\", icon:\"cart-outline\" (ionicons name; default after the accent, \"none\" for none), color:\"primary\"|\"secondary\"|\"tertiary\"|\"success\"|\"warning\"|\"danger\"|\"medium\" (accent of the card; default from the words of the label: danger for late, success for done, else primary), format (default number: 1458500 shows 1,458,500 with locale en, and the app's currency for a field named as money; amount, integer, percent, currency:USD shows $1,458,500), hint (a line of context under the figure: a text, or {field, format?, prefix?, suffix?} read in the data, e.g. {field:\"counters.openCount\", suffix:\" open\"})}], sections:[{heading, items:\"late\", item, title, subtitle, note, badge, columns, empty} | {heading, record:\"lastRun\", fields:[{label, field}]} | {heading, chart:\"bars\", items:\"byStatus\", item, label (or badge:{field, labels} shown as its pill), value:\"total\" (the number each bar measures, as long as its share of the largest), note:{field:\"count\", suffix:\" records\"}, color} ]. Each section is a card; cards sit two by two on a wide screen, a table section (columns, grid) or one given wide:true takes the whole width}."),
        logout: open("Logout page (kind logout, a way out from every page of an app that signs users in): {page:\"Login\" (the login page opened as root once the session is ended; authRedirect when left out), message (text shown while signing out, in the app's language, English default \"Signing out...\")}. sequence is the business sequence that ends the session (business-sequence-create with session:{logout:true}); the page calls it at page enter with noAutoLogin (else the SDK replays the last login at once), shows a refused logout in a toast, and opens the login page in any case. The page is in the menu with the icon log-out, and stays its last entry: a menu page created later goes before it."),
        actions: openArray("The page's buttons, in its header on the right of the title (actionsAt header, the default) or under the content (actionsAt bottom, the default of a form or logout page, and of sign-in buttons); the first is the main one (filled), the others outlined unless fill is given: [{label, page, kind:\"push\"|\"root\"|\"pop\", data:{key:\"TypeScript\"} (navParams of the next page), sequence (called first, e.g. auth_loginDemo), vars:{variable:\"TypeScript\"} (variables of that sequence), fill, color}]. With a sequence the navigation happens only when it answers success, else its first error is shown. A page with only a heading and buttons (login, home) is kind detail without sequence nor detail."),
        authRedirect: { type: "string", description: "Entry page opened with RootPageAction when the business sequence answers a lost-session code or Authentication required." },
        authCodes: { type: "array", items: { type: "string" }, description: "Codes treated as a lost session; default UNAUTHENTICATED, the business-sequence-create default; give the same code as business-sequence-create's errors.unauthenticated when it was changed." },
        heading: { type: "string", description: "Heading2 under the toolbar; default title, \"\" for none." },
        subtitle: { description: "Line under the page title: a text, {field, format?, prefix?, suffix?} (a value of the page data, e.g. {field:\"summary.total\", prefix:\"Total \"}) or {count:true, prefix?, suffix?} (the number of rows of the page's list: {count:true, suffix:\" records\"} shows 20 records). Shown once the data has arrived.",
          oneOf: [{ type: "string" }, { type: "object", additionalProperties: true }] },
        actionsAt: { type: "string", enum: ["header", "bottom"], description: "Where actions go: header (on the right of the title; default for list, detail and dashboard pages) or bottom (under the content; default for form and logout pages and for sign-in buttons)." },
        locale: { type: "string", description: "Language of the app's numbers, such as en, fr or en-US: give it with the first page (en-US shows $791,500, fr-FR 791 500 $US). Kept in AppLayout for the next pages; without it the numbers are English and the answer says so." },
        currency: { type: "string", description: "Currency of the app's amounts, an ISO 4217 code such as USD or EUR: a field named as money (amount, price, cost, revenue, budget...) without format shows in it ($37,500). Kept in AppLayout for the next pages; not given, it is the one currency the formats of the spec use (currency:USD on the KPIs), and without any the amounts are plain numbers and the answer says so." },
        home: { type: "string", description: "Home page name. The header gets a home button that opens it, and its back button opens it when there is no page to go back to. The header always has the menu button (shown when the app has a menu) and the back button (shown when there is a page to go back to)." },
        comment: { type: "string", description: "What the page is for, kept as its comment in the project; a generated one otherwise." },
        inMenu: { type: "boolean", description: "Entry in the app menu. Default: true for list, dashboard and logout pages, false for forms and details (they need parameters)." },
        root: { type: "boolean", description: "true: this page is the entry page of the app (isRoot), the one it opens on, in place of the current one (the starter page Page at first). An app with no root page gets the new page as root; the result gives rootPage." },
        segment: { type: "string", description: "Route segment; default the page name in lower case, words joined by a dash (LivreModification: livre-modification)." },
        icon: { type: "string", description: "Menu icon: the base ionicons name (people, calendar, cart); the menu adds -outline or -sharp. Default: list, grid, create, document-text or log-out after the kind." },
        theme: open("Theme tokens written to the app-level UIStyle AppTheme with this page, as ngx-theme-apply takes them: {preset:\"clean\"|\"fresh\"|\"warm\"|\"institutional\"|\"modern\"|\"dense\", primary:\"#hex\" (the brand color), secondary, tertiary, background, surface, text, radius, density:\"comfortable\"|\"compact\", toolbar:\"primary\"|\"surface\"|\"dark\", mode:\"light\"|\"auto\"|\"dark\", font, appName}. Without it, an app whose styles still have the starter's colors gets the default preset; an app with a primary color of its own keeps its look.")
      },
      required: ["project", "name", "kind"],
      additionalProperties: false
    };
  }

  C8O.schemaOverrides._helpers = {
    booleanFlagSchema: booleanFlagSchema,
    openObjectSchema: openObjectSchema,
    closedObjectSchema: closedObjectSchema,
    stringArraySchema: stringArraySchema,
    mobileBuilderCompileErrorSchema: mobileBuilderCompileErrorSchema
  };

  include("js/schema_overrides_crud.js");

  function mobileBuilderEditorSchema() {
    return closedObjectSchema({
      requested: { type: "boolean" },
      opened: { type: "boolean" },
      builderLaunchRequested: { type: "boolean" },
      stateOnly: { type: "boolean" },
      message: { type: "string" },
      error: { type: "string" }
    });
  }

  function mobileBuilderOpenOutputSchema() {
    return closedObjectSchema({
      status: { type: "string" },
      project: { type: "string" },
      message: { type: "string" },
      ready: { type: "boolean", description: "True when the live viewer is usable and no currently observed build signal still blocks it. This does not imply compileState=success." },
      viewerReady: { type: "boolean", description: "True when a reachable live viewer has rendered DOM evidence; a responding URL with an empty app-root is not ready." },
      viewerHydrating: { type: "boolean", description: "True when the live URL responds but the Studio viewer application DOM is still empty." },
      viewerOnLauncherPage: { type: "boolean", description: "True when the Studio viewer still shows the Convertigo FlashUpdate launcher page instead of the application: follow nextAction (forceRestart), do not poll." },
      viewerLauncherLeft: { type: "boolean", description: "True when this call found the viewer on the FlashUpdate launcher page and sent it to viewerHomeUrl." },
      compileState: { type: "string", enum: ["unknown", "building", "success", "failed", "not_required"], description: "Compilation evidence observed by this call, independent from viewer/browser readiness." },
      buildObserved: { type: "boolean", description: "True when this call observed a Studio live-build job or terminal compiler signal." },
      readyReason: { type: "string", enum: ["", "compiled", "generation_no_change", "browser_control_ready", "viewer_ready"], description: "Evidence that allowed the call to stop waiting." },
      launched: { type: "boolean" },
      launchRequested: { type: "boolean" },
      reusedBuild: { type: "boolean" },
      wait: { type: "boolean" },
      waited: { type: "boolean" },
      revealWaitCapApplied: { type: "boolean" },
      stateOnly: { type: "boolean" },
      studioMode: { type: "boolean" },
      webStudio: { type: "boolean", description: "True in the web Studio of a desktop Studio engine (the Electron Studio): no Eclipse editor; the development build is started through the engine, as from its Build view." },
      webStudioBuild: nullableSchema(closedObjectSchema({
        supported: { type: "boolean", description: "False when the engine cannot start the development build of its web Studio." },
        started: { type: "boolean", description: "True when this call started the development build; false when one already serves the application." },
        error: { type: "string" }
      })),
      webStudioReveal: nullableSchema(closedObjectSchema({
        status: { type: "string", description: "published when the web Studio was asked to show the application; not_found, unavailable or error otherwise." },
        message: { type: "string" },
        id: { type: "string" },
        listening: { type: "boolean", description: "Whether a web Studio of the engine listens to the reveals now." }
      })),
      webStudioDevBuild: nullableSchema(closedObjectSchema({
        state: { type: "string", description: "serving while a development build of the web Studio runs, else none." },
        phase: { type: "string", description: "installing or building while it works, empty once the application is served." },
        compiled: { type: "string", description: "success, failed or empty: the last compilation." },
        port: { type: "number" },
        url: { type: "string", description: "The application path through the engine (a WEB_ADMIN session only)." },
        localUrl: { type: "string", description: "The application on the development server." },
        errors: { type: "array", items: { type: "string" }, description: "The errors of the last compilation, file:line:column: message (an engine that gives them)." }
      })),
      threadAlive: { type: "boolean" },
      timeoutSec: { type: "number" },
      elapsedMs: { type: "number" },
      startedAt: { type: "number" },
      finishedAt: { type: "number" },
      endpoint: { type: "string" },
      baseUrl: { type: "string" },
      viewerUrl: { type: "string" },
      viewerBaseUrl: { type: "string" },
      viewerHomeUrl: { type: "string" },
      port: { type: "number" },
      nodeUrl: { type: "string" },
      browserDebugUrl: { type: "string", description: "Remote debugging base URL of the Studio browser, when available: the JxBrowser mobile viewer in the Eclipse Studio, the agent browser in the Electron Studio." },
      browserDevToolsJsonUrl: { type: "string", description: "/json DevTools endpoint of the Studio browser listing controllable pages, when available." },
      browserDevToolsWebSocketUrl: { type: "string", description: "DevTools WebSocket URL for the visible Studio mobile viewer page, when available." },
      browserDevToolsTarget: nullableObjectSchema({
        id: { type: "string" },
        type: { type: "string" },
        title: { type: "string" },
        url: { type: "string" },
        webSocketDebuggerUrl: { type: "string" },
        devtoolsFrontendUrl: { type: "string" }
      }),
      browserRemoteDebuggingPort: { type: "number" },
      browserDebugPortRequested: { type: "number" },
      browserDebugPortApplied: { type: "boolean" },
      browserDebugPortMatched: { type: "boolean" },
      browserControlReady: { type: "boolean", description: "Eclipse Studio: true only when the JxBrowser CDP target is on the live viewer URL and its application DOM is hydrated for Playwright/browser-control. Electron Studio: true when its agent browser answers; the agent then navigates its one page to viewerHomeUrl itself." },
      browserControlTargetUrl: { type: "string", description: "Current URL of the Studio browser's page: often about:blank while the Eclipse loader is still building, and in the Electron agent browser until the agent navigates it." },
      browserControlHint: { type: "string", description: "Short browser-control guidance for the returned Studio browser (Eclipse JxBrowser viewer or Electron agent browser), including the requirement to use configured MCP tools rather than ad hoc scripts." },
      browserControlError: { type: "string", description: "Only when the Studio browser the agent drives does not answer (its CDP endpoint refuses connections or times out) while the builder runs: the cause, for example \"the Studio browser does not answer on 127.0.0.1:39084: connection refused\". Browser proof is then impossible in this turn: one retry after about 10 s at most, then prove the backend with requestable-execute and report every page and visual check as NOT verified." },
      nextAction: nullableSchema(closedObjectSchema({
        tool: { type: "string" },
        arguments: {
          type: "object",
          additionalProperties: true
        }
      })),
      editor: mobileBuilderEditorSchema(),
      editorOpened: { type: "boolean" },
      browser: openObjectSchema({
        currentUrl: { type: "string" },
        locationHref: { type: "string" },
        title: { type: "string" },
        statusText: { type: "string" },
        errorText: { type: "string" },
        bodyTextSample: { type: "string" },
        appRootHydrated: { type: "boolean", description: "True when the Angular app-root contains rendered child elements." },
        appRootChildCount: { type: "number" },
        progress: { type: "number" }
      }),
      build: closedObjectSchema({
        supported: { type: "boolean", description: "True when the optional Studio Eclipse live-build job can be inspected." },
        jobName: { type: "string" },
        active: { type: "boolean" },
        state: { type: "string", description: "Current Eclipse job state: none, waiting, sleeping, or running." },
        processAlive: { type: "boolean", description: "True when the mobile builder process is currently alive." },
        launchRequestedAt: { type: "number", description: "Timestamp of the most recent builder launch request, or zero." },
        observed: { type: "boolean", description: "True when this waited call observed the live-build job." },
        finishedAtObserved: { type: "number" },
        requestedAt: { type: "number", description: "Timestamp of the pending HMR request consumed by this call, or zero." },
        terminalObserved: { type: "boolean", description: "True when this call observed the terminal compiler signal for the pending HMR cycle." },
        generation: closedObjectSchema({
          supported: { type: "boolean", description: "True when the Convertigo Engine exposes portable source-generation cycles." },
          id: { type: "number" },
          status: { type: "string", enum: ["none", "pending", "no_change", "changed", "failed"] },
          startedAt: { type: "number" },
          completedAt: { type: "number" },
          changedFileCount: { type: "number" },
          noChange: { type: "boolean" },
          failed: { type: "boolean" },
          error: { type: "string" }
        })
      }),
      compileErrors: {
        type: "array",
        items: mobileBuilderCompileErrorSchema()
      },
      logs: {
        type: "array",
        items: mobileBuilderLogLineSchema()
      },
      logQuery: requestableLogQuerySchema(),
      reveal: revealOutputSchema()
    });
  }

  function ragQueryOutputSchema() {
    return closedObjectSchema({
      status: { type: "string" },
      message: { type: "string" },
      answer: { type: "string" },
      references: stringArraySchema(),
      httpStatus: { type: "number" },
      latencyMs: { type: "number" },
      retryable: { type: "boolean" },
      warning: { type: "string" }
    });
  }

  function projectDeleteOutputSchema() {
    return closedObjectSchema({
      project: { type: "string" },
      provided: { type: "string" },
      found: { type: "boolean" },
      deleted: { type: "boolean" },
      deleteCar: { type: "boolean" },
      status: { type: "string" },
      message: { type: "string" },
      timestamp: { type: "number" },
      errors: {
        type: "array",
        items: closedObjectSchema({
          name: { type: "string" },
          message: { type: "string" }
        })
      }
    });
  }

  function cleanDocText(value) {
    var text = value == null ? "" : String(value);
    text = text.replace(/\r\n?/g, "\n").trim();
    if (!text.length || text === "new variable") {
      return "";
    }
    return text;
  }

  function variableDoc(variable) {
    var text = "";
    if (!variable) {
      return text;
    }
    try {
      text = cleanDocText(variable.getComment ? variable.getComment() : "");
    } catch (_ignoreComment) {
      text = "";
    }
    if (!text.length) {
      try {
        text = cleanDocText(variable.getDescription ? variable.getDescription() : "");
      } catch (_ignoreDescription) {
        text = "";
      }
    }
    return text;
  }

  function decorateInputSchemaFromVariables(inputSchema, requestable) {
    var schema = inputSchema;
    if (!schema || typeof schema !== "object" || Array.isArray(schema)) {
      return schema;
    }
    if (!schema.properties || typeof schema.properties !== "object") {
      return schema;
    }
    if (!requestable || !requestable.getVariables) {
      return schema;
    }
    var variables = null;
    try {
      variables = requestable.getVariables();
    } catch (_ignoreVariables) {
      variables = null;
    }
    if (!variables || !variables.size) {
      return schema;
    }
    for (var i = 0; i < variables.size(); i++) {
      var variable = variables.get(i);
      if (!variable || !variable.getName) {
        continue;
      }
      var name = String(variable.getName() || "");
      if (!name.length || !schema.properties[name] || schema.properties[name].description) {
        continue;
      }
      var doc = variableDoc(variable);
      if (!doc.length) {
        continue;
      }
      schema.properties[name].description = doc;
    }
    return schema;
  }

  C8O.schemaOverrides.applyInput = function (sequenceName, inputSchema, requestable) {
    if (String(sequenceName) === "tools_tigo_resources") {
      return {type:"object",additionalProperties:false,required:["project","action"],properties:{
        project:{type:"string",description:"Exact loaded project name. Personal preferences, secrets, activation and built-ins cannot be changed by this tool."},
        action:{type:"string",enum:["list","get","save","duplicate","delete","readFile","writeFile"]},
        kind:{type:"string",enum:["prompt","skill","mcp"]},key:{type:"string",description:"Qualified key returned by list/get: project:<project>:<kind>:<id>, or workspace::<kind>:<id> for the personal library of a local Studio. Never a title or a bare id (custom-...)."},
        revision:{type:"string",description:"Exact revision returned by get; required for updates, deletes and overwriting a support file."},
        language:{type:"string"},input:{type:"object",additionalProperties:true,description:"save: schemaVersion:1, id, defaultLanguage, translations with title/description/body; skills need SKILL.md frontmatter and optional requiresMcp. MCP: connection with transport http/stdio, url or command/args, env reference names and headers {name:{env,prefix}}. Never include credentials. duplicate: {id}. Support files: {path,content?}, under references/, scripts/ or assets/."}
      }};
    }
    var seq = sequenceName || "";
    if (!seq && requestable && requestable.getName) {
      try {
        seq = String(requestable.getName());
      } catch (_ignoreName) {
        seq = "";
      }
    }
    seq = String(seq || "");

    if (seq === "tools_tags_get" || seq === "tools_tags_apply") {
      return tagsInputSchema(seq === "tools_tags_apply");
    }
    if (seq === "tools_project_lint") {
      return {
        type: "object",
        properties: {
          project: { type: "string", description: "Project technical name to lint." },
          checkTexts: { type: "boolean", description: "false skips the review of the shown texts and i18n files (spelling, accents, language, any language) by the gateway model; default true." }
        },
        required: ["project"],
        additionalProperties: false
      };
    }
    if (seq === "tools_scheduler_list") {
      return {
        type: "object",
        properties: {
          project: { type: "string", description: "Optional project name: only its jobs and the schedules they use." }
        },
        additionalProperties: false
      };
    }
    if (seq === "tools_scheduler_apply") {
      return {
        type: "object",
        properties: {
          action: { type: "string", enum: ["upsert", "delete"], default: "upsert", description: "upsert creates or replaces the scheduled run; delete removes it." },
          name: { type: "string", description: "Unique name shared by the job, the schedule and the scheduled job <name>@<name>." },
          project: { type: "string", description: "Project of the sequence (upsert)." },
          sequence: { type: "string", description: "Sequence name (upsert)." },
          cron: { type: "string", description: "Quartz CRON expression with seconds, e.g. 0 0 8 * * ? for 08:00 every day (upsert)." },
          enabled: { type: "boolean", default: true, description: "false keeps the run defined but inactive." },
          parameters: { type: "object", additionalProperties: true, description: "Sequence variables sent at each run, as a JSON object." },
          contextName: { type: "string", description: "Engine context name used by the runs; defaults to name." },
          writeOutput: { type: "boolean", default: false, description: "true writes each run output to the engine output folder." },
          description: { type: "string", description: "Optional description shown in the Administration Console." },
          dryRun: { type: "boolean", default: false, description: "true checks the definition and answers its next runs (nextRuns) and the time zone of the CRON expression (timeZone, utcOffset), saving nothing. Preview with it, then apply." },
          allowDataReset: { type: "boolean", default: false, description: "Set true only when the user's own words ask for this recurring reset: a scheduled sequence that calls a transaction emptying or dropping a table (DELETE without WHERE, TRUNCATE, DROP, the seed of an init_schema), directly or through the sequences it calls, is refused without it, judged on the SQL whatever rows the tables hold now. A purge that keeps rows (DELETE ... WHERE ...) needs nothing. A change of schedule of a run that already fires the same sequence is not checked." }
        },
        required: ["name"],
        additionalProperties: false
      };
    }

    if (seq === "tools_subagent_run") {
      return {
        type: "object",
        properties: {
          profile: { type: "string", enum: ["verifier", "constructor"], default: "verifier", description: "verifier: functional and visual browser proofs on the Studio viewer, read-only, vision model. constructor: builds a lot in the project through the Convertigo MCP (one at a time per project)." },
          task: { type: "string", description: "What the sub-agent must do, in plain language and complete: it starts with a fresh context and knows only this task, its inputs and its profile." },
          inputs: {
            type: "object",
            additionalProperties: true,
            description: "Inputs of the profile. verifier: url (viewerHomeUrl), paths (one plain-language path per user journey), checks (acceptance criteria with exact expected texts), hints (demo accounts, expected values). constructor: project (required, the one project it builds in), qnames (existing objects to use), files (workspace files to read), notes (rules and values that matter). viewport: desktop (default), mobile or <width>x<height>."
          },
          reportFormat: { type: "string", description: "What the report must contain, for example: one line per check with the exact text seen." },
          model: { type: "string", description: "Gateway model for this run; leave it out. Default: the profile's model; the verifier takes the conversation's model when it reads images." },
          maxSteps: { type: "integer", description: "Model turns of the sub-agent; default and bounds per profile (verifier 40, 6 to 80; constructor 120, 10 to 400)." },
          timeBudgetSec: { type: "integer", description: "Time budget in seconds; default and bounds per profile (verifier 150, 30 to 540; constructor 900, 60 to 3600)." },
          maxCostUsd: { type: "number", description: "Cost budget in USD; default and bounds per profile (verifier 0.5; constructor 1.5)." },
          waitSec: { type: "integer", minimum: 5, maximum: 280, default: 45, description: "Seconds this call waits for the report; keep the default. A call answers within 45 s of its start whatever this asks (agent hosts stop a tool call at 60 s): a run still going answers status running with its runId." },
          runId: { type: "string", description: "To collect a running sub-agent: the runId of a status running answer, alone." },
          cdpEndpoint: { type: "string", description: "Verifier, only when the agent host sends no viewer debug port: the loopback CDP endpoint of the Studio browser." }
        },
        additionalProperties: false
      };
    }

    if (seq === "tools_answer_page") {
      return answerPageInputSchema();
    }
    if (seq === "tools_next_steps") {
      return nextStepsInputSchema();
    }
    if (seq === "tools_nocode_requests_update" || seq === "tools_nocode_decision_ask" || seq === "tools_nocode_validation_ask" || seq === "tools_nocode_publish_ask") {
      return pmToolsInputSchema(seq);
    }
    if (seq === "tools_skill_install") {
      return skillInstallInputSchema();
    }
    if (seq === "tools_project_brief") {
      return projectBriefInputSchema();
    }
    if (seq === "tools_project_notes_write") {
      return projectNotesWriteInputSchema();
    }
    if (seq === "tools_databaseobject_copy") {
      return databaseobjectCopyInputSchema();
    }
    if (seq === "tools_project_changes") {
      return projectChangesInputSchema();
    }
    if (seq === "tools_viewer_sign_in") {
      return viewerSignInInputSchema();
    }
    if (seq === "tools_browser_verify") {
      return {
        type: "object",
        properties: {
          url: { type: "string", description: "Application URL to open first, usually viewerHomeUrl from mobile-builder-open. Empty: start from the page open in the viewer; with design or signInAs, the address the last mobile-builder-open of this conversation gave." },
          paths: {
            description: "Paths to walk and check, in plain language, in order (at most 8). For example: Log in as the demo RPCA (rpca.demo / demo), select two posts, declare them, check that both statuses become \"À jour\".",
            oneOf: [
              { type: "array", items: { oneOf: [{ type: "string" }, { type: "object", properties: { name: { type: "string" }, steps: { type: "string" } }, required: ["steps"] }] } },
              { type: "string" }
            ]
          },
          checks: {
            description: "Acceptance checks reported one by one (at most 20), for example: The list shows 3 posts with the status \"À déclarer\".",
            oneOf: [{ type: "array", items: { type: "string" } }, { type: "string" }]
          },
          hints: {
            description: "Facts the sub-agent needs and cannot guess: expected values, what just changed, a demo password only when the user gave it (prefer signInAs). A text, or {name: value} facts, or a list: they reach it one per line.",
            oneOf: [{ type: "string" }, { type: "object", additionalProperties: true }, { type: "array", items: {} }]
          },
          signInAs: { type: "string", description: "Studio only: an account of the app (its login or e-mail) to sign the browser in as before the walk, without its password (as viewer-sign-in). Needs url. Use it for every page behind the sign-in instead of a password in hints." },
          viewport: { type: "string", description: "Window of the verification: desktop (default, 1280x800), mobile (390x844) or <width>x<height>. The Studio viewer gets its own size back afterwards." },
          model: { type: "string", description: "Vision model of the Convertigo LLM gateway. Leave it out: the conversation's model when it reads images, else mistral/mistral-large-4." },
          reasoning: { type: "string", enum: ["none", "high"], default: "none", description: "none is fast and cheap; high only for a hard case." },
          maxSteps: { type: "integer", minimum: 6, maximum: 80, default: 40 },
          timeBudgetSec: { type: "integer", minimum: 30, maximum: 540, default: 150, description: "Default 150, or 40 per path when that is more. The sub-agent reports what it has when it runs out." },
          cdpEndpoint: { type: "string", description: "Only when the agent host sends no viewer debug port: the loopback CDP endpoint of the Studio browser (browserDebugUrl of mobile-builder-open). In the Electron Studio the sub-agent always drives its agent browser." },
          waitSec: { type: "integer", minimum: 5, maximum: 280, default: 45, description: "Seconds this call waits for the report; keep the default. A call answers within 45 s of its start whatever this asks (agent hosts stop a tool call at 60 s): a verification still running answers status running with its verificationId." },
          verificationId: { type: "string", description: "To collect a running verification: the verificationId of a status running answer, alone (no paths). The call waits again, at most 45 s: call it again until status finished, never poll the run folder or sleep." },
          design: { type: "boolean", description: "The visual finishing pass instead of a walk: each page of pages is opened by its address at 1280 and 390 px, measured (contrast, overflow, raw values, empty states, alignment, consistency across pages) and judged by the vision model on a six-point checklist (spacing, hierarchy, states, contrast, consistency, phone). Answers design.toFix: the points to fix with their fix. Run it once the pages work; fix, then run it once more on the pages that failed. Two rounds per project at most." },
          pages: { description: "With design: the pages to review, their addresses relative to url (viewerHomeUrl), e.g. [\"dashboard\", \"items\", \"item-form\"] or [{name, path}]. 6 pages by default, 8 at most: the ones users see most.",
            oneOf: [{ type: "array", items: { oneOf: [{ type: "string" }, { type: "object", properties: { name: { type: "string" }, path: { type: "string" } }, required: ["path"] }] } }, { type: "string" }] },
          maxPages: { type: "integer", minimum: 1, maximum: 8, default: 6, description: "With design: the pages reviewed at most." },
          userAsked: { type: "boolean", description: "With design: true only when the user asked for one more finishing pass after the two automatic rounds." }
        },
        additionalProperties: false
      };
    }

    if (seq === "tools_sql_transaction_create" || seq === "tools_business_sequence_create" || seq === "tools_ngx_page_create") {
      return generatorInputSchema(seq);
    }

    if (seq === "tools_ngx_theme_apply") {
      var hexColor = function (description) { return { type: "string", pattern: "^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$", description: description }; };
      return {
        type: "object",
        properties: {
          project: { type: "string", description: "Application project (exact technical name)." },
          preset: { type: "string", enum: ["clean", "fresh", "warm", "institutional", "modern", "dense"], default: "clean", description: "Starting point of the tokens. clean (default): indigo primary on white cards over a light grey page, white toolbar, medium radius. fresh: teal-green, white toolbar, rounded (field, health, education). warm: terracotta, white toolbar, rounded (retail, hospitality, events). institutional: deep blue-grey primary, colored toolbar, small radius. modern: violet primary, white toolbar, rounded cards, soft shadows. dense: teal primary, dark toolbar, compact spacing and type for data screens. The other arguments override it." },
          primary: hexColor("The brand color (the user's or the organization's), e.g. #e30613: primary of the app and color of a primary toolbar. A color too light for texts on the surface is darkened for texts and buttons; the toolbar keeps it."),
          secondary: hexColor("Secondary color."),
          tertiary: hexColor("Tertiary color, an accent."),
          background: hexColor("Page background of the light theme."),
          surface: hexColor("Background of lists, cards, forms and panels of the light theme."),
          text: hexColor("Text color of the light theme."),
          radius: { type: "integer", minimum: 0, maximum: 32, description: "Corner radius in pixels (cards, lists, buttons)." },
          density: { type: "string", enum: ["comfortable", "compact"], description: "Spacing and type scale; compact for screens full of data." },
          toolbar: { type: "string", enum: ["primary", "surface", "dark"], description: "Page toolbars: the brand color, white with a border, or dark." },
          mode: { type: "string", enum: ["light", "auto", "dark"], default: "light", description: "light: the app stays light in a dark browser (business apps). auto: it follows the browser. dark: dark unless the user switches. The dark palette is always written and readable." },
          font: { type: "string", description: "CSS font-family list. Default: Inter when installed, then the system's UI font (San Francisco, Segoe UI, Roboto)." },
          appName: { type: "string", description: "Name shown in the menu header instead of the starter's Navigation." },
          sideMenu: { type: "string", enum: ["md", "lg", "xl", "never"], description: "From which screen width the menu stays open beside the pages (lg, 992 px, by default while the app has no split pane of its own); never keeps it behind the menu button. Sign-in and logout pages show no menu beside them." }
        },
        required: ["project"],
        additionalProperties: false
      };
    }

    if (seq === "tools_image_describe") {
      return {
        type: "object",
        properties: {
          path: { type: "string", description: "PNG, JPEG or WebP file of the Studio workspace, e.g. the file a Playwright screenshot was saved to. Absolute, or relative to the Studio user workspace then to the projects folder." },
          base64: { type: "string", description: "The image as base64 or a data:image/...;base64, URL, instead of path." },
          question: { type: "string", description: "What to check, e.g. Is the Save button visible and aligned with the form? Defaults to a general screenshot description." },
          model: { type: "string", description: "Vision model of the Convertigo LLM gateway. Leave it out: the conversation's model when it reads images, else mistral/mistral-large-4." },
          maxTokens: { type: "integer", minimum: 200, maximum: 8000, default: 2000, description: "Answer budget, reasoning included; keep the default." },
          reasoning: { type: "string", enum: ["none", "high"], default: "none", description: "none answers at once (about 2 s). high lets the model reason first: 20 to 30 s and about 1500 more tokens, for a hard image only." }
        },
        additionalProperties: false
      };
    }

    if (seq === "tools_batch_call") {
      return batchCallInputSchema();
    }
    if (seq === "tools_databaseobject_tree_get") {
      return databaseobjectTreeGetInputSchema();
    }
    if (seq === "tools_databaseobject_tree_apply") {
      return databaseobjectTreeApplyInputSchema();
    }
    if (seq === "tools_requestable_execute") {
      return requestableExecuteInputSchema();
    }
    if (seq === "tools_log_view") {
      return logViewInputSchema();
    }
    if (seq === "tools_sql_select") {
      return sqlSelectInputSchema();
    }
    if (seq === "tools_seed_proof") {
      return seedProofInputSchema();
    }
    if (seq === "tools_marketplace_list") {
      return marketplaceListInputSchema();
    }
    if (seq === "tools_marketplace_describe") {
      return {
        type: "object",
        properties: {
          project: { type: "string", description: "Marketplace entry name from marketplace-list, for example lib_csv_response." }
        },
        required: ["project"],
        additionalProperties: false
      };
    }
    if (seq === "tools_marketplace_import") {
      return marketplaceImportInputSchema();
    }
    if (seq === "tools_mobile_builder_build") {
      return mobileBuilderBuildInputSchema();
    }
    if (seq === "tools_mobile_builder_open") {
      return mobileBuilderOpenInputSchema();
    }
    if (seq === "tools_nocode_baserow_catalog_list") {
      return nocodeBaserowCatalogListInputSchema();
    }
    if (seq === "tools_nocode_baserow_rows_list") {
      return nocodeBaserowRowsListInputSchema();
    }
    if (seq === "tools_nocode_baserow_rows_create" || seq === "tools_nocode_baserow_rows_update") {
      return nocodeBaserowRowsWriteInputSchema(seq === "tools_nocode_baserow_rows_update");
    }
    if (seq === "tools_nocode_form_pwa_update") {
      return nocodeFormPwaUpdateInputSchema();
    }
    if (seq === "tools_nocode_baserow_rows_delete") {
      return nocodeBaserowRowsDeleteInputSchema();
    }
    if (seq === "tools_nocode_baserow_schema_apply") {
      return nocodeBaserowSchemaApplyInputSchema();
    }
    if (seq === "tools_nocode_baserow_schema_get") {
      return nocodeBaserowSchemaGetInputSchema();
    }
    if (seq === "tools_nocode_form_get") {
      return {
        type: "object",
        properties: {
          id: { type: "string", description: "Existing form document id from the current No Code context." },
          rev: { type: "string", description: "Optional revision to read: a whole revision (45-3fc5…) or the number of its generation (45), read with the rights you have on the form now and at that revision; the answer revision says which one was read (current false for an older one, read only). One no longer kept answers revision_unavailable with the revisions still kept, never another revision. Omit to read the latest saved version." },
          revisions: { type: "boolean", description: "Optional. true adds to the answer the revisions of the form still kept (revision.available, newest first), to choose one to read with rev." },
          find: { type: "string", description: "Optional word or text. Answers the texts of the form a user sees that hold it (matches: names of the form and pages, labels, texts, placeholders, choices, flow names, toast and alert messages, each with its stored value (raw) when it is HTML or holds references), then the stored values the application runs that hold it (codeMatches: card templates, expressions, defaultFrom declarations, filters, record variables of a save, conditions, sources, styles), case and accents ignored, each with its path and its component, page or flow, instead of the whole form. Use it before changing a word everywhere, or to find which component reads a field." },
          component: { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }], description: "Optional name or id of a component, or a list of them. Answers those components only, as saved, each with the page it is shown on and, for a container (layout, modal, card), its children (id, name, type): ask a child by name to read it." },
          page: { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }], description: "Optional name, pageTechName or number from 1 of a page, or a list of them. Answers each page with its components." },
          flow: { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }], description: "Optional id or name of a flow, or a list of them. Answers each flow with its steps and the components that run it (usedBy)." },
          outline: { anyOf: [{ type: "string", enum: ["app"] }, { type: "boolean" }], description: "Optional. \"app\" answers the outline of the application in about 3,000 characters (appOutline): its tables (columns with their type, the primary field, the select choices, the rows), the data each page shows (the table and columns of a list, a chart, a field fed by the selected row), its inputs, and each button with what its flow does (open a page, add a row with the columns it writes, refresh, reset), the theme: start from it, then read only the parts you need. true answers the map of the form: the pages with every component (name:type, nested under their container) and the flows (id, name, steps, triggers)." },
          whole: { type: "boolean", description: "Optional. A form larger than one answer is answered by its outline (formNotAnswered says its size), as is a revision this conversation already read: true answers the whole form anyway, in many answer pages, with its own settings (name, navigation, buttons, theme): the way to read them. Otherwise rarely needed: read a part (component, page, flow, find) instead." },
          warnings: { type: "boolean", description: "Optional. true answers the validation of the saved form (issues and warnings, a warning repeated on many components grouped) instead of the form; with component, page or flow, those of these parts only. An edit answers only the warnings it brought or touched, with the count of the others." },
          token: nocodeFormsTokenProperty()
        },
        required: ["id"],
        additionalProperties: false
      };
    }
    if (seq === "tools_nocode_form_list") {
      return nocodeFormListInputSchema();
    }
    if (seq === "tools_nocode_attachment_read" || seq === "tools_attachment_read") {
      return attachmentReadInputSchema(seq === "tools_nocode_attachment_read");
    }
    if (seq === "tools_nocode_form_contract_get") {
      return nocodeFormContractGetInputSchema();
    }
    if (seq === "tools_nocode_form_compile") {
      return nocodeFormCompileInputSchema();
    }
    if (seq === "tools_nocode_form_validate") {
      return nocodeFormValidateInputSchema();
    }
    if (seq === "tools_nocode_form_create") {
      return nocodeFormCreateInputSchema();
    }
    if (seq === "tools_nocode_form_edit") {
      return nocodeFormEditInputSchema();
    }
    if (seq === "tools_nocode_form_update") {
      return nocodeFormUpdateInputSchema();
    }
    if (seq === "tools_nocode_form_publish") {
      return nocodeFormPublishInputSchema();
    }
    if (seq === "tools_nocode_form_version_create") {
      return nocodeFormVersionCreateInputSchema();
    }
    if (seq === "tools_nocode_group_list" || seq === "tools_nocode_group_create" || seq === "tools_nocode_group_member_add") {
      return nocodeGroupInputSchema(seq);
    }
    if (seq.indexOf("tools_workflow_") === 0 && workflowInputSchema(seq)) {
      return workflowInputSchema(seq);
    }
    if (seq.indexOf("tools_nocode_workflow_") === 0 && nocodeWorkflowInputSchema(seq)) {
      return nocodeWorkflowInputSchema(seq);
    }
    if (seq === "tools_nocode_form_preview_capture") {
      return nocodeFormPreviewCaptureInputSchema();
    }
    if (seq === "tools_nocode_form_preview_inspect") {
      return nocodeFormPreviewInspectInputSchema();
    }
    if (seq === "tools_nocode_app_create") {
      return nocodeAppCreateInputSchema();
    }
    if (seq === "tools_nocode_report_create" || seq === "tools_report_create") {
      return reportCreateInputSchema(seq === "tools_nocode_report_create");
    }
    if (seq === "tools_rag_query") {
      return ragQueryInputSchema();
    }
    if (seq === "tools_databaseobject_delete") {
      return databaseobjectDeleteInputSchema();
    }
    if (seq === "tools_databaseobject_move") {
      return databaseobjectMoveInputSchema();
    }
    if (seq === "tools_databaseobject_rename") {
      return databaseobjectRenameInputSchema();
    }
    if (seq === "tools_databaseobject_schema") {
      return databaseobjectSchemaInputSchema();
    }
    if (seq === "tools_databaseobject_search") {
      return databaseobjectSearchInputSchema();
    }
    if (seq === "tools_palette_describe") {
      return paletteDescribeInputSchema();
    }
    if (seq === "tools_palette_list") {
      return paletteListInputSchema();
    }
    if (seq === "tools_project_list") {
      return projectListInputSchema();
    }
    if (seq === "tools_project_list_symbols") {
      return projectListSymbolsInputSchema();
    }
    if (seq === "tools_project_security_audit") {
      return projectSecurityAuditInputSchema();
    }
    if (seq === "tools_project_delete") {
      return projectDeleteInputSchema();
    }
    var crudInputOverride = C8O.schemaOverridesCrud && C8O.schemaOverridesCrud.applyInput
      ? C8O.schemaOverridesCrud.applyInput(seq)
      : null;
    if (crudInputOverride) {
      return crudInputOverride;
    }

    if (!inputSchema || typeof inputSchema !== "object" || Array.isArray(inputSchema)) {
      return defaultObjectSchema();
    }
    var cloned = cloneObject(inputSchema, defaultObjectSchema());
    // The names agents give the file of project-js-get/set (ARGUMENT_ALIASES of js/mcp_endpoint_router.js), declared so a
    // client that checks the arguments against this closed schema lets them through (TigoAccess 3b7fb6f2).
    var JS_FILE_ALIASES = seq === "tools_project_js_set"
      ? { path: "filename", file: "filename", fileName: "filename", file_name: "filename", name: "filename", code: "content", source: "content", text: "content" }
      : (seq === "tools_project_js_get" ? { path: "filename", file: "filename", fileName: "filename", file_name: "filename", name: "filename" } : null);
    if (JS_FILE_ALIASES && cloned.properties && typeof cloned.properties === "object") {
      for (var jsAlias in JS_FILE_ALIASES) {
        if (Object.prototype.hasOwnProperty.call(JS_FILE_ALIASES, jsAlias) && !cloned.properties[jsAlias]) {
          cloned.properties[jsAlias] = { type: "string", description: "Alias of " + JS_FILE_ALIASES[jsAlias] + "." };
        }
      }
    }
    return cloned;
  };

  C8O.schemaOverrides.decorateInput = function (_sequenceName, inputSchema, requestable) {
    return adaptInputToEditProfile(_sequenceName, decorateInputSchemaFromVariables(inputSchema, requestable));
  };

  // The edit profile of the request being served (js/edit_profile.js): "" (the default) when it cannot be read.
  function currentEditProfile() {
    try {
      if ((!C8O.editProfile || typeof C8O.editProfile.current !== "function") && typeof include === "function") {
        include("js/edit_profile.js");
      }
      return C8O.editProfile && typeof C8O.editProfile.current === "function" ? String(C8O.editProfile.current()) : "";
    } catch (_noEditProfile) {
      return "";
    }
  }

  // project-reload takes fromIonic and ionicTarget, and answers the ionic fields, in the html edit profile only;
  // mobile-builder-open answers ionicFiles there. Without that profile their schemas are the ones they had before.
  var PROJECT_RELOAD_IONIC_INPUTS = ["fromIonic", "ionicTarget"];
  var PROJECT_RELOAD_IONIC_OUTPUTS = ["fromIonic", "ionicImported", "ionicSource", "ionicTarget", "ionicReport"];

  function withoutProperties(schema, names) {
    if (!schema || typeof schema !== "object" || !schema.properties || typeof schema.properties !== "object") {
      return schema;
    }
    for (var i = 0; i < names.length; i++) {
      delete schema.properties[names[i]];
    }
    if (Array.isArray(schema.required)) {
      schema.required = schema.required.filter(function (name) { return names.indexOf(name) < 0; });
      if (!schema.required.length) {
        delete schema.required;
      }
    }
    return schema;
  }

  function ionicReportSchema() {
    return openObjectSchema({
      processed: { type: "number" },
      pagesUpdated: { type: "number" },
      sharedComponentsUpdated: { type: "number" },
      templatesUpdated: { type: "number" },
      stylesUpdated: { type: "number" },
      scriptsUpdated: { type: "number" },
      skipped: { type: "number", description: "Maps whose html could not be mapped to the existing tree: nothing of them changed." },
      warnings: stringArraySchema(),
      changedObjects: stringArraySchema()
    });
  }

  function ionicFilesSchema() {
    var listed = { type: "array", description: "At most 60.", items: openObjectSchema({ qname: { type: "string" }, html: { type: "string" } }) };
    return openObjectSchema({
      available: { type: "boolean" },
      supported: { type: "boolean", description: "false on an engine without the Ionic round-trip import." },
      sidecars: { type: "number" },
      appDir: { type: "string" },
      pages: listed,
      sharedComponents: listed,
      guide: { type: "string" },
      hint: { type: "string" }
    });
  }

  function adaptInputToEditProfile(sequenceName, schema) {
    var seq = String(sequenceName || "").toLowerCase();
    if (seq !== "tools_project_reload" || !schema || typeof schema !== "object") {
      return schema;
    }
    if (currentEditProfile() !== "html") {
      return withoutProperties(schema, PROJECT_RELOAD_IONIC_INPUTS);
    }
    schema.properties = schema.properties || {};
    schema.properties.fromIonic = booleanFlagSchema(false, "true imports the edited generated files of the NGX pages and shared components (_private/ionic/src/app, with their .c8o-map.json sidecars) into the loaded project instead of reloading it, and answers ionicReport.");
    schema.properties.ionicTarget = { type: "string", description: "With fromIonic: a generated file, its .c8o-map.json sidecar or a folder to import alone (relative to the project folder, or absolute); empty imports every sidecar of the project." };
    return schema;
  }

  function adaptOutputToEditProfile(sequenceName, schema) {
    var seq = String(sequenceName || "").toLowerCase();
    if (!schema || typeof schema !== "object" || (seq !== "tools_project_reload" && seq !== "tools_mobile_builder_open")) {
      return schema;
    }
    var html = currentEditProfile() === "html";
    if (seq === "tools_project_reload") {
      if (!html) {
        return withoutProperties(schema, PROJECT_RELOAD_IONIC_OUTPUTS);
      }
      schema.properties = schema.properties || {};
      schema.properties.fromIonic = { type: "boolean" };
      schema.properties.ionicImported = { type: "boolean" };
      schema.properties.ionicSource = { type: "string" };
      schema.properties.ionicTarget = { type: "string" };
      schema.properties.ionicReport = ionicReportSchema();
      return schema;
    }
    if (html) {
      schema.properties = schema.properties || {};
      schema.properties.ionicFiles = ionicFilesSchema();
    }
    return schema;
  }

  C8O.schemaOverrides.applyOutput = function (sequenceName, outputSchema, requestable, _responseSample) {
    var seq = sequenceName || "";
    if (!seq && requestable && requestable.getName) {
      try {
        seq = String(requestable.getName());
      } catch (_ignoreName) {
        seq = "";
      }
    }
    seq = String(seq || "");

    if (seq === "tools_tags_get" || seq === "tools_tags_apply") {
      // The identities and metadata namespaces are dynamic map keys. Do not
      // infer their schema (or the engine error envelope) from XML element names.
      return openObjectSchema({
        revision: { type: "string" },
        tags: openObjectSchema({}),
        assignments: { type: "object", additionalProperties: stringArraySchema() },
        targets: stringArraySchema(),
        contributions: openObjectSchema({}),
        membershipOrder: { type: "string", enum: ["explicit"] },
        dirty: { type: "boolean" },
        readOnly: { type: "boolean" },
        done: { type: "boolean" },
        id: { type: "string" },
        error: openObjectSchema({})
      });
    }
    if (seq === "tools_batch_call") {
      return batchCallOutputSchema();
    }
    if (seq === "tools_databaseobject_tree_apply") {
      return treeApplyOutputSchema();
    }
    if (seq === "tools_databaseobject_tree_get") {
      return databaseobjectTreeGetOutputSchema();
    }
    if (seq === "tools_databaseobject_search") {
      return databaseobjectSearchOutputSchema();
    }
    if (seq === "tools_browser_verify") {
      return browserVerifyOutputSchema();
    }
    if (seq === "tools_answer_page") {
      return answerPageOutputSchema();
    }
    if (seq === "tools_next_steps") {
      return nextStepsOutputSchema();
    }
    if (seq === "tools_nocode_requests_update" || seq === "tools_nocode_decision_ask" || seq === "tools_nocode_validation_ask" || seq === "tools_nocode_publish_ask") {
      return pmToolsOutputSchema(seq);
    }
    if (seq === "tools_skill_install") {
      return skillInstallOutputSchema();
    }
    if (seq === "tools_project_brief") {
      return projectBriefOutputSchema();
    }
    if (seq === "tools_project_notes_write") {
      return projectNotesWriteOutputSchema();
    }
    if (seq === "tools_databaseobject_copy") {
      return databaseobjectCopyOutputSchema();
    }
    if (seq === "tools_project_changes") {
      return projectChangesOutputSchema();
    }
    if (seq === "tools_viewer_sign_in") {
      return viewerSignInOutputSchema();
    }
    if (seq === "tools_subagent_run") {
      return subagentRunOutputSchema();
    }
    if (seq === "tools_nocode_attachment_read" || seq === "tools_attachment_read") {
      return attachmentReadOutputSchema();
    }
    if (seq === "tools_image_describe") {
      return imageDescribeOutputSchema();
    }
    if (seq === "tools_nocode_form_preview_capture") {
      return nocodeFormPreviewCaptureOutputSchema();
    }
    if (seq === "tools_nocode_form_preview_inspect") {
      return nocodeFormPreviewInspectOutputSchema();
    }
    if (seq === "tools_log_view") {
      return logViewOutputSchema();
    }
    if (seq === "tools_sql_select") {
      return sqlSelectOutputSchema();
    }
    if (seq === "tools_seed_proof") {
      return seedProofOutputSchema();
    }
    if (seq === "tools_requestable_execute") {
      return requestableExecuteOutputSchema();
    }
    if (seq === "tools_mobile_builder_build") {
      return mobileBuilderBuildOutputSchema();
    }
    if (seq === "tools_mobile_builder_open") {
      return mobileBuilderOpenOutputSchema();
    }
    if (seq === "tools_rag_query") {
      return ragQueryOutputSchema();
    }
    if (seq === "tools_project_delete") {
      return projectDeleteOutputSchema();
    }
    if (seq === "tools_project_security_audit") {
      return projectSecurityAuditOutputSchema();
    }
    if (seq === "tools_nocode_report_create" || seq === "tools_report_create") {
      return reportCreateOutputSchema(seq === "tools_nocode_report_create");
    }
    if (seq.indexOf("tools_workflow_") === 0 || seq.indexOf("tools_nocode_workflow_") === 0) {
      return workflowOutputSchema();
    }
    var crudOutputOverride = C8O.schemaOverridesCrud && C8O.schemaOverridesCrud.applyOutput
      ? C8O.schemaOverridesCrud.applyOutput(seq)
      : null;
    if (crudOutputOverride) {
      return crudOutputOverride;
    }

    if (!outputSchema || typeof outputSchema !== "object" || Array.isArray(outputSchema)) {
      return openObjectSchema({});
    }
    var derived = cloneObject(outputSchema, openObjectSchema({}));
    // A field a JsonToXmlStep builds at run time has an empty text as sample: the derived schema says string. warnings of
    // databaseobject-move and databaseobject-delete is a list: a client that checks the answer against its schema (Vibe)
    // refused every move and delete as mcp_transport_failed, though the MCP answered in 30 ms (measured run, 17/11).
    var runtimeFields = RUNTIME_OUTPUT_FIELDS[seq];
    if (runtimeFields && derived.properties && typeof derived.properties === "object") {
      Object.keys(runtimeFields).forEach(function (key) {
        derived.properties[key] = runtimeFields[key]();
      });
    }
    return derived;
  };

  // The fields of a tool answer built at run time by a JsonToXmlStep, with their real shape, for the tools whose output
  // schema is derived (no override above). tests/scripts/validate_runtime_output_fields.cjs checks every such field.
  var RUNTIME_OUTPUT_FIELDS = {
    tools_databaseobject_move: { warnings: function () { return stringArraySchema(); } },
    tools_databaseobject_delete: { warnings: function () { return stringArraySchema(); } }
  };

  // The tools whose call "Confirmer avant de modifier" or "Lecture seule" of the Tigo panel may hold: the WRITE_TOOLS of
  // js/studio_write_confirm.js, which include those of js/nocode_write_confirm.js (tests/scripts/
  // validate_held_answer_schemas.cjs fails when the lists differ). The router then answers the held answer instead of the
  // tool's: {status: "awaiting_confirmation", saved: false, tool, requestId, secondsLeft, message} after the 40 s wait,
  // {status: "refused", saved: false, reason, tool, message, writes (batch-call)}, or {status: "error", ...} for a batch
  // whose file cannot be read. Vibe and the MCP SDKs check it against the tool's output schema: undeclared (closed
  // schemas of batch-call, tree-apply, requestable-execute, upsert-crud...) or outside a status enum, the answer failed
  // as mcp_transport_failed after the wait (TigoAccess 478da587, e1b3b113, 17/11).
  var HELD_WRITE_TOOLS = {
    tools_databaseobject_tree_apply: true,
    tools_databaseobject_delete: true,
    tools_databaseobject_move: true,
    tools_databaseobject_rename: true,
    tools_databaseobject_copy: true,
    tools_batch_call: true,
    tools_business_sequence_create: true,
    tools_sql_transaction_create: true,
    tools_upsert_crud: true,
    tools_ngx_page_create: true,
    tools_ngx_theme_apply: true,
    tools_project_js_set: true,
    tools_project_notes_write: true,
    tools_project_save: true,
    tools_project_delete: true,
    tools_project_reload: true,
    tools_project_source_sync: true,
    tools_mobile_builder_build: true,
    tools_marketplace_import: true,
    tools_scheduler_apply: true,
    tools_requestable_stub_set: true,
    tools_tags_apply: true,
    tools_requestable_execute: true,
    tools_subagent_run: true,
    tools_nocode_form_create: true,
    tools_nocode_form_edit: true,
    tools_nocode_form_update: true,
    tools_nocode_form_publish: true,
    tools_nocode_app_create: true,
    tools_nocode_baserow_schema_apply: true,
    tools_nocode_baserow_rows_delete: true,
    // 2026-12-10-2 M7 and M2
    tools_nocode_baserow_rows_create: true,
    tools_nocode_baserow_rows_update: true,
    tools_nocode_form_pwa_update: true,
    // refused in read-only mode only (C8O.studioWriteConfirm.UNCONFIRMED_WRITES)
    tools_nocode_form_version_create: true,
    // always held on a card of the Tigo panel (js/nocode_groups.js, js/nocode_write_confirm.js ALWAYS_CONFIRM)
    tools_nocode_group_create: true,
    tools_nocode_group_member_add: true,
    tools_nocode_workflow_create: true,
    tools_nocode_workflow_update: true,
    tools_nocode_workflow_form_create: true,
    tools_nocode_workflow_publish: true,
    tools_workflow_draft_create: true,
    tools_workflow_draft_put: true,
    tools_workflow_publish: true
  };
  C8O.schemaOverrides.HELD_WRITE_TOOLS = HELD_WRITE_TOOLS;
  var HELD_STATUSES = ["awaiting_confirmation", "refused", "error"];
  var HELD_FIELDS = {
    status: { type: "string" },
    saved: { type: "boolean" },
    reason: { type: "string" },
    tool: { type: "string" },
    message: { type: "string" },
    requestId: { type: "string" },
    secondsLeft: { type: "integer" },
    writes: { type: "array", items: { type: "string" } }
  };

  function typesOf(schema) {
    if (!schema || typeof schema !== "object") {
      return [];
    }
    if (typeof schema.type === "string") {
      return [schema.type];
    }
    return Array.isArray(schema.type) ? schema.type.slice(0) : [];
  }

  // A declared field keeps its type and values and also admits the held answer's; an undeclared one is declared.
  function admitHeldField(schema, name) {
    var held = HELD_FIELDS[name];
    var declared = schema.properties[name];
    if (!declared || typeof declared !== "object" || Array.isArray(declared)) {
      schema.properties[name] = JSON.parse(JSON.stringify(held));
      if (name === "status") {
        schema.properties[name].description = "awaiting_confirmation or refused when the user's confirmation holds the change: nothing was saved.";
      }
      return;
    }
    var field = {};
    for (var key in declared) {
      if (Object.prototype.hasOwnProperty.call(declared, key)) {
        field[key] = declared[key];
      }
    }
    if (field.anyOf || field.oneOf || field.allOf || field.not || field.$ref) {
      // A combination this code does not widen: the field accepts any value of the held type or of its own.
      schema.properties[name] = { anyOf: [field, JSON.parse(JSON.stringify(held))] };
      return;
    }
    var types = typesOf(field);
    if (types.length) {
      var wanted = held.type === "integer" ? ["integer", "number"] : [held.type];
      var admitted = wanted.some(function (t) { return types.indexOf(t) >= 0; });
      if (!admitted) {
        types.push(held.type);
        field.type = types;
      }
    }
    if (field["const"] !== undefined) {
      field["enum"] = [field["const"]];
      delete field["const"];
    }
    if (Array.isArray(field["enum"])) {
      var values = field["enum"].slice(0);
      if (name === "status") {
        HELD_STATUSES.forEach(function (status) {
          if (values.indexOf(status) < 0) {
            values.push(status);
          }
        });
      } else {
        // The values of the held answer are open (a reason, a tool name, a count): the enum would refuse them.
        values = null;
      }
      if (values) {
        field["enum"] = values;
      } else {
        delete field["enum"];
      }
    }
    if (name === "writes" && field.items && typeof field.items === "object" && typesOf(field.items).length &&
        typesOf(field.items).indexOf("string") < 0) {
      delete field.items;
    }
    schema.properties[name] = field;
  }

  function declareHeldAnswer(schema) {
    for (var name in HELD_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(HELD_FIELDS, name)) {
        admitHeldField(schema, name);
      }
    }
  }

  // A tool error comes back to a Vibe client as a result whose structured content is {error: {code, message, details}}:
  // Vibe's run_typescript otherwise turns the error into an exception without its message. Every output schema accepts
  // that field as any object, or the MCP client of Vibe rejects the answer as invalid (the typed error envelope had
  // context as an object where the engine sends a string, and some schemas allow no other property).
  C8O.schemaOverrides.decorateOutput = function (_sequenceName, outputSchema, _requestable, _responseSample) {
    if (!outputSchema || typeof outputSchema !== "object" || Array.isArray(outputSchema)) {
      return outputSchema;
    }
    outputSchema = adaptOutputToEditProfile(_sequenceName, outputSchema);
    if (outputSchema.type === undefined || outputSchema.type === "object") {
      if (!outputSchema.properties || typeof outputSchema.properties !== "object") {
        outputSchema.properties = {};
      }
      outputSchema.properties.error = { type: "object", description: "When the tool failed: {code, message, details}" };
      // The endpoint puts these at the top of a successful answer: a client that checks the answer against a schema
      // without additional properties (Vibe and the MCP SDKs do) refused the whole call when they were not declared.
      // Their names say what they are; every declaration carries them, so no description.
      outputSchema.properties.argumentWarning = { type: "string" };
      outputSchema.properties.operatorNote = { type: "string" };
      outputSchema.properties.repeatedFailure = { type: "string" };
      // An answer over 14,000 characters comes as its first page (js/mcp_answer_pages.js), which every tool may answer.
      if (!outputSchema.properties.partialAnswer) {
        outputSchema.properties.partialAnswer = partialAnswerSchema(false);
        outputSchema.properties.partialAnswer.description = "Set instead of the answer when it is over 14,000 characters: its first page; answer-page gives the next.";
      }
      if (HELD_WRITE_TOOLS[String(_sequenceName || "").toLowerCase()] === true) {
        declareHeldAnswer(outputSchema);
      }
    }
    return slimOutputSchema(outputSchema);
  };

  // A Vibe agent reads a tool's declaration as TypeScript types, input and output, in a search_tool_functions "details"
  // answer that stays in its context for the rest of the turn and is read again by every later request. The output
  // types made 92 000 of the 233 000 characters of the 59 Convertigo declarations (16/11): mobile-builder-open alone
  // 11 000, project-security-audit 7 000, browser-verify 5 500. A declared answer keeps its top-level fields, each with
  // its type, its values when they are few and the first sentence of its description; a nested object or array is any
  // object or array. That only widens what a client accepts (Vibe checks answers against the schema), never narrows it.
  var SLIM_DESCRIPTION = 90;

  function shortDescription(text) {
    var t = String(text || "").replace(/\s+/g, " ").trim();
    var stop = t.search(/[.;](\s|$)/);
    if (stop > 0) {
      t = t.substring(0, stop);
    }
    if (t.length > SLIM_DESCRIPTION) {
      var cut = t.lastIndexOf(" ", SLIM_DESCRIPTION - 3);
      t = t.substring(0, cut > 40 ? cut : SLIM_DESCRIPTION - 3) + "...";
    }
    return t;
  }

  function slimType(schema) {
    if (!schema || typeof schema !== "object" || Array.isArray(schema)) {
      return {};
    }
    var out = {};
    var type = schema.type;
    if (type === undefined) {
      var alternatives = schema.anyOf || schema.oneOf;
      if (Array.isArray(alternatives)) {
        var types = [];
        for (var i = 0; i < alternatives.length; i++) {
          var t = alternatives[i] && alternatives[i].type;
          if (typeof t === "string" && types.indexOf(t) < 0) {
            types.push(t);
          }
        }
        if (types.length && types.length === alternatives.length) {
          type = types.length === 1 ? types[0] : types;
        }
      }
    }
    if (type === undefined && schema.properties && typeof schema.properties === "object") {
      type = "object";
    }
    if (type === undefined && schema.items !== undefined) {
      type = "array";
    }
    if (type !== undefined) {
      out.type = type;
    }
    if (Array.isArray(schema["enum"]) && schema["enum"].length <= 12) {
      out["enum"] = schema["enum"];
    }
    if (schema["const"] !== undefined) {
      out["const"] = schema["const"];
    }
    var items = schema.items;
    var isArray = type === "array" || (Array.isArray(type) && type.indexOf("array") >= 0);
    if (isArray && items && typeof items === "object" && !Array.isArray(items) && typeof items.type === "string" &&
        items.type !== "object" && items.type !== "array") {
      out.items = { type: items.type };
    }
    return out;
  }

  function slimOutputSchema(schema) {
    if (!schema || typeof schema !== "object" || Array.isArray(schema) || !schema.properties ||
        typeof schema.properties !== "object") {
      return schema;
    }
    var out = {};
    for (var key in schema) {
      if (Object.prototype.hasOwnProperty.call(schema, key) && key !== "properties" && key !== "$defs" &&
          key !== "definitions" && key !== "description") {
        out[key] = schema[key];
      }
    }
    if (out.additionalProperties && typeof out.additionalProperties === "object") {
      out.additionalProperties = true;
    }
    out.properties = {};
    for (var name in schema.properties) {
      if (Object.prototype.hasOwnProperty.call(schema.properties, name)) {
        var prop = schema.properties[name];
        var slim = slimType(prop);
        if (slim.type === undefined && slim["enum"] === undefined && slim["const"] === undefined) {
          // A field the schema leaves untyped stays as declared: never an empty sub-schema, which cost a No Code Vibe
          // session its whole Convertigo connector (0.3.0-beta.33).
          out.properties[name] = prop;
          continue;
        }
        if (prop && typeof prop.description === "string" && prop.description.trim().length) {
          slim.description = shortDescription(prop.description);
        }
        if (KEEP_FIELDS[name] === true && prop && prop.properties && typeof prop.properties === "object") {
          // The paging protocol every tool may answer: code reads its fields, so they keep their types.
          slim.properties = {};
          for (var field in prop.properties) {
            if (Object.prototype.hasOwnProperty.call(prop.properties, field)) {
              slim.properties[field] = slimType(prop.properties[field]);
              if (slim.properties[field].type === undefined) {
                slim.properties[field] = prop.properties[field];
              }
            }
          }
        }
        out.properties[name] = slim;
      }
    }
    return out;
  }
  var KEEP_FIELDS = { partialAnswer: true };
  C8O.schemaOverrides.slimOutputSchema = slimOutputSchema;
})();

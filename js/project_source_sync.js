// project-source-sync: the sources mode of a legacy-format project. The agent edits c8oProject.yaml, _c8oProject/**
// and js/** with its own file tools (the yaml edit profile, js/edit_profile.js), then one call checks the files and,
// if they pass, reloads the project. The check does not instantiate any bean (Project.add(UrlMapper) would replace
// the live REST mapper, DatabaseObject.read leaves data on the HTTP thread, some setParent write in the project
// folder): it reads the files with their line numbers and compares them with what the engine knows.
//
// Why a check before the reload (measured on 8.5.0 build 31124 and 8.4.7 build 30129, Bonjour, 12 faults, 04/12):
// - a line the engine cannot read, a missing 🗏 file or a child of the wrong type unloads the project, and the admin
//   service still answers "reloaded" on 8.4.7 (on both versions for the wrong child): the cause is in the log only,
//   never with its file and line;
// - an unknown class (the bean and its children left out), a priority used twice, a name used twice (the second one
//   renamed with a 1), a broken reference and an unreadable number (read as 0) reload without any error, the project
//   in memory then differs from the files;
// - an unknown property is skipped (a warning here).
// The line grammar is js/yaml_line_check.js (project-reload in the yaml profile checks it too); the rules below are
// what the engine accepts in silence.
if (typeof C8O === "undefined") { var C8O = {}; }
C8O.projectSourceSync = (function () {
  var api = {};
  var LINE = /^( *)(- )?(↑)?(→)?(↓)?(.*?): (🗏 )?(.*)$/;
  // the engine's BeansDefaultValues.patternBeanName
  var BEAN = /^(.*) \[(.*?)(?:-(.*))?\]$/;
  var VALUE_LINE = /^( *)- ↑value: (.*)$/;
  var STEP_PRIORITY = /^\d{10,}$/;
  // a page binding line: "- MobileSmartSourceType: source:{...}" (also plain: and script:, never checked)
  var SMART_SOURCE = /^\s*(?:- )?MobileSmartSourceType: (.*)$/;
  var INTEGER_TYPES = { "java.lang.Integer": [-2147483648, 2147483647], "java.lang.Long": null, "java.lang.Short": [-32768, 32767], "java.lang.Byte": [-128, 127] };
  var DECIMAL_TYPES = { "java.lang.Double": true, "java.lang.Float": true };
  api.MAX_ISSUES = 40;
  api.STATE_ATTRIBUTE = "c8o.mcp.projectSourceSync.";

  function lines(text) {
    var all = String(text == null ? "" : text).split(/\r\n|\r|\n/);
    if (all.length && all[all.length - 1] === "") {
      all.pop();
    }
    return all;
  }

  function indentOf(line) {
    var n = 0;
    while (n < line.length && line.charAt(n) === " ") {
      n++;
    }
    return n;
  }

  // The lines after line i that belong to it (indented deeper), up to `to`.
  function entryEnd(all, i, to, indent) {
    var j = i + 1;
    while (j < to && all[j].length && indentOf(all[j]) > indent) {
      j++;
    }
    return j;
  }

  function unquote(value) {
    var v = String(value);
    if (v.length >= 2 && v.charAt(0) === "'" && v.charAt(v.length - 1) === "'") {
      return v.substring(1, v.length - 1).replace(/''/g, "'");
    }
    return v;
  }

  // The text of a quoted property: on one line, folded over several, or in a | block as the engine writes a long
  // beanData ('{ on the first line of the block, }' on the last).
  function flowScalar(prop) {
    if (prop.block) {
      return unquote(String(prop.value).trim());
    }
    return unquote([String(prop.value).trim()].concat(prop.sub.map(function (l) { return l.trim(); })).join(" ").trim());
  }

  // A beanData's JSON in either form: the file's (shrunk: {"ionBean":"Input","DoubleBinding":"source:{...}"}) or the
  // engine's, which unshrinks it on load ({"name":"Input","properties":{"DoubleBinding":{"mode":"source","value":"{...}"}}},
  // BeansDefaultValues): {bean, member(key)} with each member as the file writes it, or null when it is not JSON.
  function beanDataOf(json) {
    var data;
    try {
      data = JSON.parse(String(json));
    } catch (_notJson) {
      return null;
    }
    if (!data || typeof data !== "object" || data instanceof Array) {
      return null;
    }
    var props = data.properties && typeof data.properties === "object" ? data.properties : null;
    return {
      bean: String(data.ionBean || (props ? data.name : "") || ""),
      member: function (key) {
        var p = data[key] != null ? data[key] : (props ? props[key] : null);
        if (typeof p === "string") {
          return p;
        }
        return p && typeof p === "object" && p.mode != null && p.value !== false && p.value != null ? String(p.mode).toLowerCase() + ":" + p.value : null;
      }
    };
  }

  // Two smart values the same once read as the engine reads them: the mode in any case, the ends trimmed.
  function sameSmart(a, b) {
    var norm = function (v) {
      var t = String(v).trim(), i = t.indexOf(":");
      return i < 0 ? t : t.substring(0, i).toLowerCase() + t.substring(i);
    };
    return a != null && b != null && norm(a) === norm(b);
  }

  // The plain target of a CallSequence action ("Bonjour.seqGetUser"), from the JSON of its beanData (either form), or null.
  function callTarget(json) {
    var bean = beanDataOf(json);
    if (!bean || !/^CallSequence(Action)?$/.test(bean.bean)) {
      return null;
    }
    var target = bean.member("requestable");
    var value = String(typeof target === "string" && /^plain:/i.test(target) ? target.substring(6) : "").trim();
    return /^[A-Za-z_][\w-]*\.[^.\s]+$/.test(value) ? value : null;
  }

  // Why a source: binding cannot be read, or null: its JSON is written as is in a MobileSmartSourceType line, escaped
  // (\") only inside the JSON string of a beanData. One the engine cannot parse builds an empty {{}}, and the app does
  // not compile (e4r-A-cli, 07/12: quotes escaped on MobileSmartSourceType lines, accepted by the sync and the lint).
  function badSource(value) {
    var v = String(value == null ? "" : value);
    // the engine upper-cases the mode, and reads an empty source as {}
    if (!/^source:/i.test(v) || !v.substring(7).trim().length) {
      return null;
    }
    try {
      var data = JSON.parse(v.substring(7));
      return data && typeof data === "object" && !(data instanceof Array) ? null : "not a JSON object";
    } catch (e) {
      return String(e && e.message || e);
    }
  }

  function clip(text) {
    var t = String(text == null ? "" : text);
    return t.length > 160 ? t.substring(0, 160) + "..." : t;
  }

  // The project as its files say it: {project, version, files, referenced, missing}. readFile(relativePath) gives the
  // text of a file of the project folder, or null. Each bean: {name, cls, priority, file, line, text, props, children,
  // parent, ref}; each property: {name, value, file, line, text, block, sub (the lines of a complex value)}.
  api.parseProject = function (readFile) {
    var parsed = { project: null, version: "", files: {}, referenced: {}, missing: [] };
    var rootText = readFile("c8oProject.yaml");
    if (rootText == null) {
      return parsed;
    }
    var root = { name: "", cls: "", children: [], props: {}, file: "c8oProject.yaml", line: 0 };
    var rootLines = lines(rootText);
    parsed.files["c8oProject.yaml"] = rootLines;

    var parseBody = function (all, file, from, to, indent, bean) {
      var i = from;
      while (i < to) {
        var line = all[i];
        var match = LINE.exec(line);
        // a line the engine cannot read is js/yaml_line_check.js's (a tab before the key is not a property)
        if (match === null || match[1].length !== indent || /^\s/.test(match[6])) {
          i++;
          continue;
        }
        var end = entryEnd(all, i, to, indent);
        var key = match[6];
        var value = match[8];
        var beanKey = match[5] ? BEAN.exec(key) : null;
        if (beanKey !== null) {
          var child = {
            name: beanKey[1], cls: beanKey[2], priority: beanKey[3] == null ? null : String(beanKey[3]),
            file: file, line: i + 1, text: line, props: {}, children: [], parent: bean, ref: null
          };
          bean.children.push(child);
          if (match[7]) {
            var relative = "_c8oProject/" + String(value).trim();
            child.ref = relative;
            parsed.referenced[relative] = true;
            var refText = parsed.files[relative] ? null : readFile(relative);
            if (refText == null && !parsed.files[relative]) {
              parsed.missing.push({ file: file, line: i + 1, path: relative, text: line });
            } else {
              var refLines = parsed.files[relative] || lines(refText);
              parsed.files[relative] = refLines;
              parseBody(refLines, relative, 0, refLines.length, 0, child);
            }
          } else {
            parseBody(all, file, i + 1, end, indent + 2, child);
          }
        } else if (!match[2] && !match[3] && !match[4] && !match[5]) {
          var prop = { name: key, value: value, file: file, line: i + 1, text: line, block: value === "|", sub: all.slice(i + 1, end) };
          if (prop.block) {
            var prefix = new Array(indent + 3).join(" ");
            prop.value = prop.sub.map(function (l) { return l.indexOf(prefix) === 0 ? l.substring(prefix.length) : l; }).join("\n");
          }
          if (!Object.prototype.hasOwnProperty.call(bean.props, key)) {
            bean.props[key] = prop;
          }
        } else if (match[3] && bean === root && key === "convertigo") {
          parsed.version = String(value).trim();
        }
        i = end;
      }
    };
    parseBody(rootLines, "c8oProject.yaml", 0, rootLines.length, 0, root);
    parsed.project = root.children.length ? root.children[0] : null;
    if (parsed.project) {
      parsed.project.parent = null;
    }
    return parsed;
  };

  function packageOf(cls) {
    var c = String(cls || "");
    if (/^(ngx|mobile)\.components\./.test(c)) {
      return c.substring(0, c.indexOf(".components.") + 11);
    }
    return c.indexOf(".") > 0 ? c.substring(0, c.indexOf(".")) : c;
  }

  function where(bean) {
    var names = [];
    for (var b = bean; b != null; b = b.parent) {
      names.unshift(b.name);
    }
    return names.join(".");
  }

  function isSequence(bean) {
    return /^sequences\./.test(String(bean.cls));
  }

  // The rules on the project's files: [{severity, rule, file, line, message, text}]. env (engine knowledge, null in a
  // file-only check): classInfo(cls) -> {props: {name: type}} or null for a class the engine does not know;
  // accepts(parentCls, childCls) -> true, false, or null when it cannot tell; requestableExists(qname) -> true, false
  // or null; yamlFiles() -> the relative paths of the .yaml files under _c8oProject.
  api.check = function (parsed, env) {
    var issues = [];
    var add = function (severity, rule, at, message) {
      issues.push({ severity: severity, rule: rule, file: at.file, line: at.line, message: message, text: clip(at.text) });
    };
    var escapedSeen = 0;
    var project = parsed.project;
    if (!project) {
      issues.push({ severity: "error", rule: "SRC-NO-PROJECT", file: "c8oProject.yaml", line: 1, message: "no '↓Name [core.Project]: ' bean in c8oProject.yaml", text: "" });
      return issues;
    }
    var projectName = project.name;

    // index of the beans, for the references
    var connectors = {};
    var sequences = {};
    project.children.forEach(function (child) {
      if (/^connectors\./.test(child.cls)) {
        connectors[child.name] = child;
      } else if (isSequence(child)) {
        sequences[child.name] = child;
      }
    });
    var hasTransaction = function (connectorName, transactionName) {
      var connector = connectors[connectorName];
      return !!connector && connector.children.some(function (t) { return /^transactions\./.test(t.cls) && t.name === transactionName; });
    };
    // a fault the loaded project already has (a placeholder whose target is set at run time, an old dead call, an old
    // broken binding of a library page): the reload keeps it as today, a warning; a new one is the edit's, an error
    var knownIssue = function (rule, at, bean, propName, same, message) {
      var loaded = env && env.memoryProperty ? env.memoryProperty(where(bean), propName) : null;
      if (loaded !== null && same(loaded)) {
        add("warning", rule, at, message + " The loaded project already has it: left as it is.");
      } else {
        add("error", rule, at, message);
      }
    };
    var referenceIssue = function (bean, prop, propName, message, same) {
      knownIssue("SRC-BROKEN-REFERENCE", prop, bean, propName, same || function (value) { return value === unquote(String(prop.value).trim()); }, message);
    };
    var resolve = function (qname, kind) {
      var parts = String(qname).split(".");
      if (parts[0] !== projectName) {
        return env && env.requestableExists ? env.requestableExists(String(qname)) : null;
      }
      if (kind === "transaction") {
        return parts.length === 3 && hasTransaction(parts[1], parts[2]);
      }
      return parts.length === 2 && !!sequences[parts[1]];
    };
    // a project the engine has not loaded (a failed reload unloads it): every object would look new
    var loadedProject = env && env.memoryProperty ? env.memoryProperty(projectName, "name") !== null : false;

    // the variable names of an HTTP transaction of this project; null for another project, a missing transaction or
    // another kind of transaction
    var httpTransactionVariables = function (qname) {
      var parts = String(qname).split(".");
      var connector = parts.length === 3 && parts[0] === projectName ? connectors[parts[1]] : null;
      var found = null;
      (connector ? connector.children : []).forEach(function (t) {
        if (/^transactions\.\w*HttpTransaction$/.test(t.cls) && t.name === parts[2]) {
          found = t.children.filter(function (v) { return /^variables\./.test(v.cls); }).map(function (v) { return v.name; });
        }
      });
      return found;
    };

    // the priorities: unique in a sequence (step sources name a step by its priority), among siblings elsewhere
    var prioritySeen = [];
    var priorityScope = function (scope) {
      for (var s = 0; s < prioritySeen.length; s++) {
        if (prioritySeen[s].scope === scope) {
          return prioritySeen[s].seen;
        }
      }
      var entry = { scope: scope, seen: {} };
      prioritySeen.push(entry);
      return entry.seen;
    };

    var stepPriorities = function (sequence) {
      var found = {};
      var walk = function (bean) {
        bean.children.forEach(function (c) {
          if (/^steps\./.test(c.cls) && c.priority != null) {
            found[c.priority] = c;
          }
          walk(c);
        });
      };
      walk(sequence);
      return found;
    };
    var sequenceSteps = [];
    var stepsOf = function (sequence) {
      for (var s = 0; s < sequenceSteps.length; s++) {
        if (sequenceSteps[s].sequence === sequence) {
          return sequenceSteps[s].steps;
        }
      }
      var entry = { sequence: sequence, steps: stepPriorities(sequence) };
      sequenceSteps.push(entry);
      return entry.steps;
    };

    var visit = function (bean, sequence) {
      var info = null;
      if (env && env.classInfo) {
        info = env.classInfo(bean.cls);
        if (info === null) {
          add("error", "SRC-UNKNOWN-CLASS", bean, "unknown class com.twinsoft.convertigo.beans." + bean.cls + " for " + where(bean) +
            ": the reload leaves this bean and its children out without an error. Use a class of palette-describe.");
          return;
        }
        if (bean.parent && env.accepts) {
          var accepted = env.accepts(bean.parent.cls, bean.cls);
          if (accepted === false) {
            add("error", "SRC-WRONG-PARENT", bean, bean.cls + " cannot be a child of " + bean.parent.cls + " (" + where(bean.parent) +
              "): the reload fails and unloads the project. palette-describe names the parents of a class.");
          }
        }
      }
      Object.keys(bean.props).forEach(function (name) {
        var prop = bean.props[name];
        if (info) {
          if (!Object.prototype.hasOwnProperty.call(info.props, name)) {
            add("warning", "SRC-UNKNOWN-PROPERTY", prop, "unknown property '" + name + "' of " + bean.cls + " (" + where(bean) + "): the reload skips it.");
            return;
          }
          var type = info.props[name];
          var raw = String(prop.value).trim();
          if (!prop.block && !prop.sub.length && raw.length && raw.indexOf("${") === -1) {
            var value = unquote(raw);
            if (Object.prototype.hasOwnProperty.call(INTEGER_TYPES, type)) {
              var range = INTEGER_TYPES[type];
              if (!/^-?\d+$/.test(value) || (range && (Number(value) < range[0] || Number(value) > range[1]))) {
                add("error", "SRC-BAD-NUMBER", prop, "'" + name + "' of " + where(bean) + " is a whole number (" + type + "), not '" + clip(value) + "': the reload reads it as 0 without an error.");
              }
            } else if (DECIMAL_TYPES[type]) {
              if (!/^-?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(value)) {
                add("error", "SRC-BAD-NUMBER", prop, "'" + name + "' of " + where(bean) + " is a number (" + type + "), not '" + clip(value) + "': the reload reads it as 0 without an error.");
              }
            } else if (type === "java.lang.Boolean" && value !== "true" && value !== "false") {
              add("error", "SRC-BAD-BOOLEAN", prop, "'" + name + "' of " + where(bean) + " is true or false, not '" + clip(value) + "'.");
            }
          }
        }
      });

      // the source: bindings of a page: a MobileSmartSourceType line, or a beanData string (its JSON parsed first). The
      // messages name the quotes in words: an agent may read the tool's answer JSON-encoded (e4r-A-cli, 07/12)
      var notJson = function (bad) {
        return " is not strict JSON (" + bad + "): the engine cannot read it and gives the page an empty value (an empty {{}} in a template: the app may not build).";
      };
      // a doubled apostrophe in a text shown as it is: a warning, for what the edit brings only
      var doubled = function (at, bean, name, value, same, fix) {
        var found = /^plain:/.test(value) && C8O.authoringHints ? C8O.authoringHints.doubledApostrophe(value) : null;
        if (found !== null) {
          var loaded = env && env.memoryProperty ? env.memoryProperty(where(bean), name) : null;
          if (loaded === null || !same(loaded)) {
            add("warning", "SRC-DOUBLED-APOSTROPHE", at, "'" + name + "' of " + where(bean) + " shows two apostrophes: " + found + ". " + fix);
          }
        }
      };
      Object.keys(bean.props).forEach(function (name) {
        var prop = bean.props[name];
        var all = [prop.text].concat(prop.sub);
        for (var s = 0; s < all.length; s++) {
          var m = SMART_SOURCE.exec(all[s]);
          var value = m === null ? "" : unquote(m[1].trim());
          var bad = m === null ? null : badSource(value);
          if (m !== null && /^".*"$/.test(m[1].trim())) {
            // only the single quotes of the format are read: "plain:Delete l'item" kept its quotes and showed no text at all.
            // The engine loads it as an empty plain text: a project that already holds one is not refused for it.
            knownIssue("SRC-DOUBLE-QUOTED", { file: prop.file, line: prop.line + s, text: all[s] }, bean, name, function (loaded) { return sameSmart(loaded, "plain:"); },
              "The value of '" + name + "' of " + where(bean) + " is between double quotes, which this format does not read: the page would show nothing there. Write it between single quotes, each apostrophe inside doubled, for example 'plain:Today''s list'.");
          } else if (bad !== null) {
            knownIssue("SRC-BAD-SOURCE", { file: prop.file, line: prop.line + s, text: all[s] }, bean, name, function (loaded) { return sameSmart(loaded, value); },
              "The source: binding '" + name + "' of " + where(bean) + notJson(bad) + " On a MobileSmartSourceType line its JSON is written as is: no backslash before its quotes.");
          } else if (m !== null) {
            doubled({ file: prop.file, line: prop.line + s, text: all[s] }, bean, name, value, function (loaded) { return sameSmart(loaded, value); },
              "Write the value between single quotes, as 'plain:Today''s list', or write one apostrophe: plain:Today's list.");
          }
        }
      });
      var beanData = bean.props.beanData;
      var beanText = beanData ? flowScalar(beanData) : "";
      if (beanText.length) {
        var data = null, why = null;
        try {
          data = JSON.parse(beanText);
          why = data && typeof data === "object" && !(data instanceof Array) ? null : "not a JSON object";
        } catch (e) {
          why = String(e && e.message || e);
        }
        var lineOf = function (test) {
          for (var s = 0; s < beanData.sub.length; s++) {
            if (test(beanData.sub[s])) {
              return { file: beanData.file, line: beanData.line + 1 + s, text: beanData.sub[s] };
            }
          }
          return null;
        };
        if (why !== null) {
          // 1,260 beanData of the libraries all parse: one that does not is an edit's fault. Its two usual causes are
          // named at their line: a backslash before every quote (an agent that reads tool output JSON-encoded writes the
          // escapes it sees, e4r2-A-cli and e5-1-A-cli, 07/12), and a source: copied with its quotes as is
          var sameBean = function (loaded) { return String(loaded).trim() === beanText.trim(); };
          var escaped = false;
          try {
            var once = JSON.parse('"' + beanText.replace(/[\r\n\t]+/g, " ") + '"');
            var again = JSON.parse(once);
            escaped = !!again && typeof again === "object" && !(again instanceof Array);
          } catch (_notEscaped) {
            escaped = false;
          }
          if (escaped) {
            var at = lineOf(function (l) { return l.indexOf('\\"') !== -1; }) || beanData;
            var count = (String(at.text || "").match(/\\"/g) || []).length;
            // the text JSON-encoded on one line: its line breaks are \n escapes, not JSON either
            var newlines = /\\n/.test(String(at.text || "")) ? " Each \\n on it stands for a line break: remove it too." : "";
            escapedSeen++;
            knownIssue("SRC-BAD-BEANDATA", at, bean, "beanData", sameBean, escapedSeen === 1
              ? "The beanData of " + where(bean) + " has a backslash before each of its quotes (" + count + " on this line), so it is not JSON and the page cannot read its properties. " +
                "In the file a beanData's quotes stand alone, even when a tool shows them escaped: remove these backslashes. Only a quote inside a source: value keeps one." + newlines
              : "The beanData of " + where(bean) + ": the same fault, a backslash before each of its quotes (" + count + " on this line): remove them." + newlines);
          } else {
            var raw = lineOf(function (l) { return /source:\{"/i.test(l); });
            knownIssue("SRC-BAD-BEANDATA", raw || beanData, bean, "beanData", sameBean,
              "The beanData of " + where(bean) + " is not a JSON object (" + why + "): the page cannot read its properties." +
              (raw ? " This line has a source: whose quotes have no backslash before them." : "") +
              " The beanData is one JSON object between single quotes, a single quote inside written twice; inside it, each quote of a source: value has a backslash before it.");
          }
          data = null;
        }
        if (data) {
          Object.keys(data).forEach(function (key) {
            var bad = typeof data[key] === "string" ? badSource(data[key]) : null;
            if (bad !== null) {
              var keyAt = new RegExp('^\\s*"' + key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + '"\\s*:');
              var at = lineOf(function (l) { return keyAt.test(l); }) || lineOf(function (l) { return l.indexOf('"' + key + '"') !== -1; }) || beanData;
              knownIssue("SRC-BAD-SOURCE", at, bean, "beanData", function (loaded) {
                var old = beanDataOf(loaded);
                return old !== null && sameSmart(old.member(key), data[key]);
              }, "The source: binding '" + key + "' in the beanData of " + where(bean) + notJson(bad) +
                " Inside a beanData the source: sits in a JSON string: each of its quotes has a backslash before it.");
            } else if (typeof data[key] === "string") {
              doubled(lineOf(function (l) { return l.indexOf('"' + key + '"') !== -1; }) || beanData, bean, "beanData", data[key], function (loaded) {
                var before = beanDataOf(loaded);
                return before !== null && sameSmart(before.member(key), data[key]);
              }, key + ": an apostrophe is doubled once when the beanData is between single quotes, and stays single when it is not.");
            }
          });
        }
      }

      // a password variable with no log mask: a warning, for a variable the loaded project does not have as it is
      if (C8O.authoringHints && C8O.authoringHints.RECEIVED.test(String(bean.cls))) {
        var visibility = bean.props.visibility ? unquote(String(bean.props.visibility.value).trim()) : "0";
        if (C8O.authoringHints.unmaskedPassword(bean.name, visibility)) {
          var known = env && env.memoryProperty ? env.memoryProperty(where(bean), "visibility") : null;
          if (known === null || String(known) !== visibility) {
            add("warning", "SRC-PASSWORD-VISIBILITY", bean, "The variable " + where(bean) + " carries a password: " + C8O.authoringHints.MASK);
          }
        }
      }

      // references
      var sourceTransaction = bean.props.sourceTransaction;
      if (sourceTransaction && /^steps\./.test(bean.cls)) {
        var transaction = unquote(String(sourceTransaction.value).trim());
        if (transaction.length && resolve(transaction, "transaction") === false) {
          referenceIssue(bean, sourceTransaction, "sourceTransaction", where(bean) + " calls the transaction " + transaction + ", which does not exist: the reload keeps the step, which fails at run time.");
        }
      }
      var sourceSequence = bean.props.sourceSequence;
      if (sourceSequence && /^steps\./.test(bean.cls)) {
        var called = unquote(String(sourceSequence.value).trim());
        if (called.length && resolve(called, "sequence") === false) {
          referenceIssue(bean, sourceSequence, "sourceSequence", where(bean) + " calls the sequence " + called + ", which does not exist: the reload keeps the step, which fails at run time.");
        }
      }
      // a variable of a call that its HTTP transaction does not have: the transaction builds its URL and its request from
      // its own variables only, so the value of the call fills none of them (e8-8, 07/12: step variable numero,
      // transaction variable id, the subDir /{id} left unresolved, a NullPointerException in the log and an empty
      // answer). An HTTP transaction of this project only: a SqlTransaction reads any {x} of its query from the values
      // it receives, a sequence puts them all in its scope, where its steps find them; an engine parameter (__header_...,
      // __GET_...) is not a variable either. Only what the edit brings: the loaded step calling the same transaction with
      // this variable, and the loaded transaction without it, is an old mismatch, not reported (245 in 83 local
      // projects, some read from the scope by a transaction handler)
      if (sourceTransaction && /^steps\./.test(bean.cls) && loadedProject) {
        var callee = unquote(String(sourceTransaction.value).trim());
        var expected = httpTransactionVariables(callee);
        if (expected) {
          bean.children.forEach(function (child) {
            if (/^variables\.Step/.test(child.cls) && child.name.indexOf("__") !== 0 && expected.indexOf(child.name) === -1 &&
                !(env.memoryProperty(where(bean), "sourceTransaction") === callee && env.memoryProperty(where(child), "name") !== null &&
                  env.memoryProperty(callee + "." + child.name, "name") === null)) {
              add("warning", "SRC-UNKNOWN-STEP-VARIABLE", child, where(bean) + " passes " + child.name + " to the transaction " + callee + ", which has no variable of that name: " +
                "the transaction builds its URL and request from its own variables (" + (expected.length ? expected.join(", ") : "none") + "), and this value fills none of them. " +
                "Name the step variable after the variable it fills.");
            }
          });
        }
      }
      // the sequence a page action calls: beanData {"ionBean":"CallSequenceAction","requestable":"plain:<project>.<sequence>"}
      var beanData = bean.props.beanData;
      if (beanData && /\.UIDynamicAction$/.test(bean.cls)) {
        var target = callTarget(flowScalar(beanData));
        if (target && resolve(target, "sequence") === false) {
          var runtime = target.replace(/(^|\.)(?:sq|cn|tr):/g, "$1");
          referenceIssue(bean, beanData, "beanData", where(bean) + " calls the sequence " + target + ", which does not exist: the page builds, and the call fails in the app." +
            (runtime !== target ? " The app calls a sequence by its name: write " + runtime + ", not the QName of the Studio." : ""),
            function (loaded) { return callTarget(loaded) === target; });
        }
      }
      if (sequence && /^steps\./.test(bean.cls)) {
        Object.keys(bean.props).forEach(function (name) {
          var prop = bean.props[name];
          for (var s = 0; s < prop.sub.length; s++) {
            var first = VALUE_LINE.exec(prop.sub[s]);
            if (first === null || !STEP_PRIORITY.test(unquote(first[2].trim()))) {
              continue;
            }
            // the xpath: the next ↑value of the same XMLVector (its java.lang.String line between them)
            var next = null;
            for (var t = s + 1; t < prop.sub.length && t <= s + 3 && next === null; t++) {
              var candidate = VALUE_LINE.exec(prop.sub[t]);
              if (candidate !== null && candidate[1] === first[1]) {
                next = candidate;
              }
            }
            if (next === null) {
              continue;
            }
            var xpath = unquote(next[2].trim());
            if (!/^[./]/.test(xpath)) {
              continue;
            }
            var priority = unquote(first[2].trim());
            if (!stepsOf(sequence)[priority]) {
              add("error", "SRC-BROKEN-SOURCE", { file: prop.file, line: prop.line + 1 + s, text: prop.sub[s] },
                "'" + name + "' of " + where(bean) + " reads the step of priority " + priority + ", which is not a step of the sequence " + sequence.name +
                ": the source is broken after the reload. A source names a step by its priority (the number after the class of its key).");
            }
          }
        });
      }

      // the children: names unique per kind among siblings, priorities unique in a sequence or among siblings
      var names = {};
      var childSequence = sequence || (isSequence(bean) ? bean : null);
      bean.children.forEach(function (child) {
        var group = packageOf(child.cls) + "\u0000" + child.name;
        if (Object.prototype.hasOwnProperty.call(names, group)) {
          var first = names[group];
          add("error", "SRC-DUPLICATE-NAME", child, "the name " + child.name + " is used twice under " + where(bean) + " (first at " + first.file + ":" + first.line +
            "): the reload renames the second one " + child.name + "1 without an error.");
        } else {
          names[group] = child;
        }
        if (child.priority != null) {
          // the steps of a sequence: a step source names its step by priority; other objects: among their siblings,
          // a warning (the engine orders them, test cases copied with their priority are common)
          var isStep = /^steps\./.test(child.cls) && childSequence !== null;
          var seen = priorityScope(isStep ? childSequence : bean);
          if (Object.prototype.hasOwnProperty.call(seen, child.priority)) {
            var before = seen[child.priority];
            add(isStep ? "error" : "warning", "SRC-DUPLICATE-PRIORITY", child, "the priority " + child.priority + " of " + where(child) + " is already the one of " + where(before) +
              " (" + before.file + ":" + before.line + ")" + (isStep ? ": a step source naming this priority is ambiguous. Give it another number." : ": their order is ambiguous."));
          } else {
            seen[child.priority] = child;
          }
        }
        visit(child, childSequence);
      });
    };
    visit(project, null);

    // a new sequence that answers nothing: it runs without an error and the agent finds out from an empty answer (e5-2,
    // 07/12). A warning only, and only for a sequence the loaded project does not have yet: a redirect, a sub-sequence
    // that fills the context or a binary answer is silent on purpose (112 of the sequences of 276 local projects). A
    // step writes to the answer when its output is true: written in the file, or its class default
    // (database_objects_default.xml)
    var descendants = function (bean, test, out) {
      bean.children.forEach(function (child) {
        if (test(child)) {
          out.push(child);
        }
        descendants(child, test, out);
      });
      return out;
    };
    var flag = function (bean, name) {
      return bean.props[name] ? unquote(String(bean.props[name].value).trim()) : null;
    };
    var outputs = function (step) {
      if (flag(step, "output") !== null) {
        return flag(step, "output") === "true";
      }
      var info = env && env.classInfo ? env.classInfo(step.cls) : null;
      return info && info.defaults && info.defaults.output !== undefined ? info.defaults.output === "true" : null;
    };
    // the steps that run: a disabled step, and all it holds, run nothing
    var enabledSteps = function (bean, out) {
      bean.children.forEach(function (child) {
        if (/^steps\./.test(String(child.cls)) && flag(child, "isEnabled") !== "false") {
          out.push(child);
          enabledSteps(child, out);
        }
      });
      return out;
    };
    descendants(project, isSequence, []).forEach(function (sequence) {
      if (!loadedProject || env.memoryProperty(where(sequence), "name") !== null) {
        return;
      }
      var steps = enabledSteps(sequence, []);
      var known = steps.map(outputs);
      if (steps.length && known.indexOf(null) === -1 && known.indexOf(true) === -1) {
        add("warning", "SRC-SILENT-SEQUENCE", sequence, "The sequence " + where(sequence) + " answers nothing: none of its steps writes to the response " +
          "(a call writes nothing by itself, nor a JavaScript step unless its code writes the output document). If it should return a value, write it with an output step (JsonToXmlStep, JsonFieldStep...) " +
          "or set output: true on the call whose answer it returns.");
      }
    });

    // the URL of an HTTP transaction joins the root path of its connector and its sub path, a value left out being its
    // class default (baseDir "/"): a root path that ends with / and a sub path that starts with / keep both, and a path
    // that starts with // goes elsewhere over HTTPS (js/http_path.js, included by js/databaseobject.js). A warning, for
    // what the edit brings only: a connector or a transaction the loaded project does not have, a root path or a sub
    // path that differs from the loaded one. A value with a symbol is left out: the engine holds it resolved, the file
    // does not
    var valueOf = function (bean, name) {
      if (flag(bean, name) !== null) {
        return flag(bean, name).indexOf("${") === -1 ? flag(bean, name) : null;
      }
      var info = env && env.classInfo ? env.classInfo(bean.cls) : null;
      return info && info.defaults && info.defaults[name] !== undefined ? info.defaults[name] : null;
    };
    Object.keys(connectors).forEach(function (name) {
      var connector = connectors[name];
      if (!C8O.httpPath.CONNECTOR.test(connector.cls) || !loadedProject) {
        return;
      }
      var baseDir = valueOf(connector, "baseDir");
      connector.children.forEach(function (transaction) {
        var subDir = C8O.httpPath.TRANSACTION.test(transaction.cls) ? valueOf(transaction, "subDir") : null;
        var message = baseDir !== null && subDir !== null ? C8O.httpPath.doubleSlash(where(connector), baseDir, subDir) : null;
        if (message !== null && (env.memoryProperty(where(connector), "baseDir") !== baseDir || env.memoryProperty(where(transaction), "subDir") !== subDir)) {
          add("warning", "SRC-DOUBLE-SLASH", transaction.props.subDir || transaction, where(transaction) + ": " + message);
        }
      });
    });

    // the files: a 🗏 reference to a missing file (js/yaml_line_check.js names it too), a .yaml file nothing references
    parsed.missing.forEach(function (m) {
      add("error", "SRC-MISSING-FILE", m, "the file " + m.path + " does not exist: the reload fails and unloads the project.");
    });
    if (env && env.yamlFiles) {
      env.yamlFiles().forEach(function (relative) {
        if (!parsed.referenced[relative]) {
          issues.push({ severity: "warning", rule: "SRC-ORPHAN-FILE", file: relative, line: 1,
            message: "no 🗏 reference to " + relative + ": the reload ignores this file. Reference it from its parent bean, or remove it.", text: "" });
        }
      });
    }
    return issues;
  };

  // SHA-256 of each source file of the project (c8oProject.yaml, _c8oProject/**, js/**): {relativePath: hex}.
  api.fingerprints = function (projectDir) {
    var File = Packages.java.io.File;
    var Files = Packages.java.nio.file.Files;
    var MessageDigest = Packages.java.security.MessageDigest;
    var dir = new File(String(projectDir));
    var result = {};
    var hash = function (file, relative) {
      var digest = MessageDigest.getInstance("SHA-256").digest(Files.readAllBytes(file.toPath()));
      var hex = "";
      for (var b = 0; b < digest.length; b++) {
        hex += (((digest[b] & 0xff) | 0x100).toString(16)).substring(1);
      }
      result[relative] = hex;
    };
    var walk = function (folder, relative) {
      var children = folder.listFiles();
      for (var c = 0; children != null && c < children.length; c++) {
        var child = children[c];
        var name = String(child.getName());
        if (Files.isSymbolicLink(child.toPath())) {
          continue;
        }
        if (child.isDirectory()) {
          walk(child, relative + name + "/");
        } else if (child.isFile()) {
          hash(child, relative + name);
        }
      }
    };
    var root = new File(dir, "c8oProject.yaml");
    if (root.isFile()) {
      hash(root, "c8oProject.yaml");
    }
    ["_c8oProject", "js"].forEach(function (sub) {
      var folder = new File(dir, sub);
      if (folder.isDirectory() && !Files.isSymbolicLink(folder.toPath())) {
        walk(folder, sub + "/");
      }
    });
    return result;
  };

  // The files that differ between two fingerprints: {changed, added, removed}, each sorted.
  api.compare = function (before, after) {
    var out = { changed: [], added: [], removed: [] };
    before = before || {};
    Object.keys(after).forEach(function (k) {
      if (!Object.prototype.hasOwnProperty.call(before, k)) {
        out.added.push(k);
      } else if (before[k] !== after[k]) {
        out.changed.push(k);
      }
    });
    Object.keys(before).forEach(function (k) {
      if (!Object.prototype.hasOwnProperty.call(after, k)) {
        out.removed.push(k);
      }
    });
    out.changed.sort();
    out.added.sort();
    out.removed.sort();
    return out;
  };

  // The engine's knowledge, for check(): the default values of the beans (the classes and properties the reload
  // knows, BeansDefaultValues) and the parents of the palette (dbo_explorer, DatabaseObjectsManager.checkParent).
  // The UI components of NGX and mobile pages are not judged here (their rules need the instances).
  api.engineEnv = function (projectDir) {
    var Class = Packages.java.lang.Class;
    var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
    var XMLUtils = Packages.com.twinsoft.convertigo.engine.util.XMLUtils;
    var File = Packages.java.io.File;
    var classes = null;
    var loadDefaults = function () {
      classes = {};
      var stream = Class.forName("com.twinsoft.convertigo.beans.BeansDefaultValues").getResourceAsStream("/com/twinsoft/convertigo/beans/database_objects_default.xml");
      try {
        var document = XMLUtils.getDefaultDocumentBuilder().parse(stream);
        var beans = document.getDocumentElement().getChildNodes();
        for (var i = 0; i < beans.getLength(); i++) {
          var bean = beans.item(i);
          if (bean.getNodeType() !== 1 || !bean.hasAttribute("classname")) {
            continue;
          }
          var cls = String(bean.getAttribute("classname")).replace(/^com\.twinsoft\.convertigo\.beans\./, "");
          var info = classes[cls] || (classes[cls] = { props: {} });
          var parts = bean.getChildNodes();
          for (var p = 0; p < parts.getLength(); p++) {
            var part = parts.item(p);
            if (part.getNodeType() !== 1) {
              continue;
            }
            if (String(part.getTagName()) === "property") {
              var valueElement = null;
              var values = part.getChildNodes();
              for (var v = 0; v < values.getLength() && valueElement === null; v++) {
                if (values.item(v).getNodeType() === 1) {
                  valueElement = values.item(v);
                }
              }
              info.props[String(part.getAttribute("name"))] = valueElement === null ? "" : String(valueElement.getTagName());
              // the default value of a simple property (output of a step: a sequence that answers nothing)
              if (valueElement !== null && valueElement.hasAttribute("value")) {
                (info.defaults || (info.defaults = {}))[String(part.getAttribute("name"))] = String(valueElement.getAttribute("value"));
              }
            } else {
              info.props[String(part.getTagName())] = "element";
            }
          }
        }
      } finally {
        stream.close();
      }
    };
    var palette = null;
    var loadPalette = function () {
      palette = [];
      var manager = Engine.theApp.getDboExplorerManager();
      var groups = manager.getGroups();
      for (var g = 0; g < groups.size(); g++) {
        var categories = groups.get(g).getCategories();
        for (var c = 0; c < categories.size(); c++) {
          var beansCategories = categories.get(c).getBeans();
          for (var b = 0; b < beansCategories.size(); b++) {
            var beans = beansCategories.get(b).getBeans();
            for (var k = 0; k < beans.size(); k++) {
              try {
                palette.push({ bean: beans.get(k), cls: Class.forName(beans.get(k).getClassName()) });
              } catch (_unknownPaletteClass) {
                // a palette entry of a class this engine does not ship
              }
            }
          }
        }
      }
    };
    var classOf = function (cls) {
      try {
        return Class.forName("com.twinsoft.convertigo.beans." + cls);
      } catch (_unknown) {
        return null;
      }
    };
    return {
      classInfo: function (cls) {
        if (classes === null) {
          loadDefaults();
        }
        return Object.prototype.hasOwnProperty.call(classes, cls) ? classes[cls] : null;
      },
      accepts: function (parentCls, childCls) {
        if (/^(ngx|mobile)\.components\./.test(String(childCls)) || /^(ngx|mobile)\.components\./.test(String(parentCls))) {
          return null;
        }
        var parentClass = classOf(parentCls);
        var childClass = classOf(childCls);
        if (parentClass === null || childClass === null) {
          return null;
        }
        if (palette === null) {
          try {
            loadPalette();
          } catch (_noPalette) {
            palette = [];
          }
        }
        var candidates = 0;
        for (var i = 0; i < palette.length; i++) {
          if (!childClass.isAssignableFrom(palette[i].cls)) {
            continue;
          }
          candidates++;
          if (Packages.com.twinsoft.convertigo.engine.DatabaseObjectsManager.checkParent(parentClass, palette[i].bean)) {
            return true;
          }
        }
        return candidates ? false : null;
      },
      // a property of an object of a loaded project, by its QName (null when the project is not loaded or has no
      // such object): never loads a project
      memoryProperty: function (qname, propName) {
        try {
          var parts = String(qname).split(".");
          var dbo = C8O.dbo && C8O.dbo.getCachedProject ? C8O.dbo.getCachedProject(parts[0]) : null;
          for (var i = 1; i < parts.length && dbo != null; i++) {
            dbo = dbo.getDatabaseObjectChild(parts[i]);
          }
          if (dbo == null) {
            return null;
          }
          var getter = "get" + propName.charAt(0).toUpperCase() + propName.substring(1);
          var value = typeof dbo[getter] === "function" ? dbo[getter]() : null;
          if (value == null) {
            // a getter of another name: getTextSmartType reads textValue
            var descriptors = Packages.com.twinsoft.convertigo.engine.util.CachedIntrospector.getBeanInfo(dbo.getClass()).getPropertyDescriptors();
            for (var d = 0; d < descriptors.length; d++) {
              if (String(descriptors[d].getName()) === String(propName) && descriptors[d].getReadMethod() != null) {
                value = descriptors[d].getReadMethod().invoke(dbo);
                break;
              }
            }
          }
          // a MobileSmartSourceType as its YAML line writes it (its toString is a label)
          if (value != null && typeof value.getSmartValue === "function" && typeof value.getMode === "function") {
            return String(value.getMode().name()).toLowerCase() + ":" + String(value.getSmartValue());
          }
          return value == null ? null : String(value);
        } catch (_noObject) {
          return null;
        }
      },
      requestableExists: function (qname) {
        var parts = String(qname).split(".");
        try {
          var other = Engine.theApp.databaseObjectsManager.getOriginalProjectByName(parts[0]);
          if (other == null) {
            return null;
          }
          if (parts.length === 2) {
            return other.getSequenceByName(parts[1]) != null;
          }
          if (parts.length === 3) {
            var connector = other.getConnectorByName(parts[1]);
            return connector != null && connector.getTransactionByName(parts[2]) != null;
          }
        } catch (_notFound) {
          return false;
        }
        return null;
      },
      yamlFiles: function () {
        var out = [];
        var walk = function (folder, relative) {
          var children = folder.listFiles();
          for (var c = 0; children != null && c < children.length; c++) {
            var name = String(children[c].getName());
            if (children[c].isDirectory()) {
              walk(children[c], relative + name + "/");
            } else if (/\.yaml$/.test(name)) {
              out.push(relative + name);
            }
          }
        };
        var sources = new File(new File(String(projectDir)), "_c8oProject");
        if (sources.isDirectory()) {
          walk(sources, "_c8oProject/");
        }
        out.sort();
        return out;
      }
    };
  };

  api.readFileFrom = function (projectDir) {
    var File = Packages.java.io.File;
    var Files = Packages.java.nio.file.Files;
    var dir = new File(String(projectDir));
    var canonicalDir = String(dir.getCanonicalPath());
    return function (relative) {
      var file = new File(dir, String(relative));
      // confined to the project folder, no symbolic link
      if (String(file.getCanonicalPath()).indexOf(canonicalDir + File.separator) !== 0 || !file.isFile() || Files.isSymbolicLink(file.toPath())) {
        return null;
      }
      return String(new java.lang.String(Files.readAllBytes(file.toPath()), "UTF-8"));
    };
  };

  // A project folder the Studio does not know, such as one an agent wrote from nothing: the Studio reloads only the
  // projects of its explorer (getProjectRootObject is null for this one, and its reload fails on a null pointer). A new
  // project starts from a marketplace template (marketplace-import), which the Studio declares and loads.
  api.isBuilderTemplate = function (name) {
    return /^mobilebuilder_tpl_/.test(String(name));
  };

  api.unknownToStudio = function (name) {
    var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
    return Engine.isStudioMode() && !Engine.theApp.databaseObjectsManager.getStudioProjects().getProjects(false).containsKey(name);
  };

  // The whole tool: {project, status, reloaded, changed, errors, warnings, message, checkMs, reloadMs}.
  // status: unsupported (standard YAML format), unchanged (nothing to do), checked (dryRun, no error), invalid (errors, nothing reloaded), unsaved (the
  // project has changes in memory not saved, nothing reloaded, force drops them), reloaded, failed (the reload failed:
  // the project may be unloaded, the errors say what the engine answered), missing (no such project folder), notInStudio
  // (a folder the Studio does not know: nothing loaded, the project starts from a marketplace template), template (a
  // Mobile Builder template folder, mobilebuilder_tpl_*: nothing checked or loaded).
  api.run = function (projectName, options) {
    options = options || {};
    var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
    var System = Packages.java.lang.System;
    var started = System.currentTimeMillis();
    var name = String(projectName == null ? "" : projectName).trim();
    var out = { project: name, status: "", reloaded: false, changed: { changed: [], added: [], removed: [] }, errors: [], warnings: [], message: "", checkMs: 0, reloadMs: 0 };
    var projectDir = new Packages.java.io.File(String(Engine.projectDir(name)));
    if (!name.length || !new Packages.java.io.File(projectDir, "c8oProject.yaml").isFile()) {
      out.status = "missing";
      out.message = "No project folder with a c8oProject.yaml for '" + name + "' (project-list gives the names).";
      return out;
    }
    // the folders of the Mobile Builder templates (mobilebuilder_tpl_*) are in the workspace and look like projects, but
    // the Studio only copies them to build NGX apps: a sync of one never loads (04/12, the reload waits for a tree that
    // never comes and holds the engine). A new project starts from a marketplace template, never in this folder.
    if (api.isBuilderTemplate(name)) {
      out.status = "template";
      out.message = "'" + name + "' is a template the Mobile Builder copies to build NGX apps, not a project to edit: nothing was checked or loaded. " +
        "If your project exists already, work in its own folder; a new project starts from a marketplace template (marketplace-import with importedProjectName; an NGX app: template_ngxBuilderIonic), whose files you then edit.";
      return out;
    }
    var firstLine = String(api.readFileFrom(projectDir)("c8oProject.yaml") || "").split(/\r\n|\r|\n/)[0];
    if (firstLine.charAt(0) !== "↑" && firstLine.charAt(0) !== "↓") {
      out.status = "unsupported";
      out.message = "'" + name + "' is in the standard YAML format of Convertigo 8.5, which project-source-sync does not read yet: use project-reload.";
      return out;
    }
    var state = options.state || null;
    var previous = state ? state.get(name) : null;
    var prints = api.fingerprints(projectDir);
    out.changed = api.compare(previous ? previous.prints : null, prints);
    var identity = C8O.dbo && C8O.dbo.getCachedProjectIdentity ? Number(C8O.dbo.getCachedProjectIdentity(name)) : 0;
    var cached = C8O.dbo && C8O.dbo.getCachedProject ? C8O.dbo.getCachedProject(name) : null;
    var unsaved = cached != null && cached.hasChanged === true;
    var nothingChanged = previous && !out.changed.changed.length && !out.changed.added.length && !out.changed.removed.length;
    if (nothingChanged && !unsaved && identity !== 0 && identity === previous.identity && options.force !== true) {
      out.status = "unchanged";
      out.message = "No file changed since the last project-source-sync, and the project in memory is the one it loaded: nothing to do.";
      out.checkMs = Number(System.currentTimeMillis() - started);
      return out;
    }
    var errors = [];
    if (C8O.yamlLineCheck) {
      C8O.yamlLineCheck.checkProject(String(projectDir)).forEach(function (e) {
        errors.push({ severity: "error", rule: "SRC-LINE", file: e.file, line: e.line, message: e.message, text: e.text });
      });
    }
    var parsed = api.parseProject(api.readFileFrom(projectDir));
    var issues = api.check(parsed, options.env || api.engineEnv(projectDir));
    issues.forEach(function (issue) {
      // the line grammar already names a missing 🗏 file
      if (issue.rule === "SRC-MISSING-FILE" && errors.some(function (e) { return e.file === issue.file && e.line === issue.line; })) {
        return;
      }
      (issue.severity === "error" ? errors : out.warnings).push(issue);
    });
    out.errors = errors.slice(0, api.MAX_ISSUES);
    out.warnings = out.warnings.slice(0, api.MAX_ISSUES);
    out.errorCount = errors.length;
    out.checkMs = Number(System.currentTimeMillis() - started);
    if (errors.length) {
      out.status = "invalid";
      out.message = errors.length + " error(s) in the files (each with its file:line): fix them, then call project-source-sync again. Nothing was reloaded: the project stays as it was.";
      return out;
    }
    if (options.dryRun === true) {
      out.status = "checked";
      out.message = "The files pass the check" + (out.warnings.length ? " (" + out.warnings.length + " warning(s))" : "") + "; dryRun: nothing reloaded.";
      return out;
    }
    if (unsaved && options.force !== true) {
      out.status = "unsaved";
      out.message = "The project has changes in memory not saved to its files (made by a tool or in the Studio): a reload would drop them. Save them first (project-save), or call again with force=true to let the files win.";
      return out;
    }
    if (cached == null && api.unknownToStudio(name)) {
      out.status = "notInStudio";
      out.message = "'" + name + "' is not a project of this Studio: nothing was loaded. A new project starts from a marketplace template " +
        "(marketplace-import with importedProjectName; an NGX app: template_ngxBuilderIonic), whose files you then edit.";
      return out;
    }
    var reloadStarted = System.currentTimeMillis();
    var reloadErrors = [];
    var result = C8O.dbo.reloadProject(name, reloadErrors);
    out.reloadMs = Number(System.currentTimeMillis() - reloadStarted);
    // the admin service answers "reloaded" for a project the import unloaded: the project itself says
    var loaded = false;
    try {
      loaded = C8O.dbo.getCachedProject(name) != null;
    } catch (_notLoaded) {
      loaded = false;
    }
    if (result.reloaded !== true || !loaded) {
      out.status = "failed";
      out.errors = reloadErrors.map(function (e) { return { severity: "error", rule: "SRC-RELOAD", file: "", line: 0, message: String(e.message), text: "" }; });
      out.message = "The check passed but the reload failed" + (loaded ? "" : " and the project is not loaded") + ": " + (result.message || "see errors") +
        ". Report it: the check missed a fault the engine refuses (log-view gives the engine's cause).";
      return out;
    }
    out.status = "reloaded";
    out.reloaded = true;
    out.message = (result.message ? result.message + " " : "") + "The files are the project in memory.";
    if (state) {
      state.put(name, { prints: prints, identity: C8O.dbo.getCachedProjectIdentity ? Number(C8O.dbo.getCachedProjectIdentity(name)) : 0 });
    }
    return out;
  };

  // The state of the last sync of each project, kept in the servlet context (lost at an engine restart: the next sync
  // then checks everything, which is the same answer).
  api.servletState = function (context) {
    var servletContext = null;
    try {
      servletContext = context.httpServletRequest.getServletContext();
    } catch (_noRequest) {
      servletContext = null;
    }
    var memory = {};
    return {
      get: function (name) {
        if (servletContext == null) {
          return memory[name] || null;
        }
        var stored = servletContext.getAttribute(api.STATE_ATTRIBUTE + name);
        return stored == null ? null : JSON.parse(String(stored));
      },
      put: function (name, value) {
        if (servletContext == null) {
          memory[name] = value;
        } else {
          servletContext.setAttribute(api.STATE_ATTRIBUTE + name, JSON.stringify(value));
        }
      }
    };
  };

  return api;
})();

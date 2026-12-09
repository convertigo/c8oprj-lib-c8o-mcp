/*
 * The names of No Code Studio's screens, menus and buttons in its five languages, for the answers of the No Code tools
 * (usage feedback M44, 09/12: nocode-form-version-create named the menu "Version history" to a French user, whose
 * Studio shows « Historique des versions », and the agent repeated the English name).
 *
 * An answer that names an element of the Studio names it in English and adds uiLabels: {"<English name>": {fr, es, it,
 * "zh-CN"}}, the labels No Code Studio shows in each language. They are read from the translation files of the C8Oforms
 * of this server (DisplayObjects/mobile/assets/i18n/<language>.json, the files the Studio itself loads), never written
 * here: ELEMENTS only says which key of those files each element shows, and its English label for a C8Oforms whose files
 * cannot be read. The labels read are kept in the server store until a file changes (one read per file and change).
 */

if (typeof C8O === "undefined") {
  var C8O = {};
}

C8O.nocodeUiLabels = C8O.nocodeUiLabels || {};

(function (api) {
  var CACHE_KEY = "lib_ConvertigoMCP.nocodeUiLabels";
  var PROJECT = "C8Oforms";
  // The languages of No Code Studio (C8Oforms i18n), English first: the name the answers use.
  api.LANGUAGES = ["en", "fr", "es", "it", "zh-CN"];

  // The elements the No Code tools name: the key of the C8Oforms translation files their label comes from, and the
  // English label of those files (C8Oforms NGX, 2.4) for a server whose files cannot be read.
  api.ELEMENTS = {
    // the editor: a click on the name of the application opens its menu
    versionHistory: { key: "version_history", en: "Version history" },
    createVersion: { key: "history_create_version", en: "Create a version" },
    // the dialog that says who may open a published application (page ManageAccessRights)
    shareApplication: { key: "shareapp_modal_title", en: "Share the application" },
    // the side menu: the home of the no-code database, the workflows, the Administration section and its page of groups
    homeDatabase: { key: "Home_db", en: "Home (Database)" },
    workflows: { key: "menu_title_workflows", en: "Workflows" },
    newRequest: { key: "workflows_tab_new", en: "New request" },
    inbox: { key: "workflows_tab_inbox", en: "Inbox" },
    administration: { key: "menu_admin_dashboard", en: "Administration" },
    groups: { key: "Groups", en: "Groups" },
    groupManagement: { key: "admingroup_title", en: "Group management" },
    createGroup: { key: "admingroup_button_addgroup", en: "Create a group" },
    addToGroup: { key: "group_action_addmovetogrouptext", en: "Add to a group" }
  };

  function trimmed(value) {
    return value == null ? "" : String(value).trim();
  }

  function own(object, key) {
    return object != null && Object.prototype.hasOwnProperty.call(object, key);
  }

  // The English label of an element, as the answers write it.
  api.name = function (id) {
    return own(api.ELEMENTS, id) ? api.ELEMENTS[id].en : String(id);
  };

  // "Administration → Groups": a path of elements, in English.
  api.path = function (ids) {
    return (ids || []).map(api.name).join(" → ");
  };

  // labels: {language: {key: text}} as read. The labels of the elements ids, by English name, in the languages other
  // than English that have one; an element whose English label is unknown in every language is left out.
  api.build = function (ids, labels) {
    var out = {};
    (ids || []).forEach(function (id) {
      if (!own(api.ELEMENTS, id)) {
        return;
      }
      var element = api.ELEMENTS[id];
      var english = trimmed(labels && labels.en && labels.en[element.key]) || element.en;
      var names = {};
      api.LANGUAGES.forEach(function (language) {
        if (language === "en") {
          return;
        }
        var text = trimmed(labels && labels[language] && labels[language][element.key]);
        if (text.length && text !== english) {
          names[language] = text;
        }
      });
      if (Object.keys(names).length) {
        out[english] = names;
      }
    });
    return out;
  };

  // host: { files() -> {language: {path, stamp}} or null, read(language) -> {key: text} (the keys of ELEMENTS),
  // store() -> {get, set} or null }. The labels of the five languages, from the store while no file changed.
  api.read = function (host) {
    var files = null;
    try {
      files = host.files();
    } catch (_noFiles) {
      files = null;
    }
    if (!files) {
      return {};
    }
    var store = null;
    try {
      store = host.store();
    } catch (_noStore) {
      store = null;
    }
    var cached = null;
    if (store) {
      try {
        cached = JSON.parse(String(store.get(CACHE_KEY) || "null"));
      } catch (_unreadable) {
        cached = null;
      }
    }
    var labels = {};
    var stamps = {};
    var changed = false;
    api.LANGUAGES.forEach(function (language) {
      var file = files[language];
      if (!file) {
        return;
      }
      var stamp = String(file.stamp);
      if (cached && cached.stamps && cached.stamps[language] === stamp && cached.labels && cached.labels[language]) {
        labels[language] = cached.labels[language];
      } else {
        try {
          labels[language] = host.read(language) || {};
        } catch (_unread) {
          labels[language] = {};
        }
        changed = true;
      }
      stamps[language] = stamp;
    });
    if (store && changed) {
      try {
        store.set(CACHE_KEY, JSON.stringify({ stamps: stamps, labels: labels }));
      } catch (_noCache) {}
    }
    return labels;
  };

  // The translation files of the C8Oforms of this engine, read with Jettison (a Java parser: a file is about 600 kB).
  api.javaHost = function (project) {
    var name = trimmed(project) || PROJECT;
    var keys = {};
    Object.keys(api.ELEMENTS).forEach(function (id) {
      keys[api.ELEMENTS[id].key] = true;
    });
    function directory() {
      var dir = Packages.com.twinsoft.convertigo.engine.Engine.projectDir(name);
      return new java.io.File(dir, "DisplayObjects/mobile/assets/i18n");
    }
    return {
      files: function () {
        var dir = directory();
        var out = {};
        var found = false;
        api.LANGUAGES.forEach(function (language) {
          var file = new java.io.File(dir, language + ".json");
          if (file.isFile()) {
            out[language] = { path: String(file.getPath()), stamp: String(file.lastModified()) + ":" + String(file.length()) };
            found = true;
          }
        });
        return found ? out : null;
      },
      read: function (language) {
        var file = new java.io.File(directory(), language + ".json");
        var text = Packages.org.apache.commons.io.FileUtils.readFileToString(file, "UTF-8");
        var json = new Packages.org.codehaus.jettison.json.JSONObject(text);
        var out = {};
        Object.keys(keys).forEach(function (key) {
          if (json.has(key)) {
            var value = json.opt(key);
            if (value != null && !(value instanceof Packages.org.codehaus.jettison.json.JSONObject)) {
              out[key] = String(value);
            }
          }
        });
        return out;
      },
      store: function () {
        return typeof context !== "undefined" && context && context.server ? context.server : null;
      }
    };
  };

  // The labels of the elements ids for an answer: {"<English name>": {fr, es, it, "zh-CN"}}. Never fails: without the
  // files of C8Oforms, {} (the answer keeps the English names).
  api.of = function (ids, host) {
    try {
      return api.build(ids, api.read(host || api.javaHost()));
    } catch (_noLabels) {
      return {};
    }
  };

  // Adds uiLabels to an answer that names the elements ids, when there are labels to add (merged with those it has).
  api.add = function (answer, ids, host) {
    var labels = api.of(ids, host);
    if (answer && typeof answer === "object" && Object.keys(labels).length) {
      var merged = answer.uiLabels && typeof answer.uiLabels === "object" ? answer.uiLabels : {};
      Object.keys(labels).forEach(function (name) { merged[name] = labels[name]; });
      answer.uiLabels = merged;
    }
    return answer;
  };
})(C8O.nocodeUiLabels);

// For the No Code modules: the answer with the labels of the elements it names, or as it is when they cannot be read
// (a test without the engine, a C8Oforms without translation files).
C8O.nocodeUiLabels.withLabels = function (answer, ids) {
  try {
    return C8O.nocodeUiLabels.add(answer, ids);
  } catch (_noLabels) {
    return answer;
  }
};

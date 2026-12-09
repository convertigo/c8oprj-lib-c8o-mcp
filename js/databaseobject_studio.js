if (typeof C8O === "undefined") {
  var C8O = {};
}

C8O.dbo = C8O.dbo || {};

// One JVM-wide lock for the project writes of the MCP (every batch: tree-apply, batch-call, generators, upsert-crud,
// marketplace), its deletes, renames and moves, and the Project Explorer reloads it asks. An agent ran four deletes in
// parallel: their reloads overlapped and failed with a NullPointerException in copyDatabaseObject, the Studio opened
// modal error dialogs, and every engine request waited for the UI thread until someone clicked them (usage tests
// 29/10). Two tree-apply calls in parallel under one NGX directive left its children list broken (30/10).
// - Reentrant: a batch that moves an object or refreshes the tree takes it again in the same thread.
// - Bounded: a call waits STUDIO_LOCK_WAIT_MS at most, then fails without changing anything, and names the write that
//   holds it (a Studio dialog that blocks a refresh holds it too), instead of hanging past the client's timeout.
// - JVM-wide, not per project: two Studios are two JVMs and never wait on each other; in one Studio a batch can write
//   into several projects and the Project Explorer is one tree, so locks per project could cross and are not safe.
// The ReentrantLock lives in the map the engine shares between projects, created once under an interned monitor.
var STUDIO_LOCK_KEY = "lib_ConvertigoMCP.studioTree";
var STUDIO_LOCK_WAIT_MS = 30000;

C8O.dbo.studioLockStore = function () {
  return Packages.com.twinsoft.convertigo.engine.Engine.theApp.getShareServerMap();
};

C8O.dbo.studioLock = function () {
  var store = C8O.dbo.studioLockStore();
  var lock = store.get(STUDIO_LOCK_KEY);
  if (lock == null) {
    lock = new Packages.org.mozilla.javascript.Synchronizer(function () {
      var existing = store.get(STUDIO_LOCK_KEY);
      if (existing == null) {
        existing = new java.util.concurrent.locks.ReentrantLock();
        store.set(STUDIO_LOCK_KEY, existing);
      }
      return existing;
    }, new java.lang.String(STUDIO_LOCK_KEY).intern())();
  }
  return lock;
};

C8O.dbo.STUDIO_LOCK_BUSY = "studio_write_in_progress";

// The saves that did not end within SAVE_WAIT_MS (C8O.dbo.saveProject): the thread of each, by project, in the map the
// engine shares between projects. A write of the MCP waits for the save of the projects (withStudioLock) instead of
// changing a project while it is written; a save of the same project waits for it too.
var PENDING_SAVES_KEY = "lib_ConvertigoMCP.pendingSaves";
C8O.dbo.SAVE_WAIT_MS = 20000;

C8O.dbo.pendingSaveStore = function () {
  var store = C8O.dbo.studioLockStore();
  var saves = store.get(PENDING_SAVES_KEY);
  if (saves == null) {
    saves = new Packages.org.mozilla.javascript.Synchronizer(function () {
      var existing = store.get(PENDING_SAVES_KEY);
      if (existing == null) {
        existing = new java.util.concurrent.ConcurrentHashMap();
        store.set(PENDING_SAVES_KEY, existing);
      }
      return existing;
    }, new java.lang.String(PENDING_SAVES_KEY).intern())();
  }
  return saves;
};

C8O.dbo.markPendingSave = function (projectName, thread) {
  var now = Number(java.lang.System.currentTimeMillis());
  var since = now - C8O.dbo.SAVE_WAIT_MS;
  // the save started SAVE_WAIT_MS ago: [its thread, when it started]
  var entry = new java.util.ArrayList();
  entry.add(thread);
  entry.add(java.lang.Long.valueOf(since));
  C8O.dbo.pendingSaveStore().put(String(projectName), entry);
  return { project: String(projectName), runningMs: now - since };
};

// Waits waitMs at most for the save of projectName still running (every project when null). null when none runs (any
// ended one leaves the map), else {project, runningMs} of the one still running.
C8O.dbo.awaitPendingSaves = function (projectName, waitMs) {
  // read only: the map is made by the first save that did not end
  var saves = C8O.dbo.studioLockStore().get(PENDING_SAVES_KEY);
  if (saves == null || saves.isEmpty()) {
    return null;
  }
  var deadline = Number(java.lang.System.currentTimeMillis()) + Math.max(0, Number(waitMs) || 0);
  var names = saves.keySet().toArray();
  for (var i = 0; i < names.length; i++) {
    var name = String(names[i]);
    if (projectName != null && name !== String(projectName)) {
      continue;
    }
    var entry = saves.get(name);
    if (entry == null) {
      continue;
    }
    var thread = entry.get(0);
    try {
      thread.join(Math.max(1, deadline - Number(java.lang.System.currentTimeMillis())));
    } catch (_interrupted) {}
    if (thread.isAlive()) {
      return { project: name, runningMs: Number(java.lang.System.currentTimeMillis()) - Number(entry.get(1)) };
    }
    saves.remove(name, entry);
  }
  return null;
};
C8O.dbo.STUDIO_UI_FROZEN = "studio_ui_frozen";

// Work on the Studio interface thread, bounded (C8O.util.studioUiExec). Once the thread did not answer in a call, the
// next ones of the same call wait STUDIO_UI_RECHECK_MS only: a delete, then its refresh, then its reveal waited the
// full bound each.
var STUDIO_UI_RECHECK_MS = 1500;
C8O.dbo.studioUi = function (fn, options) {
  var opts = {};
  var source = options || {};
  for (var key in source) {
    opts[key] = source[key];
  }
  if (C8O.dbo._studioUiFrozen === true) {
    opts.timeoutMs = Math.min(Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : C8O.util.STUDIO_UI_WAIT_MS, STUDIO_UI_RECHECK_MS);
  }
  if (typeof C8O.util.studioUiExec !== "function") {
    // without js/util.js (a test of this file alone): the work runs at once, as before
    return { ran: true, value: fn() };
  }
  var run = C8O.util.studioUiExec(fn, opts);
  // work that started and is still running (a long reload) is no sign of a frozen thread
  C8O.dbo._studioUiFrozen = run.ran !== true && run.started !== true;
  return run;
};

// The result of a tree refresh, reveal or cleanup the interface thread did not take in time: deferred, with why.
C8O.dbo.studioUiDeferred = function (result, run, effect) {
  result.status = "deferred";
  result.executed = false;
  result.uiBusy = true;
  result.waitedMs = run.waitedMs;
  result.message = run.message + " " + effect;
  return result;
};

// label: what the call writes, named to a call that waits too long ("tree-apply under Shop.Application...").
// options.awaitSaves false: work that writes no project (a Project Explorer refresh) does not wait for a save still
// running; a move saved, left its save running, then waited 30 s per refresh for it (review 27/11).
C8O.dbo.withStudioLock = function (fn, label, options) {
  var awaitSaves = !(options && options.awaitSaves === false);
  var store = C8O.dbo.studioLockStore();
  var lock = C8O.dbo.studioLock();
  var acquired = false;
  var lockAskedAt = Number(java.lang.System.currentTimeMillis());
  // inside a batch-call, the wait stops at the batch's deadline (C8O.util.batchBoundedWait)
  var lockWait = C8O.util && typeof C8O.util.batchBoundedWait === "function" ? C8O.util.batchBoundedWait(STUDIO_LOCK_WAIT_MS) :
    { waitMs: STUDIO_LOCK_WAIT_MS, cut: false };
  try {
    acquired = lock.tryLock(lockWait.waitMs, java.util.concurrent.TimeUnit.MILLISECONDS) === true;
  } catch (_interrupted) {
    acquired = false;
  }
  if (!acquired) {
    var holder = null;
    try {
      holder = JSON.parse(String(store.get(STUDIO_LOCK_KEY + ".holder") || "null"));
    } catch (_unreadableHolder) {}
    var busy = new Error("Another write has held the projects of this Studio for more than " + Math.round(lockWait.waitMs / 1000) +
      " s" + (holder ? " (" + holder.what + ", for " + Math.round((Number(java.lang.System.currentTimeMillis()) - Number(holder.since)) / 1000) + " s)" : "") +
      ": this call waited and changed nothing. Send it again in a moment; if it keeps failing, a Studio dialog may be waiting for an answer." +
      (lockWait.cut ? " (" + C8O.util.BATCH_WAIT_CUT + ".)" : ""));
    busy.code = C8O.dbo.STUDIO_LOCK_BUSY;
    throw busy;
  }
  var outermost = lock.getHoldCount() === 1;
  if (outermost && awaitSaves) {
    // a save that did not end in its call is still writing a project: wait for it in the rest of the lock wait
    var saving = null;
    try {
      saving = C8O.dbo.awaitPendingSaves(null, lockWait.waitMs - (Number(java.lang.System.currentTimeMillis()) - lockAskedAt));
    } catch (_unreadableSaves) {
      saving = null;
    }
    if (saving) {
      lock.unlock();
      var savingBusy = new Error("The save of " + saving.project + " has been running for " + Math.round(saving.runningMs / 1000) +
        " s and has not ended: this call waited and changed nothing. The Studio is slow or held (a dialog waiting for an answer, " +
        "an Engine Log view receiving many lines): look at its window, then send the call again." +
        (lockWait.cut ? " (" + C8O.util.BATCH_WAIT_CUT + ".)" : ""));
      savingBusy.code = C8O.dbo.STUDIO_LOCK_BUSY;
      throw savingBusy;
    }
  }
  if (outermost) {
    store.set(STUDIO_LOCK_KEY + ".holder", JSON.stringify({ what: String(label || "a project write"), since: Number(java.lang.System.currentTimeMillis()) }));
  }
  try {
    return fn();
  } finally {
    if (outermost) {
      store.set(STUDIO_LOCK_KEY + ".holder", null);
    }
    lock.unlock();
  }
};

C8O.dbo.refreshStudioTreeByQName = function (targetQName, errors) {
  try {
    return C8O.dbo.withStudioLock(function () {
      return C8O.dbo._refreshStudioTreeByQName(targetQName, errors);
    }, "a Studio tree refresh of " + targetQName, { awaitSaves: false });
  } catch (busy) {
    if (!busy || busy.code !== C8O.dbo.STUDIO_LOCK_BUSY) {
      throw busy;
    }
    // The write before it is done: only the Project Explorer is not refreshed.
    if (errors && errors.push) {
      errors.push({ name: "__studioRefresh__", message: String(busy.message) });
    }
    return { status: "skipped", message: "Refresh skipped: " + String(busy.message), qname: String(targetQName || ""), refreshed: false, executed: false };
  }
};

C8O.dbo._refreshStudioTreeByQName = function (targetQName, errors) {
  var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
  var System = java.lang.System;

  var requestedQName = C8O.util.toTrimmedString ? C8O.util.toTrimmedString(targetQName || "") : String(targetQName || "").trim();
  var studioMode = false;
  try {
    studioMode = Engine.isStudioMode() === true;
  } catch (_ignoreStudioMode) {
    studioMode = false;
  }

  var result = {
    status: "pending",
    message: "Waiting for refresh",
    qname: requestedQName,
    targetQName: "",
    refreshed: false,
    refreshedQName: "",
    studioMode: studioMode,
    timestamp: System.currentTimeMillis(),
    error: "",
    executed: false
  };

  if (!studioMode) {
    result.status = "skipped";
    result.message = "Refresh skipped: Convertigo Studio required";
    return result;
  }

  if (!requestedQName.length) {
    result.status = "error";
    result.message = "QName is required";
    if (errors && errors.push) {
      errors.push({ name: "__studioRefresh__", message: result.message });
    }
    return result;
  }

  var refreshTarget = null;
  try {
    refreshTarget = Engine.theApp.databaseObjectsManager.getDatabaseObjectByQName(requestedQName);
  } catch (lookupError) {
    result.status = "error";
    result.message = "Unable to resolve QName: " + requestedQName;
    result.error = String(lookupError);
    if (errors && errors.push) {
      errors.push({ name: "__studioRefresh__", message: result.message, detail: result.error });
    }
    return result;
  }

  if (refreshTarget == null) {
    result.status = "error";
    result.message = "Database object not found: " + requestedQName;
    if (errors && errors.push) {
      errors.push({ name: "__studioRefresh__", message: result.message });
    }
    return result;
  }

  try {
    result.targetQName = String(refreshTarget.getQName());
  } catch (_ignoreTargetQName) {
    result.targetQName = requestedQName;
  }

  try {
    var ConvertigoPlugin = Packages.com.twinsoft.convertigo.eclipse.ConvertigoPlugin;
    var Runnable = Packages.java.lang.Runnable;
    var pluginInstance = ConvertigoPlugin.getDefault();
    if (pluginInstance == null) {
      result.status = "skipped";
      result.message = "Project Explorer view not available";
      return result;
    }

    // Bounded (C8O.util.studioUiExec): the change is made; a refresh the interface thread has not taken in time runs
    // once it is free, and the call answers now.
    var refreshRun = C8O.dbo.studioUi(function () {
      try {
        var view = pluginInstance.getProjectExplorerView();
        if (view == null) {
          result.status = "skipped";
          result.message = "Project Explorer view not available";
          return;
        }
        view.reloadDatabaseObject(refreshTarget);
        result.status = "refreshed";
        result.message = "Project Explorer refreshed";
        result.refreshed = true;
        result.refreshedQName = String(refreshTarget.getQName());
        result.executed = true;
      } catch (uiError) {
        result.status = "error";
        result.message = String(uiError);
        result.error = String(uiError);
      }
    }, { label: "Project Explorer refresh of " + requestedQName, runLate: true });
    if (refreshRun.ran !== true) {
      return C8O.dbo.studioUiDeferred(result, refreshRun, "The change is made; the Project Explorer shows it once the interface is free.");
    }
  } catch (refreshError) {
    result.status = "error";
    result.message = String(refreshError);
    result.error = String(refreshError);
  }

  if (result.status === "error" && errors && errors.push) {
    errors.push({ name: "__studioRefresh__", message: result.message, detail: result.error });
  }
  return result;
};

// The web / Electron Studio follows the agent through its engine (StudioReveal, Convertigo 8.5): the object is published
// to the web Studios of the engine. null on an engine without it.
C8O.dbo.webStudioReveal = function () {
  try {
    var StudioReveal = Packages.com.twinsoft.convertigo.engine.studio.StudioReveal;
    return typeof StudioReveal.reveal === "function" ? StudioReveal : null;
  } catch (_ignoreEngineWithoutStudioReveal) {
    return null;
  }
};

// What the agent did to the revealed object, for the activity of the web Studio (StudioReveal.revealChange, Convertigo
// 8.5): change (created, changed, renamed, moved, deleted, opened), previous (the QName before a rename or a move, or the
// object deleted), tool, summary, touched (the other objects of the same call). All optional; null when none is usable.
var WEB_STUDIO_REVEAL_CHANGES = { created: true, changed: true, renamed: true, moved: true, deleted: true, opened: true };

C8O.dbo.webStudioRevealDetails = function (details, revealedQName) {
  if (!details || typeof details !== "object") {
    return null;
  }
  var text = function (value, max) {
    var s = value == null ? "" : String(value).replace(/\s+/g, " ").trim();
    return s.length > max ? s.substring(0, max) : s;
  };
  var out = {};
  var change = text(details.change, 20).toLowerCase();
  if (WEB_STUDIO_REVEAL_CHANGES[change] === true) {
    out.change = change;
  }
  var previous = text(details.previous, 500);
  if (previous.length && previous !== text(revealedQName, 500)) {
    out.previous = previous;
  }
  var tool = text(details.tool, 80);
  if (tool.length) {
    out.tool = tool;
  }
  var summary = text(details.summary, 200);
  if (summary.length) {
    out.summary = summary;
  }
  var touched = [];
  var seen = {};
  seen[text(revealedQName, 500)] = true;
  var list = Array.isArray(details.touched) ? details.touched : [];
  for (var i = 0; i < list.length && touched.length < 50; i++) {
    var q = text(list[i], 500);
    if (q.length && seen[q] !== true) {
      seen[q] = true;
      touched.push(q);
    }
  }
  if (touched.length) {
    out.touched = touched;
  }
  return Object.keys(out).length ? out : null;
};

C8O.dbo.revealStudioTreeByQName = function (targetQName, errors, details) {
  var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
  var System = java.lang.System;

  var requestedQName = C8O.util.toTrimmedString ? C8O.util.toTrimmedString(targetQName || "") : String(targetQName || "").trim();
  var studioMode = false;
  try {
    studioMode = Engine.isStudioMode() === true;
  } catch (_ignoreStudioMode) {
    studioMode = false;
  }

  var result = {
    requested: true,
    status: "pending",
    action: "studio-tree-reveal",
    message: "Waiting for Studio reveal",
    qname: requestedQName,
    targetQName: "",
    selected: false,
    expanded: false,
    revealed: false,
    refreshed: false,
    studioMode: studioMode,
    timestamp: System.currentTimeMillis(),
    error: "",
    executed: false
  };

  if (!studioMode) {
    // Not the Eclipse Studio: the web Studio of the engine, when the engine has StudioReveal; else skipped as before.
    var webReveal = requestedQName.length ? C8O.dbo.webStudioReveal() : null;
    if (webReveal !== null) {
      var published = null;
      var change = C8O.dbo.webStudioRevealDetails(details, requestedQName);
      try {
        // an engine with revealChange is told what changed; an older one keeps reveal (the web Studio infers it)
        published = JSON.parse(String(change !== null && typeof webReveal.revealChange === "function"
          ? webReveal.revealChange(requestedQName, JSON.stringify(change))
          : webReveal.reveal(requestedQName)));
        if (change !== null && change.change && typeof webReveal.revealChange === "function") {
          result.change = change.change;
        }
      } catch (webRevealError) {
        published = { status: "error", message: String(webRevealError && webRevealError.message ? webRevealError.message : webRevealError) };
      }
      result.channel = "web-studio";
      if (published && published.status === "published") {
        result.status = "revealed";
        result.executed = true;
        result.revealed = true;
        result.selected = true;
        result.targetQName = String(published.id || requestedQName);
        result.listening = published.listening === true;
        result.message = published.listening === true ? "Revealed in the web Studio" : "Published to the web Studio (none listens now)";
        return result;
      }
      if (published && (published.status === "not_found" || published.status === "error")) {
        result.status = "error";
        result.message = String(published.message || ("Database object not found: " + requestedQName));
        if (errors && errors.push) {
          errors.push({ name: "__studioReveal__", message: result.message });
        }
        return result;
      }
      // unavailable: an engine whose web Studio is off, as an engine without it
    }
    result.status = "skipped";
    result.message = "Reveal skipped: Convertigo Studio required";
    return result;
  }

  if (!requestedQName.length) {
    result.status = "error";
    result.message = "QName is required";
    if (errors && errors.push) {
      errors.push({ name: "__studioReveal__", message: result.message });
    }
    return result;
  }

  var targetObject = null;
  try {
    targetObject = Engine.theApp.databaseObjectsManager.getDatabaseObjectByQName(requestedQName);
  } catch (lookupError) {
    result.status = "error";
    result.message = "Unable to resolve QName: " + requestedQName;
    result.error = String(lookupError);
    if (errors && errors.push) {
      errors.push({ name: "__studioReveal__", message: result.message, detail: result.error });
    }
    return result;
  }

  if (targetObject == null) {
    result.status = "error";
    result.message = "Database object not found: " + requestedQName;
    if (errors && errors.push) {
      errors.push({ name: "__studioReveal__", message: result.message });
    }
    return result;
  }

  try {
    result.targetQName = String(targetObject.getQName());
  } catch (_ignoreTargetQName) {
    result.targetQName = requestedQName;
  }

  try {
    var ConvertigoPlugin = Packages.com.twinsoft.convertigo.eclipse.ConvertigoPlugin;
    var Runnable = Packages.java.lang.Runnable;
    var pluginInstance = ConvertigoPlugin.getDefault();
    if (pluginInstance == null) {
      result.status = "skipped";
      result.message = "Project Explorer view not available";
      return result;
    }

    var revealRun = C8O.dbo.studioUi(function () {
      try {
        var view = pluginInstance.getProjectExplorerView ? pluginInstance.getProjectExplorerView() : null;
        if (view == null) {
          result.status = "skipped";
          result.message = "Project Explorer view not available";
          return;
        }

        try {
          view.reloadDatabaseObject(targetObject);
          result.refreshed = true;
        } catch (_ignoreReload) {}

        var treeObject = null;
        try {
          treeObject = view.findTreeObjectByUserObject ? view.findTreeObjectByUserObject(targetObject) : null;
        } catch (_ignoreFind) {
          treeObject = null;
        }
        if (treeObject == null) {
          result.status = "skipped";
          result.message = "Studio tree object not found";
          return;
        }

        try {
          if (view.viewer && view.viewer.expandToLevel) {
            view.viewer.expandToLevel(treeObject, 1);
            result.expanded = true;
          }
        } catch (expandError) {
          result.error = String(expandError);
        }

        try {
          var StructuredSelection = Packages.org.eclipse.jface.viewers.StructuredSelection;
          if (view.viewer && view.viewer.setSelection) {
            view.viewer.setSelection(new StructuredSelection(treeObject), true);
          } else {
            view.setSelectedTreeObject(treeObject);
          }
          result.selected = true;
        } catch (selectError) {
          result.error = String(selectError);
        }

        try {
          if (view.viewer && view.viewer.reveal) {
            view.viewer.reveal(treeObject);
            result.revealed = true;
          }
        } catch (revealError) {
          result.error = result.error || String(revealError);
        }

        result.executed = true;
        result.status = result.selected || result.revealed ? "revealed" : "skipped";
        result.message = result.status === "revealed" ? "Project Explorer target expanded and revealed" : "Studio tree reveal could not select the target";
      } catch (uiError) {
        result.status = "error";
        result.message = String(uiError);
        result.error = String(uiError);
      }
    }, { label: "Project Explorer reveal of " + requestedQName, runLate: false });
    if (revealRun.ran !== true) {
      // a selection made minutes later would move the tree under the user: dropped
      return C8O.dbo.studioUiDeferred(result, revealRun, "The object is not revealed in the Project Explorer; the change itself is made.");
    }
  } catch (revealError) {
    result.status = "error";
    result.message = String(revealError);
    result.error = String(revealError);
  }

  if (result.status === "error" && errors && errors.push) {
    errors.push({ name: "__studioReveal__", message: result.message, detail: result.error });
  }
  return result;
};

C8O.dbo.removeStudioProjectTreeByName = function (projectName, errors) {
  var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
  var System = java.lang.System;

  var requestedProject = C8O.util.toTrimmedString ? C8O.util.toTrimmedString(projectName || "") : String(projectName || "").trim();
  var studioMode = false;
  try {
    studioMode = Engine.isStudioMode() === true;
  } catch (_ignoreStudioMode) {
    studioMode = false;
  }

  var result = {
    status: "pending",
    message: "Waiting for Studio project cleanup",
    project: requestedProject,
    foundTreeObject: false,
    removed: false,
    refreshed: false,
    paletteRefreshed: false,
    studioMode: studioMode,
    timestamp: System.currentTimeMillis(),
    error: "",
    executed: false
  };

  if (!studioMode) {
    result.status = "skipped";
    result.message = "Studio project cleanup skipped: Convertigo Studio required";
    return result;
  }

  if (!requestedProject.length) {
    result.status = "error";
    result.message = "Project name is required";
    if (errors && errors.push) {
      errors.push({ name: "__studioProjectCleanup__", message: result.message });
    }
    return result;
  }

  try {
    var ConvertigoPlugin = Packages.com.twinsoft.convertigo.eclipse.ConvertigoPlugin;
    var Runnable = Packages.java.lang.Runnable;
    var pluginInstance = ConvertigoPlugin.getDefault();
    if (pluginInstance == null) {
      result.status = "skipped";
      result.message = "Convertigo plugin not available";
      return result;
    }

    var cleanupRun = C8O.dbo.studioUi(function () {
      try {
        var view = pluginInstance.getProjectExplorerView ? pluginInstance.getProjectExplorerView() : null;
        if (view == null) {
          result.status = "skipped";
          result.message = "Project Explorer view not available";
          return;
        }

        var treeObject = null;
        try {
          treeObject = view.getProjectRootObject ? view.getProjectRootObject(requestedProject) : null;
        } catch (_ignoreTreeLookup) {
          treeObject = null;
        }

        result.foundTreeObject = treeObject != null;
        if (treeObject != null && view.removeProjectTreeObject) {
          view.removeProjectTreeObject(treeObject);
          result.removed = true;
        }

        if (view.refreshProjects) {
          view.refreshProjects();
          result.refreshed = true;
        }
        if (view.refreshTree) {
          view.refreshTree();
          result.refreshed = true;
        }
        if (pluginInstance.refreshPaletteView) {
          pluginInstance.refreshPaletteView();
          result.paletteRefreshed = true;
        }

        result.executed = true;
        result.status = "cleaned";
        result.message = treeObject != null
          ? "Studio project tree entry removed"
          : "Studio tree refreshed after project deletion";
      } catch (uiError) {
        result.status = "error";
        result.message = String(uiError);
        result.error = String(uiError);
      }
    }, { label: "Project Explorer cleanup of " + requestedProject, runLate: true });
    if (cleanupRun.ran !== true) {
      return C8O.dbo.studioUiDeferred(result, cleanupRun, "The project is deleted; its entry leaves the Project Explorer once the interface is free.");
    }
  } catch (cleanupError) {
    result.status = "error";
    result.message = String(cleanupError);
    result.error = String(cleanupError);
  }

  if (result.status === "error" && errors && errors.push) {
    errors.push({ name: "__studioProjectCleanup__", message: result.message, detail: result.error });
  }
  return result;
};

C8O.dbo.getReloadStudioPlugin = function () {
  var ConvertigoPlugin = Packages.com.twinsoft.convertigo.eclipse.ConvertigoPlugin;
  var Display = Packages.org.eclipse.swt.widgets.Display;
  var pluginInstance = ConvertigoPlugin.getDefault();
  if (pluginInstance == null) {
    throw new Error("project-reload requires Convertigo Studio");
  }
  if (Display.getCurrent() != null) {
    throw new Error("project-reload cannot wait reliably from the SWT UI thread");
  }

  return ConvertigoPlugin;
};

// Two empty runs on the interface thread: what the reload queued before them has run. false when the thread did not
// take them within timeoutMs.
C8O.dbo.flushStudioUiQueue = function (ConvertigoPlugin, timeoutMs) {
  var noop = function () {};
  var bound = { timeoutMs: timeoutMs > 0 ? timeoutMs : C8O.util.STUDIO_UI_WAIT_MS, label: "the project reload", runLate: false };
  return C8O.dbo.studioUi(noop, bound).ran === true && C8O.dbo.studioUi(noop, bound).ran === true;
};

// The loaded project, without loading it (null when it is not in the engine cache).
C8O.dbo.getCachedProject = function (projectName) {
  var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
  var dbom = Engine.theApp.databaseObjectsManager;
  var dbomClass = dbom.getClass();
  while (dbomClass != null) {
    var methods = dbomClass.getDeclaredMethods();
    for (var i = 0; i < methods.length; i++) {
      var method = methods[i];
      if (String(method.getName()) !== "getCachedProject" || method.getParameterTypes().length !== 1) {
        continue;
      }
      method.setAccessible(true);
      return method.invoke(dbom, projectName);
    }
    dbomClass = dbomClass.getSuperclass();
  }
  throw new Error("Unable to inspect loaded project cache");
};

C8O.dbo.getCachedProjectIdentity = function (projectName) {
  var project = C8O.dbo.getCachedProject(projectName);
  return project == null ? 0 : Packages.java.lang.System.identityHashCode(project);
};

C8O.dbo.isStudioProjectTreeLoaded = function (ConvertigoPlugin, projectName, timeoutMs) {
  var result = { loaded: false, error: "" };
  var run = C8O.dbo.studioUi(function () {
    try {
      var pluginInstance = ConvertigoPlugin.getDefault();
      var view = pluginInstance && pluginInstance.getProjectExplorerView ? pluginInstance.getProjectExplorerView() : null;
      var treeObject = view && view.getProjectRootObject ? view.getProjectRootObject(projectName) : null;
      result.loaded = treeObject != null &&
        String(treeObject.getClass().getName()) === "com.twinsoft.convertigo.eclipse.views.projectexplorer.model.ProjectTreeObject";
    } catch (treeError) {
      result.error = String(treeError);
      result.loaded = false;
    }
  }, { timeoutMs: timeoutMs > 0 ? timeoutMs : C8O.util.STUDIO_UI_WAIT_MS, label: "the project reload", runLate: false });
  if (run.ran !== true) {
    var frozen = new Error(run.message);
    frozen.code = C8O.dbo.STUDIO_UI_FROZEN;
    throw frozen;
  }
  if (result.error.length) {
    throw new Error(result.error);
  }
  return result.loaded === true;
};

C8O.dbo.waitForProjectReload = function (ConvertigoPlugin, projectName, previousIdentity) {
  var System = Packages.java.lang.System;
  var Thread = Packages.java.lang.Thread;
  var timeoutMs = 120000;
  var deadline = System.currentTimeMillis() + timeoutMs;
  var lastIdentity = 0;
  var treeLoaded = false;

  while (System.currentTimeMillis() <= deadline) {
    lastIdentity = C8O.dbo.getCachedProjectIdentity(projectName);
    var cacheReloaded = lastIdentity !== 0 && (previousIdentity === 0 || lastIdentity !== previousIdentity);

    // each wait on the interface thread is bounded too: a frozen Studio answers in seconds, not at the end of the reload
    var uiLeftMs = Math.max(1000, Math.min(C8O.util.STUDIO_UI_WAIT_MS, deadline - System.currentTimeMillis()));
    if (!C8O.dbo.flushStudioUiQueue(ConvertigoPlugin, uiLeftMs)) {
      var frozenReload = new Error("The reload of " + projectName + " is asked, but " +
        C8O.util.studioUiFrozenMessage("the project reload", Number(System.currentTimeMillis()) - Number(deadline - timeoutMs)).replace(/^The/, "the"));
      frozenReload.code = C8O.dbo.STUDIO_UI_FROZEN;
      throw frozenReload;
    }
    treeLoaded = C8O.dbo.isStudioProjectTreeLoaded(ConvertigoPlugin, projectName,
      Math.max(1000, Math.min(C8O.util.STUDIO_UI_WAIT_MS, deadline - System.currentTimeMillis())));

    if (cacheReloaded && treeLoaded) {
      return;
    }
    Thread.sleep(250);
  }

  throw new Error(
    "Timed out waiting for project reload completion: " + projectName +
    " (previousIdentity=" + previousIdentity +
    ", lastIdentity=" + lastIdentity +
    ", treeLoaded=" + treeLoaded + ")"
  );
};

C8O.dbo.reloadProject = function (projectOrName, errors) {
  var name = "";
  if (projectOrName != null) {
    if (typeof projectOrName === "string") {
      name = C8O.util.toTrimmedString(projectOrName);
    } else if (projectOrName.getName) {
      name = String(projectOrName.getName());
    } else if (projectOrName.getQName) {
      name = String(projectOrName.getQName());
    }
  }
  if (!name.length) {
    var message = "Project name is required";
    if (errors && errors.push) {
      errors.push({ name: "__reload__", message: message });
    }
    return { reloaded: false, message: message };
  }
  try {
    var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
    if (!Engine.isStudioMode()) {
      // Same engine lifecycle as the web Studio's projects.Reload service.
      // clearCache releases source/tag drafts before the normal project import.
      var dbom = Engine.theApp.databaseObjectsManager;
      Engine.theApp.schemaManager.clearCache(name);
      dbom.clearCache(name);
      if (dbom.getProjectByName(name) == null) {
        throw new Error("Unable to reload project: " + name);
      }
      return { reloaded: true, message: "" };
    }
    var ConvertigoPlugin = C8O.dbo.getReloadStudioPlugin();
    return C8O.dbo.withStudioLock(function () {
      // The Studio closes a modified project with a modal "save your work now?" question on the UI thread: the call,
      // and every engine request behind it, waited until someone answered (usage tests 29/10, after deletes with
      // autoSave false). project-reload means disk state wins, so the in-memory changes are dropped first.
      var cached = C8O.dbo.getCachedProject(name);
      var discarded = cached != null && cached.hasChanged === true;
      if (discarded) {
        cached.hasChanged = false;
      }
      var previousIdentity = C8O.dbo.getCachedProjectIdentity(name);
      // ConvertigoPlugin.reloadProject waits for the interface thread without a limit: it runs there, bounded, and is
      // dropped when the thread does not take it (the unsaved changes are kept then).
      // a big project takes long to reload: only the start is bounded, then the reload is waited for as before
      var reloadRun = C8O.dbo.studioUi(function () {
        ConvertigoPlugin.getDefault().reloadProject(name);
      }, { label: "the reload of " + name, runLate: false, runMs: 110000 });
      if (reloadRun.ran !== true && reloadRun.started !== true) {
        if (discarded) {
          cached.hasChanged = true;
        }
        var notReloaded = new Error(reloadRun.message + " " + name + " was not reloaded" + (discarded ? "; its unsaved changes are kept." : "."));
        notReloaded.code = C8O.dbo.STUDIO_UI_FROZEN;
        throw notReloaded;
      }
      C8O.dbo.waitForProjectReload(ConvertigoPlugin, name, previousIdentity);
      return {
        reloaded: true,
        message: discarded ? "Unsaved in-memory changes were discarded: the project is the disk state again." : "",
        discardedUnsavedChanges: discarded
      };
    });
  } catch (reloadError) {
    var reloadMessage = String(reloadError);
    if (errors && errors.push) {
      errors.push({ name: "__reload__", message: reloadMessage });
    }
    return { reloaded: false, message: reloadMessage };
  }
};

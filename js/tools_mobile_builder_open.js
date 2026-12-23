/*
 * Launches (or relaunches) the NGX mobile builder through Studio's WsBuilder
 * service and waits until the builder exposes its browser URL.
 */

include("js/util.js");
include("js/mobile_builder_common.js");
include("js/ui_reveal.js");
include("js/edit_profile.js");
include("js/ionic_roundtrip.js");
include("js/browser_reach.js");

if (typeof C8O === "undefined") {
  var C8O = {};
}

C8O.mobileBuilder = C8O.mobileBuilder || {};

(function () {
  var helper = C8O.mobileBuilderCommon || {};
  var parseIntBounded = helper.parseIntBounded;
  var parseBoolean = helper.parseBoolean;
  var lower = helper.lower;
  var trim = helper.trim;
  var compactText = helper.compactText;
  var withGeneratedLines = helper.withGeneratedLines;

  // Work on the Studio interface thread, bounded (C8O.util.studioUiExec): on two customers' Windows Studios that thread
  // was held and mobile-builder-open waited 61-74 s for it, past the client timeout (TigoAccess b879cbe4, 11-26/11). The
  // editor opening waits OPEN_EDITOR_WAIT_MS, a viewer read or move VIEWER_UI_WAIT_MS; once the thread did not answer,
  // the next waits of the call are UI_RECHECK_MS. Never run late: a viewer moved or an editor opened minutes later would
  // surprise the user, and the next call reads the state again.
  var OPEN_EDITOR_WAIT_MS = 20000;
  var VIEWER_UI_WAIT_MS = 5000;
  var UI_RECHECK_MS = 1500;
  var studioUiFrozen = null;
  function onStudioUi(work, timeoutMs, label) {
    var run = C8O.util.studioUiExec(work, {
      timeoutMs: studioUiFrozen !== null ? Math.min(timeoutMs, UI_RECHECK_MS) : timeoutMs,
      label: label,
      runLate: false
    });
    if (run.ran !== true && run.started !== true) {
      studioUiFrozen = studioUiFrozen || run;
    } else if (run.ran === true) {
      studioUiFrozen = null;
    }
    return run;
  }

  // An error of the engine's last compilation, "src/app/pages/p/p.ts:317:107: TS2304: Cannot find name 'id'.", as a
  // compile error with its place.
  function engineCompileError(text) {
    var value = String(text || "");
    var place = /^(.+?):(\d+):(\d+):\s*/.exec(value);
    var entry = { time: "", level: "ERROR", category: "compilation", message: value.substring(0, 6000), extra: "" };
    if (place) {
      entry.file = place[1];
      entry.line = Number(place[2]);
      entry.column = Number(place[3]);
    }
    return entry;
  }

  // The line of a generated source of the project (path relative to _private/ionic, inside it), or null.
  function generatedSourceLine(projectName, relativePath, lineNumber) {
    try {
      var project = Packages.com.twinsoft.convertigo.engine.Engine.theApp.databaseObjectsManager.getOriginalProjectByName(String(projectName));
      if (project == null) {
        return null;
      }
      var root = new java.io.File(String(project.getDirPath()), "_private/ionic").getCanonicalFile();
      var file = new java.io.File(root, String(relativePath)).getCanonicalFile();
      if (String(file.getPath()).indexOf(String(root.getPath()) + java.io.File.separator) !== 0 || !file.isFile() || file.length() > 4000000) {
        return null;
      }
      var lines = java.nio.file.Files.readAllLines(file.toPath(), java.nio.charset.StandardCharsets.UTF_8);
      return lineNumber >= 1 && lineNumber <= lines.size() ? String(lines.get(lineNumber - 1)) : null;
    } catch (_noSourceLine) {
      return null;
    }
  }
  var parseJsonText = helper.parseJsonText;
  var isCompileErrorMessage = helper.isCompileErrorMessage;
  var pushCompileError = helper.pushCompileError;
  var parsePortFromUrl = helper.parsePortFromUrl;
  var normalizeEndpoint = helper.normalizeEndpoint;
  var deriveViewerBaseUrl = helper.deriveViewerBaseUrl;
  var deriveViewerHomeUrl = helper.deriveViewerHomeUrl;
  var browserShowsInstaller = helper.browserShowsInstaller;
  var browserHasRenderedDocument = helper.browserHasRenderedDocument;
  var hasViewerReadyEvidence = helper.hasViewerReadyEvidence;
  var classifyReadiness = helper.classifyReadiness;
  var urlReachable = helper.urlReachable;
  var parseOpenUrl = helper.readiness.parseOpenUrl;
  var collectBuilderLogs = helper.readiness.collectBuilderLogs;
  var BUILD_CYCLE_SETTLE_MS = 1200;
  // stateOnly stops waiting once the builder has been idle this long with a viewer that does not show the app.
  var IDLE_VIEWER_STOP_MS = 8000;
  // How often the wait probes a Studio browser that does not answer (a refused connection fails at once).
  var BROWSER_PROBE_MS = 3000;
  var BUILDER_STARTUP_GRACE_MS = 120000;
  var BUILDER_LAUNCH_PREFIX = "convertigo.mcp.mobileBuilder.launch.";

  function builderLaunchKey(projectName) {
    return BUILDER_LAUNCH_PREFIX + String(projectName || "");
  }

  function builderLaunchObservedKey(projectName) {
    return builderLaunchKey(projectName) + ".processObserved";
  }

  function readBuilderLaunchState(projectName) {
    var value = java.lang.System.getProperty(builderLaunchKey(projectName));
    var requestedAt = value == null ? 0 : parseInt(String(value), 10);
    if (!(requestedAt > 0)) {
      return null;
    }
    return {
      requestedAt: requestedAt,
      processObserved: java.lang.System.getProperty(builderLaunchObservedKey(projectName)) === "true"
    };
  }

  function markBuilderLaunch(projectName) {
    var requestedAt = Number(java.lang.System.currentTimeMillis());
    java.lang.System.setProperty(builderLaunchKey(projectName), String(requestedAt));
    java.lang.System.clearProperty(builderLaunchObservedKey(projectName));
    return { requestedAt: requestedAt, processObserved: false };
  }

  function markBuilderProcessObserved(projectName, launchState) {
    if (launchState != null && launchState.processObserved !== true) {
      launchState.processObserved = true;
      java.lang.System.setProperty(builderLaunchObservedKey(projectName), "true");
    }
  }

  function clearBuilderLaunch(projectName) {
    java.lang.System.clearProperty(builderLaunchKey(projectName));
    java.lang.System.clearProperty(builderLaunchObservedKey(projectName));
  }

  function isStudioRuntime(Engine) {
    try {
      if (Engine && typeof Engine.isStudio === "function") {
        return Engine.isStudio() === true;
      }
    } catch (_ignoreIsStudioFn) {}
    try {
      if (Engine && typeof Engine.isStudio !== "undefined") {
        return Engine.isStudio === true;
      }
    } catch (_ignoreIsStudioField) {}
    try {
      if (Engine && Engine.isStudioMode) {
        return Engine.isStudioMode() === true;
      }
    } catch (_ignoreIsStudioMode) {}
    return false;
  }

  function readPrivateField(target, fieldName) {
    if (target == null || !fieldName) {
      return null;
    }
    try {
      var clazz = target.getClass ? target.getClass() : null;
      while (clazz != null) {
        try {
          var field = clazz.getDeclaredField(String(fieldName));
          field.setAccessible(true);
          return field.get(target);
        } catch (_ignoreMissingField) {
          clazz = clazz.getSuperclass ? clazz.getSuperclass() : null;
        }
      }
    } catch (_ignoreReadField) {}
    return null;
  }

  function readEditorState(editorRef) {
    var state = {
      hasEditor: editorRef != null,
      port: 0,
      baseUrl: "",
      currentUrl: "",
      viewerUrl: "",
      nodeUrl: "",
      browserDebugUrl: "",
      browserDevToolsJsonUrl: "",
      browserDevToolsWebSocketUrl: "",
      browserDevToolsTarget: null,
      browserRemoteDebuggingPort: 0,
      builderProcessAlive: false
    };
    if (editorRef == null) {
      return state;
    }

    try {
      var rawPort = readPrivateField(editorRef, "portNode");
      if (rawPort != null) {
        var parsedPort = parseInt(String(rawPort), 10);
        if (!isNaN(parsedPort) && parsedPort > 0) {
          state.port = parsedPort;
        }
      }
    } catch (_ignorePortField) {}

    try {
      var rawBaseUrl = readPrivateField(editorRef, "baseUrl");
      state.baseUrl = trim(rawBaseUrl);
    } catch (_ignoreBaseField) {}

    try {
      var processes = readPrivateField(editorRef, "processes");
      var iterator = processes && processes.iterator ? processes.iterator() : null;
      while (iterator != null && iterator.hasNext()) {
        var process = iterator.next();
        if (process != null && process.isAlive && process.isAlive()) {
          state.builderProcessAlive = true;
          break;
        }
      }
    } catch (_ignoreBuilderProcesses) {}

    try {
      if (editorRef.getCurrentUrl) {
        state.currentUrl = trim(editorRef.getCurrentUrl());
      }
    } catch (_ignoreCurrentUrl) {}

    try {
      if (editorRef.getDebugUrl) {
        state.browserDebugUrl = trim(editorRef.getDebugUrl());
      }
    } catch (_ignoreDebugUrlMethod) {}
    if (!state.browserDebugUrl.length) {
      try {
        state.browserDebugUrl = trim(readPrivateField(editorRef, "debugUrl"));
      } catch (_ignoreDebugUrlField) {}
    }
    if (state.browserDebugUrl.length) {
      state.browserDebugUrl = normalizeEndpoint(state.browserDebugUrl);
      state.browserDevToolsJsonUrl = state.browserDebugUrl + "/json";
      state.browserRemoteDebuggingPort = parsePortFromUrl(state.browserDebugUrl);
    }

    if (state.baseUrl.length) {
      state.viewerUrl = state.baseUrl;
    } else if (state.currentUrl.length && lower(state.currentUrl) !== "about:blank") {
      state.viewerUrl = state.currentUrl;
    }

    if (!(state.port > 0)) {
      state.port = parsePortFromUrl(state.viewerUrl);
    }
    if (state.port > 0) {
      state.nodeUrl = "http://localhost:" + state.port;
      if (!state.viewerUrl.length) {
        state.viewerUrl = state.nodeUrl;
      }
    }
    if (state.browserDevToolsJsonUrl.length) {
      state.browserDevToolsTarget = readDevToolsTarget(state.browserDevToolsJsonUrl, state.currentUrl || state.viewerUrl);
      if (state.browserDevToolsTarget && state.browserDevToolsTarget.webSocketDebuggerUrl) {
        state.browserDevToolsWebSocketUrl = state.browserDevToolsTarget.webSocketDebuggerUrl;
      }
    }

    return state;
  }

  function readUrlText(url, timeoutMs) {
    var text = trim(url);
    if (!text.length) {
      return "";
    }
    var URL = Packages.java.net.URL;
    var BufferedReader = Packages.java.io.BufferedReader;
    var InputStreamReader = Packages.java.io.InputStreamReader;
    var StringBuilder = Packages.java.lang.StringBuilder;
    var connection = null;
    var reader = null;
    var timeout = parseIntBounded(timeoutMs, 1000, 200, 10000);
    try {
      connection = new URL(text).openConnection();
      if (connection.setConnectTimeout) {
        connection.setConnectTimeout(timeout);
      }
      if (connection.setReadTimeout) {
        connection.setReadTimeout(timeout);
      }
      if (connection.setRequestMethod) {
        connection.setRequestMethod("GET");
      }
      if (connection.setRequestProperty) {
        connection.setRequestProperty("Accept", "application/json,text/plain,*/*");
      }
      var stream = connection.getInputStream();
      reader = new BufferedReader(new InputStreamReader(stream, "UTF-8"));
      var builder = new StringBuilder();
      var line;
      while ((line = reader.readLine()) !== null) {
        builder.append(line).append("\n");
      }
      return String(builder.toString());
    } catch (_ignoreReadUrlText) {
      return "";
    } finally {
      if (reader) {
        try {
          reader.close();
        } catch (_ignoreReaderClose) {}
      }
      if (connection && connection.disconnect) {
        try {
          connection.disconnect();
        } catch (_ignoreConnectionDisconnect) {}
      }
    }
  }

  function devToolsTargetSummary(raw) {
    if (!raw) {
      return null;
    }
    return {
      id: trim(raw.id || ""),
      type: trim(raw.type || ""),
      title: trim(raw.title || ""),
      url: trim(raw.url || ""),
      webSocketDebuggerUrl: trim(raw.webSocketDebuggerUrl || ""),
      devtoolsFrontendUrl: trim(raw.devtoolsFrontendUrl || "")
    };
  }

  function readDevToolsTarget(jsonUrl, expectedUrl) {
    var payload = parseJsonText(readUrlText(jsonUrl, 1000));
    if (!payload || typeof payload.length === "undefined") {
      return null;
    }
    var expected = normalizeEndpoint(expectedUrl || "");
    var firstPage = null;
    for (var i = 0; i < payload.length; i++) {
      var item = payload[i];
      if (!item || trim(item.type) !== "page") {
        continue;
      }
      if (firstPage === null) {
        firstPage = item;
      }
      if (expected.length && normalizeEndpoint(item.url || "") === expected) {
        return devToolsTargetSummary(item);
      }
    }
    return devToolsTargetSummary(firstPage);
  }

  function readBrowserState(editorRef) {
    var state = {
      hasBrowser: false,
      currentUrl: "",
      locationHref: "",
      title: "",
      statusText: "",
      errorText: "",
      bodyTextSample: "",
      appRootHydrated: false,
      appRootChildCount: 0,
      hasError: false,
      progress: 0
    };
    if (editorRef == null) {
      return state;
    }

    try {
      var browserRead = onStudioUi(function () {
        try {
          var browser = readPrivateField(editorRef, "c8oBrowser");
          if (browser == null) {
            return;
          }
          state.hasBrowser = true;
          try {
            state.currentUrl = trim(browser.getURL ? browser.getURL() : "");
          } catch (_ignoreBrowserUrl) {}
          var raw = "";
          try {
            raw = trim(browser.executeJavaScriptAndReturnValue(
              "(function(){try{" +
                "var l1=document.getElementById('l1');" +
                "var pre=document.querySelector('pre');" +
                "var message=document.getElementById('Message');" +
                "var viteOverlay=document.querySelector('vite-error-overlay');" +
                "var text=l1&&l1.textContent?String(l1.textContent):'';" +
                "var preText=pre&&pre.textContent?String(pre.textContent):'';" +
                "var bodyText=document.body&&document.body.innerText?String(document.body.innerText):'';" +
                "var appRoot=document.querySelector('app-root');" +
                "var appRootChildCount=appRoot&&appRoot.childElementCount?Number(appRoot.childElementCount):0;" +
                "var overlayText='';" +
                // The overlay's shadow root holds its <style>: its whole textContent added about 2 000 tokens of CSS
                // to the compile error (run 9a). Read the error window only, or every node but the styles.
                "try{if(viteOverlay&&viteOverlay.shadowRoot){var win=viteOverlay.shadowRoot.querySelector('.window');" +
                  "if(win){overlayText=String(win.innerText||win.textContent||'');}else{var parts=[];var nodes=viteOverlay.shadowRoot.childNodes;" +
                  "for(var n=0;n<nodes.length;n++){if(nodes[n].nodeName!=='STYLE'){parts.push(String(nodes[n].textContent||''));}}overlayText=parts.join(' ');}}}catch(overlayError){}" +
                "var diagnosticText=overlayText||preText;" +
                "if(!diagnosticText&&(/\\b(?:NG|TS)[0-9]{4}\\b|\\[ERROR\\]|application bundle generation failed|failed to compile|plugin angular-compiler/i).test(bodyText)){diagnosticText=bodyText.substring(0,4000);}" +
                "var progress=0;" +
                "try{progress=Number(window._last_doProgress||0)||0;}catch(progressError){}" +
                "var loaderHasError=!!viteOverlay||!!(typeof window._loaderHasError!=='undefined'&&window._loaderHasError);" +
                "return JSON.stringify({" +
                  "locationHref:String(location.href||'')," +
                  "title:String(document.title||'')," +
                  "statusText:String(text||'')," +
                  "errorText:String(diagnosticText||text||'')," +
                  "bodyTextSample:String(bodyText||'').substring(0,800)," +
                  "appRootHydrated:!!(appRoot&&appRootChildCount>0)," +
                  "appRootChildCount:appRootChildCount," +
                  "loaderHasError:!!loaderHasError," +
                  "progress:progress," +
                  "messageHidden:!!(message&&message.style&&message.style.display==='none')" +
                "});" +
              "}catch(e){return JSON.stringify({error:String(e)});}})();"
            ));
          } catch (_ignoreBrowserEval) {}
          var parsed = parseJsonText(raw);
          if (!parsed) {
            return;
          }
          state.locationHref = trim(parsed.locationHref || "");
          state.title = trim(parsed.title || "");
          state.statusText = trim(parsed.statusText || "");
          state.errorText = trim(parsed.errorText || "");
          state.bodyTextSample = trim(parsed.bodyTextSample || "");
          state.appRootHydrated = parsed.appRootHydrated === true;
          try {
            state.appRootChildCount = parseInt(String(parsed.appRootChildCount), 10);
            if (isNaN(state.appRootChildCount) || state.appRootChildCount < 0) {
              state.appRootChildCount = 0;
            }
          } catch (_ignoreAppRootChildCount) {
            state.appRootChildCount = 0;
          }
          state.hasError = parsed.loaderHasError === true || isCompileErrorMessage(parsed.errorText || "", parsed.statusText || "", "error");
          try {
            state.progress = parseInt(String(parsed.progress), 10);
            if (isNaN(state.progress) || state.progress < 0) {
              state.progress = 0;
            }
          } catch (_ignoreBrowserProgress) {
            state.progress = 0;
          }
        } catch (_ignoreBrowserState) {}
      }, VIEWER_UI_WAIT_MS, "the viewer state");
      if (browserRead.ran !== true) {
        state.uiBusy = true;
      }
    } catch (_ignoreBrowserRead) {}

    return state;
  }

  function browserHasVisibleDocument(browserState) {
    if (!browserState || browserState.hasBrowser !== true) {
      return false;
    }
    var currentUrl = lower(browserState.currentUrl || browserState.locationHref || "");
    return (
      (currentUrl.length > 0 && currentUrl !== "about:blank") ||
      compactText(browserState.bodyTextSample || "").length > 0 ||
      compactText(browserState.statusText || "").length > 0 ||
      browserState.progress > 0
    );
  }

  function waitForEditorStartupSignal(editorRef, maxWaitMs) {
    var maxWait = parseIntBounded(maxWaitMs, 0, 0, 5000);
    var deadline = java.lang.System.currentTimeMillis() + maxWait;
    var currentEditorState = readEditorState(editorRef);
    var currentBrowserState = readBrowserState(editorRef);
    while (
      editorRef != null &&
      maxWait > 0 &&
      java.lang.System.currentTimeMillis() < deadline &&
      !browserHasVisibleDocument(currentBrowserState)
    ) {
      try {
        java.lang.Thread.sleep(150);
      } catch (_ignoreStartupSleep) {}
      currentEditorState = readEditorState(editorRef);
      currentBrowserState = readBrowserState(editorRef);
    }
    return {
      editorState: currentEditorState,
      browserState: currentBrowserState
    };
  }

  function browserControlTargetUrl(editorState, browserState) {
    var target = editorState && editorState.browserDevToolsTarget ? editorState.browserDevToolsTarget : null;
    var targetUrl = target && target.url ? trim(target.url) : "";
    if (targetUrl.length) {
      return targetUrl;
    }
    if (browserState && browserState.currentUrl) {
      return trim(browserState.currentUrl);
    }
    if (browserState && browserState.locationHref) {
      return trim(browserState.locationHref);
    }
    return "";
  }

  function isBrowserControlReady(editorState, browserState, viewerBaseUrl) {
    var debugUrl = editorState && editorState.browserDebugUrl ? trim(editorState.browserDebugUrl) : "";
    if (!debugUrl.length) {
      return false;
    }
    var targetUrl = browserControlTargetUrl(editorState, browserState);
    var targetLower = lower(targetUrl);
    if (!targetLower.length || targetLower === "about:blank") {
      return false;
    }
    var target = editorState && editorState.browserDevToolsTarget ? editorState.browserDevToolsTarget : null;
    var targetTitle = lower(target && target.title ? target.title : "");
    if (
      browserShowsInstaller(browserState) ||
      targetTitle.indexOf("convertigo flashupdate") !== -1 ||
      targetTitle.indexOf("launching application") !== -1
    ) {
      return false;
    }
    if (browserState && browserState.hasBrowser === true && browserHasRenderedDocument(browserState) !== true) {
      return false;
    }
    var viewerBaseLower = lower(normalizeEndpoint(viewerBaseUrl || ""));
    if (viewerBaseLower.length && normalizeEndpoint(targetLower).indexOf(viewerBaseLower) !== 0) {
      return false;
    }
    return true;
  }

  function ensureNgxProject(projectRef, projectName) {
    var application = null;
    try {
      application = projectRef.getMobileApplication();
    } catch (_ignoreMobileApplication) {
      application = null;
    }
    var appComponent = null;
    try {
      appComponent = application != null ? application.getApplicationComponent() : null;
    } catch (_ignoreApplicationComponent) {
      appComponent = null;
    }
    if (appComponent == null) {
      throw new Error("Project '" + projectName + "' has no mobile application component.");
    }
    var appClass = "";
    try {
      appClass = String(appComponent.getClass().getName());
    } catch (_ignoreClassName) {
      appClass = "";
    }
    if (appClass.indexOf("com.twinsoft.convertigo.beans.ngx.components.ApplicationComponent") !== 0) {
      throw new Error("Project '" + projectName + "' is not an NGX application project.");
    }
  }

  function rootPageSegment(projectRef) {
    try {
      var mobileApplication = projectRef.getMobileApplication();
      var appComponent = mobileApplication != null ? mobileApplication.getApplicationComponent() : null;
      var rootPage = appComponent != null && appComponent.getRootPage ? appComponent.getRootPage() : null;
      var segment = rootPage != null && rootPage.getSegment ? trim(rootPage.getSegment()) : "";
      return segment.replace(/^\/+|\/+$/g, "");
    } catch (_ignoreRootPageSegment) {
      return "";
    }
  }

  function liveBuildJobName(projectRef, projectName) {
    var appName = trim(projectName);
    try {
      var mobileApplication = projectRef.getMobileApplication();
      var appComponent = mobileApplication != null ? mobileApplication.getApplicationComponent() : null;
      var parent = appComponent != null ? appComponent.getParent() : null;
      var computedName = parent != null && parent.getComputedApplicationName
        ? trim(parent.getComputedApplicationName())
        : "";
      if (computedName.length) {
        appName = computedName;
      }
    } catch (_ignoreBuildJobName) {}
    return "Live build for " + appName;
  }

  function reloadOpenViewer(editorRef, segment) {
    var reloaded = false;
    try {
      onStudioUi(function () {
        try {
          if (editorRef.selectPage) {
            editorRef.selectPage(null);
            editorRef.selectPage(segment || null);
            reloaded = true;
          }
        } catch (_ignoreSelect) {}
      }, VIEWER_UI_WAIT_MS, "the viewer reload");
    } catch (_ignoreReload) {}
    return reloaded;
  }

  function viewerShowsNothing(browserState, projectRef) {
    if (!browserState || browserState.hasBrowser !== true || browserState.hasError === true) {
      return false;
    }
    var url = lower(browserState.currentUrl || browserState.locationHref || "");
    if (!url.length || url === "about:blank") {
      return true;
    }
    if (browserState.appRootHydrated === true || compactText(browserState.bodyTextSample || "").length > 0 ||
      compactText(browserState.statusText || "").length > 0 || browserState.progress > 0) {
      return false;
    }
    return readLiveBuildJob(liveBuildJobName(projectRef, String(projectRef.getName()))).active !== true;
  }

  // The FlashUpdate launcher of a mobile build ("Convertigo FlashUpdate", "Launching Application", "Checking for
  // updates", a black page) never shows the application: a viewer left on it read "building" for 15 min while the dev
  // server answered, and the agent polled 20 times (PCA eval 30/10). Sent to the application root page, it showed it.
  function viewerOnLauncherPage(browserState) {
    if (!browserState || browserState.hasBrowser !== true) {
      return false;
    }
    var text = lower((browserState.title || "") + " " + (browserState.statusText || "") + " " + (browserState.bodyTextSample || ""));
    return text.indexOf("convertigo flashupdate") !== -1 || text.indexOf("checking for updates") !== -1 ||
      text.indexOf("launching application") !== -1;
  }

  function navigateOpenViewer(editorRef, url) {
    var navigated = false;
    try {
      onStudioUi(function () {
        try {
          var browser = readPrivateField(editorRef, "c8oBrowser");
          if (browser != null && browser.loadURL) {
            browser.loadURL(url);
            navigated = true;
          }
        } catch (_ignoreNavigate) {}
      }, VIEWER_UI_WAIT_MS, "the viewer navigation");
    } catch (_ignoreNavigateExec) {}
    return navigated;
  }

  function readLiveBuildJob(jobName) {
    var state = {
      supported: false,
      jobName: trim(jobName),
      active: false,
      state: "none"
    };
    try {
      var Job = Packages.org.eclipse.core.runtime.jobs.Job;
      var manager = Job.getJobManager();
      var jobs = manager.find(null);
      state.supported = true;
      for (var i = 0; i < jobs.length; i++) {
        var job = jobs[i];
        if (job == null || trim(job.getName()) !== state.jobName) {
          continue;
        }
        var jobState = Number(job.getState());
        if (jobState === Number(Job.RUNNING)) {
          state.active = true;
          state.state = "running";
          break;
        }
        if (jobState === Number(Job.WAITING)) {
          state.active = true;
          state.state = "waiting";
        } else if (jobState === Number(Job.SLEEPING) && state.state === "none") {
          state.active = true;
          state.state = "sleeping";
        }
      }
    } catch (_ignoreBuildJobState) {}
    return state;
  }

  function openStudioNgxEditor(projectRef, forceRestart, stateOnly, browserDebugPort) {
    var result = {
      requested: false,
      opened: false,
      builderLaunchRequested: false,
      browserDebugPortRequested: browserDebugPort > 0 ? browserDebugPort : 0,
      browserDebugPortApplied: false,
      browserDebugPortMatched: browserDebugPort > 0 ? false : true,
      rootPageSegment: rootPageSegment(projectRef),
      stateOnly: stateOnly === true,
      editorRef: null,
      editorState: {
        hasEditor: false,
        port: 0,
        baseUrl: "",
        currentUrl: "",
        viewerUrl: "",
        nodeUrl: "",
        browserDebugUrl: "",
        browserDevToolsJsonUrl: "",
        browserRemoteDebuggingPort: 0
      },
      message: "",
      error: ""
    };

    var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
    var studioMode = isStudioRuntime(Engine);
    if (!studioMode) {
      result.message = "Studio mode required";
      return result;
    }

    result.requested = stateOnly !== true;

    var appComponent = null;
    try {
      var mobileApplication = projectRef.getMobileApplication();
      appComponent = mobileApplication ? mobileApplication.getApplicationComponent() : null;
    } catch (_ignoreGetApp) {
      appComponent = null;
    }
    if (appComponent == null) {
      result.message = "Application component not found";
      return result;
    }

    try {
      var ConvertigoPlugin = Packages.com.twinsoft.convertigo.eclipse.ConvertigoPlugin;
      var C8oBrowser = Packages.com.twinsoft.convertigo.eclipse.swt.C8oBrowser;
      var NgxApplicationComponentTreeObject = Packages.com.twinsoft.convertigo.eclipse.views.projectexplorer.model.NgxApplicationComponentTreeObject;
      var Runnable = Packages.java.lang.Runnable;
      var plugin = ConvertigoPlugin.getDefault();
      if (plugin == null) {
        result.message = "Convertigo plugin is not available";
        return result;
      }

      var editorRun = onStudioUi(function () {
        try {
          var view = plugin.getProjectExplorerView ? plugin.getProjectExplorerView() : null;
          if (view == null) {
            result.message = "Project Explorer view is not available";
            return;
          }

          if (stateOnly === true) {
            var workbenchWindow = Packages.org.eclipse.ui.PlatformUI.getWorkbench().getActiveWorkbenchWindow();
            var activePage = workbenchWindow != null ? workbenchWindow.getActivePage() : null;
            var existingEditor = null;
            if (activePage != null) {
              var ApplicationComponentEditorInput = Packages.com.twinsoft.convertigo.eclipse.editors.ngx.ApplicationComponentEditorInput;
              var editorRefs = activePage.getEditorReferences();
              for (var editorIndex = 0; editorIndex < editorRefs.length; editorIndex++) {
                try {
                  var editorInput = editorRefs[editorIndex].getEditorInput();
                  if (editorInput instanceof ApplicationComponentEditorInput && editorInput.is(appComponent)) {
                    existingEditor = editorRefs[editorIndex].getEditor(false);
                    break;
                  }
                } catch (_ignoreExistingEditor) {}
              }
            }
            if (existingEditor != null) {
              result.editorRef = existingEditor;
              result.editorState = readEditorState(existingEditor);
            }
            result.browserDebugPortMatched = browserDebugPort <= 0 ||
              result.editorState.browserRemoteDebuggingPort === browserDebugPort;
            result.opened = existingEditor != null;
            result.message = existingEditor != null
              ? (result.browserDebugPortMatched
                ? "Existing NGX editor state read; no builder launch requested"
                : "Existing NGX editor uses another browser debug port; a non-state-only call is required to reconcile it")
              : "No active NGX editor found; no launch requested";
            return;
          }

          try {
            view.reloadDatabaseObject(appComponent);
          } catch (_ignoreReloadTree) {}

          var treeObject = null;
          try {
            treeObject = view.findTreeObjectByUserObject(appComponent);
          } catch (_ignoreFindTree) {
            treeObject = null;
          }
          if (treeObject == null) {
            result.message = "Unable to locate application tree object";
            return;
          }

          try {
            if (treeObject instanceof NgxApplicationComponentTreeObject) {
              if (browserDebugPort > 0) {
                C8oBrowser.setPreferredDebugPort(projectRef, browserDebugPort);
              }
              var editor = treeObject.activeEditor(false);
              if (editor != null) {
                result.editorRef = editor;
                result.editorState = readEditorState(editor);
              }
              result.browserDebugPortMatched = browserDebugPort <= 0 ||
                result.editorState.browserRemoteDebuggingPort === browserDebugPort;
              if (editor != null) {
                if (result.rootPageSegment.length && editor.selectPage) {
                  // selectPage does nothing for the page the editor already has: a viewer left blank, or on a page that
                  // shows nothing while no build runs, stayed so call after call (usage tests 29/10). It loads the base
                  // URL first.
                  if (viewerShowsNothing(readBrowserState(editor), projectRef)) {
                    editor.selectPage(null);
                    result.viewerReloaded = true;
                  }
                  editor.selectPage(result.rootPageSegment);
                }
                if (browserDebugPort > 0 && result.editorState.browserRemoteDebuggingPort !== browserDebugPort) {
                  editor.setBrowserDebugPort(browserDebugPort);
                  result.browserDebugPortApplied = true;
                  result.editorState = readEditorState(editor);
                  result.browserDebugPortMatched = result.editorState.browserRemoteDebuggingPort === browserDebugPort;
                }
                var alreadyRunning = result.editorState.port > 0 || result.editorState.viewerUrl.length > 0;
                var editorReachable = urlReachable(result.editorState.viewerUrl || result.editorState.nodeUrl, 1500);
                var shouldLaunch = result.browserDebugPortApplied === true || forceRestart === true || !alreadyRunning || !editorReachable;
                if (shouldLaunch) {
                  editor.launchBuilder(false, false);
                  result.builderLaunchRequested = true;
                }
              }
              result.opened = true;
              if (result.builderLaunchRequested) {
                result.message = forceRestart === true
                  ? "NGX editor opened and builder restart requested"
                  : "NGX editor opened and builder launch requested";
              } else {
              result.message = "NGX editor already running; reused current builder";
              }
              return;
            }
          } catch (activeError) {
            result.error = String(activeError);
          }

          try {
            if (treeObject.launchEditor) {
              treeObject.launchEditor(null);
              try {
                if (treeObject.activeEditor) {
                  var fallbackEditor = treeObject.activeEditor(false);
                  if (fallbackEditor != null) {
                    if (result.rootPageSegment.length && fallbackEditor.selectPage) {
                      fallbackEditor.selectPage(result.rootPageSegment);
                    }
                    result.editorRef = fallbackEditor;
                    result.editorState = readEditorState(fallbackEditor);
                    result.browserDebugPortMatched = browserDebugPort <= 0 ||
                      result.editorState.browserRemoteDebuggingPort === browserDebugPort;
                  }
                }
              } catch (_ignoreFallbackEditor) {}
              result.opened = true;
              result.message = "NGX editor opened";
              return;
            }
          } catch (launchError) {
            result.error = String(launchError);
          }

          if (result.error && result.error.length) {
            result.message = "Unable to open NGX editor: " + result.error;
          } else {
            result.message = "Tree object does not expose editor openers";
          }
        } catch (uiError) {
          result.error = String(uiError);
          result.message = "Unable to open NGX editor: " + result.error;
        }
      }, OPEN_EDITOR_WAIT_MS, stateOnly === true ? "the NGX editor state" : "the NGX editor opening");
      if (editorRun.ran !== true) {
        result.uiBusy = true;
        result.uiStarted = editorRun.started === true;
        result.error = "studio_ui_frozen";
        result.message = editorRun.message + (editorRun.started === true
          ? " The NGX editor began to open at the last moment: call mobile-builder-open with stateOnly true in a moment to read it."
          : " The NGX editor was " + (stateOnly === true ? "not read." : "not opened and no build was started."));
      }
    } catch (openError) {
      result.error = String(openError);
      result.message = "Unable to open NGX editor: " + result.error;
    }

    return result;
  }

  // The agent browser of the Electron Studio: a dedicated browser process, one page, about:blank until the agent navigates
  // it. Its CDP port is the system property convertigo.studio.cdp.port, which only the Electron Studio sets (the Eclipse
  // Studio keeps its JxBrowser viewer and the port of each conversation), also while that process is not running: it is
  // ready only when /json/version answers. 0 without the property.
  function studioAgentBrowserPort() {
    var raw = "";
    try {
      raw = trim(java.lang.System.getProperty("convertigo.studio.cdp.port"));
    } catch (_ignoreNoProperty) {
      raw = "";
    }
    var port = /^\d+$/.test(raw) ? parseInt(raw, 10) : 0;
    return port >= 1024 && port <= 65535 ? port : 0;
  }

  // {browserDebugUrl, browserDevToolsJsonUrl, browserRemoteDebuggingPort, live, target}: the agent browser on its port;
  // live when /json/version answers, target the page /json/list gives.
  function readStudioAgentBrowser(port) {
    var base = "http://127.0.0.1:" + port;
    var version = parseJsonText(readUrlText(base + "/json/version", 1500));
    var live = !!(version && typeof version === "object" && (version.Browser || version["Protocol-Version"] || version.webSocketDebuggerUrl));
    return {
      browserDebugUrl: base,
      browserDevToolsJsonUrl: base + "/json",
      browserRemoteDebuggingPort: port,
      live: live,
      target: live ? readDevToolsTarget(base + "/json/list", "") : null
    };
  }

  // The application on the engine: its origin and the path of the development build (devBuildState.url, the same path
  // on the development server and on the engine). The agent browser is signed in on the engine, not on the development
  // server (localUrl).
  function engineApplicationUrl(endpoint, path) {
    var p = trim(path);
    if (!p.length) {
      return "";
    }
    if (/^https?:\/\//i.test(p)) {
      return p;
    }
    var origin = /^(https?:\/\/[^\/]+)/i.exec(trim(endpoint));
    if (!origin) {
      return "";
    }
    return p.charAt(0) === "/" ? origin[1] + p : trim(endpoint).replace(/\/+$/, "") + "/" + p;
  }

  // The Electron Studio: a desktop Studio engine without Studio mode (Engine.isDesktopStudio, Convertigo 8.5). Its web
  // Studio builds the NGX application through WsBuilder, without the Eclipse editor.
  function isDesktopWebStudio(Engine, studioMode) {
    if (studioMode === true) {
      return false;
    }
    try {
      return Engine.isDesktopStudio() === true;
    } catch (_ignoreNoDesktopStudio) {
      return false;
    }
  }

  // The web Studio shows the application of a project and attaches to its development server (StudioReveal, Convertigo
  // 8.5): {status: published|not_found|unavailable|error, message, id, listening}; null on an engine without it.
  function revealWebStudioApplication(projectName) {
    var StudioReveal = null;
    try {
      StudioReveal = Packages.com.twinsoft.convertigo.engine.studio.StudioReveal;
      if (typeof StudioReveal.revealApplication !== "function") {
        StudioReveal = null;
      }
    } catch (_ignoreEngineWithoutStudioReveal) {
      StudioReveal = null;
    }
    if (StudioReveal === null) {
      return null;
    }
    try {
      var answer = JSON.parse(String(StudioReveal.revealApplication(String(projectName))));
      return { status: trim(answer.status), message: trim(answer.message), id: trim(answer.id), listening: answer.listening === true };
    } catch (revealError) {
      return { status: "error", message: String(revealError && revealError.message ? revealError.message : revealError), id: "", listening: false };
    }
  }

  // Starts the development build of a project as the Build view of the web Studio does (WsBuilder.startDevBuild, an
  // engine entry point without a client session; the open Build views follow it). An engine without it starts nothing.
  // restart false: a development build that already serves the application is kept (started false).
  function startWebStudioDevBuild(projectName, endpoint, restart) {
    var WsBuilder = null;
    try {
      WsBuilder = Packages.com.twinsoft.convertigo.engine.admin.services.studio.ngxbuilder.WsBuilder;
      if (typeof WsBuilder.startDevBuild !== "function") {
        WsBuilder = null;
      }
    } catch (_ignoreEngineWithoutStartDevBuild) {
      WsBuilder = null;
    }
    if (WsBuilder === null) {
      return { supported: false, started: false, error: "" };
    }
    try {
      return { supported: true, started: WsBuilder.startDevBuild(String(projectName), String(endpoint || ""), restart === true) === true, error: "" };
    } catch (startError) {
      return { supported: true, started: false, error: String(startError && startError.message ? startError.message : startError) };
    }
  }

  // The development build of a project in the web Studio, as the engine tells it (WsBuilder.devBuildState, an engine
  // entry point beside startDevBuild): {state:"none"} when none runs, else {state:"serving", phase ("installing",
  // "building" or "" once served), compiled ("success", "failed" or "" for the last compilation), port, url, localUrl}.
  // undefined on an engine without it: the readiness is then read from the Studio log.
  function readWebStudioDevBuild(projectName) {
    var WsBuilder = null;
    try {
      WsBuilder = Packages.com.twinsoft.convertigo.engine.admin.services.studio.ngxbuilder.WsBuilder;
      if (typeof WsBuilder.devBuildState !== "function") {
        return undefined;
      }
    } catch (_ignoreEngineWithoutDevBuildState) {
      return undefined;
    }
    try {
      var text = WsBuilder.devBuildState(String(projectName));
      if (text == null || !String(text).length) {
        return { state: "none" };
      }
      var parsed = JSON.parse(String(text));
      var port = parseInt(String(parsed.port || "0"), 10);
      return {
        state: trim(parsed.state) || "none",
        phase: trim(parsed.phase),
        compiled: trim(parsed.compiled),
        port: isNaN(port) ? 0 : port,
        url: trim(parsed.url),
        localUrl: trim(parsed.localUrl),
        // the errors of the last compilation, "file:line:column: message" (an engine without them gives none)
        errors: Array.isArray(parsed.errors) ? parsed.errors.slice(0, 20).map(function (e) { return String(e); }) : []
      };
    } catch (_ignoreUnreadableDevBuildState) {
      return undefined;
    }
  }

  function startBuildWithWsBuilder(projectName, endpoint) {
    var WsBuilder = Packages.com.twinsoft.convertigo.engine.admin.services.studio.ngxbuilder.WsBuilder;
    var JSONObject = Packages.org.codehaus.jettison.json.JSONObject;

    var payload = new JSONObject();
    payload.put("project", projectName);
    payload.put("action", "build_dev");
    var params = new JSONObject();
    params.put("endpoint", endpoint);
    payload.put("params", params);

    var ws = new WsBuilder();
    ws.onMessage(String(payload.toString()), null);
  }

  C8O.mobileBuilder.open = function (options) {
    var opts = options || {};
    var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
    var MobileBuilder = Packages.com.twinsoft.convertigo.engine.mobile.MobileBuilder;
    var EnginePropertiesManager = Packages.com.twinsoft.convertigo.engine.EnginePropertiesManager;
    var PropertyName = Packages.com.twinsoft.convertigo.engine.EnginePropertiesManager.PropertyName;

    var projectName = trim(opts.project);
    if (!projectName.length) {
      throw new Error("project is required");
    }
    var waitValue = parseBoolean(opts.wait, true);
    var stateOnlyValue = parseBoolean(opts.stateOnly, false);
    var revealValue = parseBoolean(opts.reveal, false);
    var timeoutSecValue = waitValue === true ? parseIntBounded(opts.timeoutSec, 90, 0, 600) : 0;
    var revealWaitCapApplied = false;
    if (stateOnlyValue === true && revealValue === true && waitValue === true && timeoutSecValue > 12) {
      timeoutSecValue = 12;
      revealWaitCapApplied = true;
    }
    var logsLimitValue = parseIntBounded(opts.logsLimit, 40, 5, 200);
    var forceRestartValue = parseBoolean(opts.forceRestart, false);
    var browserDebugPortValue = parseInt(String(opts.browserDebugPort || "0"), 10);
    if (isNaN(browserDebugPortValue)) {
      browserDebugPortValue = 0;
    }
    if (browserDebugPortValue !== 0 && (browserDebugPortValue < 1024 || browserDebugPortValue > 65535)) {
      throw new Error("browserDebugPort must be between 1024 and 65535");
    }
    var startedAt = java.lang.System.currentTimeMillis();
    var studioMode = isStudioRuntime(Engine);
    var webStudio = isDesktopWebStudio(Engine, studioMode);
    var webStudioBuild = null;
    // the last state of the development build of the web Studio, when its engine tells it (devBuildState)
    var webStudioDevBuild = null;

    var endpoint = normalizeEndpoint(EnginePropertiesManager.getProperty(PropertyName.APPLICATION_SERVER_CONVERTIGO_URL));
    var projectRef = Engine.theApp.databaseObjectsManager.getOriginalProjectByName(projectName);
    if (projectRef == null) {
      throw new Error("Target project not found: " + projectName);
    }
    ensureNgxProject(projectRef, projectName);
    var rootPageSegmentValue = rootPageSegment(projectRef);
    var buildJobNameValue = liveBuildJobName(projectRef, projectName);
    var editorResult = studioMode
      ? openStudioNgxEditor(projectRef, forceRestartValue, stateOnlyValue, browserDebugPortValue)
      : {
        requested: false,
        opened: false,
        builderLaunchRequested: false,
        browserDebugPortRequested: browserDebugPortValue,
        browserDebugPortApplied: false,
        browserDebugPortMatched: browserDebugPortValue <= 0,
        stateOnly: stateOnlyValue,
        editorRef: null,
        editorState: {},
        message: "Studio mode is disabled; no Studio editor interaction was attempted.",
        error: ""
      };
    var editorRef = editorResult && editorResult.editorRef ? editorResult.editorRef : null;
    // The interface thread did not take the editor work in time: nothing else is started or waited for (a build started
    // beside an editor that may still open would be a second one), and the answer says why at once.
    var studioUiBusy = studioMode && editorResult && editorResult.uiBusy === true;
    if (studioUiBusy) {
      waitValue = false;
      timeoutSecValue = 0;
    }

    var hasReusableEditor = false;
    var editorBootState = {};
    try {
      editorBootState = editorResult && editorResult.editorState ? editorResult.editorState : {};
      hasReusableEditor = editorBootState.port > 0 || String(editorBootState.viewerUrl || "").length > 0;
    } catch (_ignoreBootState) {}
    var launchedFromEditor = stateOnlyValue !== true && editorResult && editorResult.builderLaunchRequested === true;
    var reusableEditorReachable = false;
    try {
      reusableEditorReachable = urlReachable((editorBootState && (editorBootState.viewerUrl || editorBootState.nodeUrl)) || "", 1500);
    } catch (_ignoreReusableReachable) {}
    var reusedExistingBuilder = stateOnlyValue !== true && hasReusableEditor && reusableEditorReachable && !forceRestartValue && !launchedFromEditor;
    var launchRequested = launchedFromEditor === true;
    if (studioMode && stateOnlyValue !== true && !launchedFromEditor && !reusedExistingBuilder && !studioUiBusy) {
      MobileBuilder.initBuilder(projectRef);
      startBuildWithWsBuilder(projectName, endpoint);
      launchRequested = true;
    } else if (webStudio && stateOnlyValue !== true) {
      webStudioBuild = startWebStudioDevBuild(projectName, endpoint, forceRestartValue);
      launchRequested = webStudioBuild.started === true;
      // An engine that cannot start the build of its web Studio (older than WsBuilder.startDevBuild) or that refused it:
      // nothing will come to wait for, the call answers at once and says so.
      if (webStudioBuild.supported !== true || webStudioBuild.error.length) {
        waitValue = false;
        timeoutSecValue = 0;
      }
    }
    // An engine with no Studio (a server) has no development viewer: nothing will come to wait for. It answered so after
    // the whole wait, 45 s (c8o view on a server 8.4.7, 04/12); it answers at once.
    var serverEngine = !studioMode && !webStudio;
    if (serverEngine) {
      waitValue = false;
      timeoutSecValue = 0;
    }
    // reveal in the web Studio: it shows the application and attaches to its development server (the Eclipse Studio
    // opens its editor instead)
    var webStudioReveal = webStudio && revealValue === true ? revealWebStudioApplication(projectName) : null;
    var launchState = readBuilderLaunchState(projectName);
    if (launchRequested === true) {
      launchState = markBuilderLaunch(projectName);
    }
    var startupSignal = null;
    if (stateOnlyValue !== true && waitValue !== true && launchRequested === true && editorRef != null) {
      startupSignal = waitForEditorStartupSignal(editorRef, 1800);
    }

    var deadline = startedAt + (timeoutSecValue * 1000);
    var failureGraceMs = 8000;
    var firstFailureAt = 0;
    var ready = false;
    var snapshot = {
      openUrl: "",
      compiled: false,
      failed: false,
      building: false,
      compileErrors: [],
      lines: [],
      query: {}
    };
    var editorState = startupSignal && startupSignal.editorState ? startupSignal.editorState : readEditorState(editorRef);
    var browserState = startupSignal && startupSignal.browserState ? startupSignal.browserState : readBrowserState(editorRef);
    var buildJobState = studioMode
      ? readLiveBuildJob(buildJobNameValue)
      : { supported: false, jobName: buildJobNameValue, active: false, state: "none" };
    var buildJobObserved = buildJobState.active === true;
    var previousBuildJobActive = buildJobState.active === true;
    var buildJobFinishedObservedAt = 0;
    var generationState = C8O.mobileBuilderCycle.readState(projectName);
    var pendingBuildCycleId = generationState.id || 0;
    var pendingBuildTimestamp = (
      generationState.status === "pending" ||
      generationState.status === "changed"
    ) ? generationState.startedAt : 0;
    var pendingBuildRequestedAt = generationState.startedAt || 0;
    var generationNoChange = generationState.status === "no_change";
    var generationFailed = generationState.status === "failed";
    var terminalBuildObserved = false;
    var viewerHydrating = false;
    var idleViewerWithoutApp = false;
    var viewerLauncherLeft = false;
    var viewerLauncherHome = "";
    var readinessDecision = {
      ready: false,
      viewerReady: false,
      browserControlReady: false,
      compileBlocking: false,
      compileState: "unknown",
      readyReason: ""
    };
    var buildSettleDeadline = waitValue === true
      ? Math.min(deadline, startedAt + BUILD_CYCLE_SETTLE_MS)
      : startedAt;
    // The Studio browser the agent drives (js/browser_reach.js): its CDP endpoint is probed while it does not answer,
    // every BROWSER_PROBE_MS at most; refused with the viewer open, the wait does not go on for it.
    var probeAgentBrowserPort = studioMode ? 0 : studioAgentBrowserPort();
    var browserReach = null;
    var browserReachAt = 0;
    var browserUnreachable = false;
    function browserProbeEndpoint(currentEditorState) {
      if (probeAgentBrowserPort > 0) {
        return "http://127.0.0.1:" + probeAgentBrowserPort;
      }
      if (browserDebugPortValue > 0) {
        return "http://127.0.0.1:" + browserDebugPortValue;
      }
      return currentEditorState && currentEditorState.browserDebugUrl ? trim(currentEditorState.browserDebugUrl) : "";
    }
    function checkBrowserReach(currentEditorState, force) {
      var probeEndpoint = browserProbeEndpoint(currentEditorState);
      var viewerOpen = probeAgentBrowserPort > 0 || (currentEditorState && currentEditorState.hasEditor === true);
      if (!probeEndpoint.length || !viewerOpen || (browserReach && browserReach.ok === true)) {
        browserUnreachable = false;
        return;
      }
      var now = java.lang.System.currentTimeMillis();
      if (force === true || browserReach === null || now - browserReachAt >= BROWSER_PROBE_MS) {
        browserReach = C8O.browserReach.probe(probeEndpoint, 1500);
        browserReach.endpoint = probeEndpoint;
        browserReachAt = now;
      }
      browserUnreachable = browserReach.ok !== true;
    }

    function syncGenerationState() {
      var current = C8O.mobileBuilderCycle.readState(projectName);
      if (!(current.id > 0)) {
        return;
      }
      if (current.id !== pendingBuildCycleId) {
        pendingBuildCycleId = current.id;
        pendingBuildRequestedAt = current.startedAt || 0;
        terminalBuildObserved = false;
        buildJobObserved = buildJobState.active === true;
        buildJobFinishedObservedAt = 0;
      }
      generationState = current;
      generationNoChange = current.status === "no_change";
      generationFailed = current.status === "failed";
      pendingBuildTimestamp = (
        current.status === "pending" ||
        current.status === "changed"
      ) ? current.startedAt : 0;
      if (generationNoChange || generationFailed) {
        C8O.mobileBuilderCycle.clear(projectName, current.id);
      }
    }

    // The web Studio: the state of its development build comes from the engine (devBuildState), not from an Eclipse
    // editor or viewer; the Studio log only gives the errors of a failed compilation.
    function refreshWebStudioState(devState) {
      webStudioDevBuild = devState;
      var serving = devState.state === "serving";
      var phase = serving ? devState.phase : "";
      var compiled = serving ? devState.compiled : "";
      var served = serving && phase === "" && compiled === "success";
      var failed = serving && phase === "" && compiled === "failed";
      var building = serving ? !served && !failed : (launchRequested === true && java.lang.System.currentTimeMillis() < startedAt + BUILDER_STARTUP_GRACE_MS);
      snapshot = {
        openUrl: serving ? (devState.localUrl || "") : "",
        port: serving ? devState.port : 0,
        compiled: served,
        failed: failed,
        building: building,
        terminal: served || failed,
        compileErrors: [],
        lines: [],
        query: {}
      };
      if (failed) {
        var logs = collectBuilderLogs(projectName, launchState != null && launchState.requestedAt > 0 ? launchState.requestedAt : startedAt - 600000,
          logsLimitValue, false, { keepLast: true });
        // The errors of the last compilation come from the engine (devBuildState.errors): the Studio log prints them once,
        // at the compilation, and a later call read only "Application bundle generation failed" (CRM 12/11). An engine
        // without them: the errors found in the log, as before.
        var engineErrors = (devState.errors || []).map(engineCompileError);
        snapshot.compileErrors = engineErrors.length ? engineErrors : (logs.compileErrors || []);
        snapshot.lines = logs.lines || [];
        snapshot.query = logs.query || {};
      }
      readinessDecision = {
        ready: served,
        viewerReady: served,
        browserControlReady: false,
        compileBlocking: building,
        compileState: failed ? "failed" : (building ? "building" : (served ? "success" : "unknown")),
        readyReason: served ? "compiled" : ""
      };
      return served;
    }

    function refreshCurrentState() {
      if (webStudio) {
        var devState = readWebStudioDevBuild(projectName);
        if (devState !== undefined) {
          return refreshWebStudioState(devState);
        }
      }
      syncGenerationState();
      snapshot = webStudio
        ? collectBuilderLogs(
          projectName,
          launchState != null && launchState.requestedAt > 0 ? launchState.requestedAt : startedAt - 600000,
          logsLimitValue,
          false,
          { keepLast: true }
        )
        : collectBuilderLogs(
          projectName,
          pendingBuildTimestamp > 0 ? pendingBuildTimestamp : startedAt,
          logsLimitValue,
          pendingBuildTimestamp > 0
        );
      editorState = readEditorState(editorRef);
      browserState = readBrowserState(editorRef);
      checkBrowserReach(editorState, false);
      buildJobState = studioMode
        ? readLiveBuildJob(buildJobNameValue)
        : { supported: false, jobName: buildJobNameValue, active: false, state: "none" };
      var buildJobActive = buildJobState.active === true;
      if (pendingBuildTimestamp > 0 && snapshot.terminal === true) {
        terminalBuildObserved = true;
        buildJobObserved = true;
      }
      if (buildJobActive) {
        buildJobObserved = true;
      } else if (previousBuildJobActive && buildJobFinishedObservedAt === 0) {
        buildJobFinishedObservedAt = java.lang.System.currentTimeMillis();
      }
      previousBuildJobActive = buildJobActive;
      if (pendingBuildTimestamp > 0 && (
        terminalBuildObserved === true ||
        (buildJobObserved === true && buildJobActive !== true)
      )) {
        var clearedPendingBuild = C8O.mobileBuilderCycle.clear(projectName, pendingBuildCycleId);
        if (clearedPendingBuild) {
          pendingBuildTimestamp = 0;
        } else {
          var newerGenerationState = C8O.mobileBuilderCycle.readState(projectName);
          if (newerGenerationState.id > 0 && newerGenerationState.id !== pendingBuildCycleId) {
            generationState = newerGenerationState;
            pendingBuildCycleId = newerGenerationState.id;
            pendingBuildTimestamp = newerGenerationState.startedAt;
            pendingBuildRequestedAt = newerGenerationState.startedAt;
            terminalBuildObserved = false;
            buildJobObserved = buildJobActive;
            buildJobFinishedObservedAt = 0;
          } else {
            pendingBuildTimestamp = 0;
          }
        }
      }
      var waitingForScheduledCycle = buildJobState.supported === true &&
        waitValue === true &&
        generationNoChange !== true &&
        java.lang.System.currentTimeMillis() < buildSettleDeadline &&
        buildJobObserved !== true;
      var waitingForGeneration = generationState.supported === true &&
        generationState.status === "pending";
      var waitingForPendingCycle = studioMode === true &&
        pendingBuildTimestamp > 0 &&
        java.lang.System.currentTimeMillis() < buildSettleDeadline &&
        (
          generationState.supported !== true ||
          generationState.status === "changed"
        ) &&
        terminalBuildObserved !== true &&
        buildJobObserved !== true;
      var waitingForViewerReload = buildJobFinishedObservedAt > 0 &&
        java.lang.System.currentTimeMillis() < buildJobFinishedObservedAt + 500;
      var builderProcessAlive = editorState && editorState.builderProcessAlive === true;
      if (builderProcessAlive && launchState != null) {
        markBuilderProcessObserved(projectName, launchState);
      }
      var waitingForRecentLaunch = launchState != null &&
        launchState.processObserved !== true &&
        java.lang.System.currentTimeMillis() < launchState.requestedAt + BUILDER_STARTUP_GRACE_MS;
      if (!snapshot.openUrl.length && editorState.viewerUrl.length) {
        snapshot.openUrl = editorState.viewerUrl;
      }
      if (!(snapshot.port > 0) && editorState.port > 0) {
        snapshot.port = editorState.port;
      }
      if (browserState.currentUrl.length && !snapshot.openUrl.length && lower(browserState.currentUrl) !== "about:blank") {
        snapshot.openUrl = browserState.currentUrl;
      }
      if (buildJobState.supported !== true && !snapshot.building && (
        (editorState && editorState.hasEditor && (editorState.port > 0 || editorState.viewerUrl.length > 0 || lower(editorState.currentUrl || "") !== "about:blank")) ||
        (stateOnlyValue !== true && editorResult && editorResult.opened === true) ||
        browserHasVisibleDocument(browserState) ||
        browserState.progress > 0
      )) {
        snapshot.building = true;
      }
      if (generationFailed) {
        snapshot.failed = true;
        snapshot.building = false;
        pushCompileError(snapshot, {
          time: "",
          level: "ERROR",
          category: "MobileBuilder",
          message: generationState.error || "Mobile source generation failed.",
          extra: ""
        });
      } else if (builderProcessAlive || waitingForRecentLaunch || buildJobActive || waitingForGeneration || waitingForScheduledCycle || waitingForPendingCycle || waitingForViewerReload) {
        snapshot.building = true;
        snapshot.failed = false;
      } else if (buildJobState.supported === true && launchRequested === true && buildJobObserved !== true) {
        snapshot.building = true;
      }
      if (browserState.hasError === true && !buildJobActive && !waitingForGeneration && !waitingForScheduledCycle && !waitingForPendingCycle && !waitingForViewerReload) {
        snapshot.failed = true;
        pushCompileError(snapshot, {
          time: "",
          level: "ERROR",
          category: "Loader",
          message: browserState.errorText || browserState.statusText || browserState.bodyTextSample || "Compilation failed, please fix this error and reload the page.",
          extra: browserState.title || browserState.locationHref || browserState.currentUrl || ""
        });
      }
      var candidateNodeUrl = (snapshot.port != null && snapshot.port > 0) ? ("http://localhost:" + snapshot.port) : "";
      var candidateUrl = snapshot.openUrl.length ? snapshot.openUrl : candidateNodeUrl;
      var candidateViewerBaseUrl = deriveViewerBaseUrl(candidateUrl, candidateNodeUrl);
      var currentDebugPort = editorState && editorState.browserRemoteDebuggingPort
        ? Number(editorState.browserRemoteDebuggingPort)
        : parsePortFromUrl(editorState && editorState.browserDebugUrl ? editorState.browserDebugUrl : "");
      var currentDebugPortMatched = browserDebugPortValue <= 0 || currentDebugPort === browserDebugPortValue;
      var currentBrowserControlReady = currentDebugPortMatched && isBrowserControlReady(editorState, browserState, candidateViewerBaseUrl);
      var candidateReachable = candidateUrl.length > 0 && urlReachable(candidateUrl, 1500);
      if (candidateReachable && !viewerLauncherLeft && editorRef != null && viewerOnLauncherPage(browserState)) {
        viewerLauncherHome = deriveViewerHomeUrl(candidateViewerBaseUrl, candidateUrl, rootPageSegmentValue);
        if (viewerLauncherHome.length && navigateOpenViewer(editorRef, viewerLauncherHome)) {
          viewerLauncherLeft = true;
          browserState = readBrowserState(editorRef);
        }
      }
      var currentViewerReady = candidateReachable &&
        hasViewerReadyEvidence(snapshot, editorState, browserState, candidateNodeUrl) === true;
      var waitingForViewerHydration = waitValue === true &&
        candidateReachable &&
        browserState && browserState.hasBrowser === true &&
        browserState.hasError !== true &&
        browserShowsInstaller(browserState) !== true &&
        browserHasRenderedDocument(browserState) !== true;
      viewerHydrating = waitingForViewerHydration;
      if (waitingForViewerHydration) {
        snapshot.building = true;
      }
      // stateOnly never reloads the viewer. A live builder with no build or generation to wait for and a viewer that
      // does not show the application read "building" until the timeout, call after call: four waits of 46 s while a
      // call without stateOnly answered ready at once (usage tests 29/10).
      idleViewerWithoutApp = stateOnlyValue === true && builderProcessAlive && buildJobState.supported === true &&
        !buildJobActive && !waitingForGeneration && !waitingForScheduledCycle && !waitingForPendingCycle &&
        !waitingForViewerReload && !waitingForRecentLaunch && snapshot.failed !== true && currentViewerReady !== true;
      readinessDecision = classifyReadiness({
        viewerReady: currentViewerReady,
        browserControlReady: currentBrowserControlReady,
        browserUnreachable: browserUnreachable,
        failed: snapshot.failed === true,
        compileSucceeded: snapshot.compiled === true,
        generationNoChange: generationNoChange === true,
        buildActive: buildJobActive,
        waitingForGeneration: waitingForGeneration,
        waitingForScheduledCycle: waitingForScheduledCycle,
        waitingForPendingCycle: waitingForPendingCycle,
        waitingForViewerReload: waitingForViewerReload,
        waitingForViewerHydration: waitingForViewerHydration,
        reportedBuilding: snapshot.building === true
      });
      return readinessDecision.ready === true;
    }

    ready = refreshCurrentState();
    var stateOnlyStopped = stateOnlyValue === true &&
      ready !== true &&
      snapshot.failed !== true &&
      snapshot.building !== true;

    var idleSince = 0;
    var idleViewerReloaded = false;
    while (waitValue === true && !ready && !stateOnlyStopped && java.lang.System.currentTimeMillis() < deadline) {
      // the interface thread stopped answering while the call waited: the answer says so instead of waiting on
      if (studioMode && studioUiFrozen !== null) {
        break;
      }
      ready = refreshCurrentState();
      if (ready) {
        break;
      }
      if (idleViewerWithoutApp) {
        idleSince = idleSince || java.lang.System.currentTimeMillis();
        if (java.lang.System.currentTimeMillis() - idleSince >= IDLE_VIEWER_STOP_MS) {
          // The answer that pointed to a call without stateOnly was ignored: the agent kept polling and sleeping
          // (usage tests 29/10). The open viewer loads the root page once (no build, no new editor), then the wait
          // goes on; still nothing after that, the wait stops.
          if (!idleViewerReloaded && editorRef != null) {
            idleViewerReloaded = reloadOpenViewer(editorRef, rootPageSegmentValue);
            idleSince = 0;
            continue;
          }
          break;
        }
      } else {
        idleSince = 0;
      }
      stateOnlyStopped = stateOnlyValue === true &&
        snapshot.failed !== true &&
        snapshot.building !== true;
      if (stateOnlyStopped) {
        break;
      }
      // The browser does not answer and no build is running: nothing to wait for, the answer says so at once.
      if (browserUnreachable && readinessDecision.compileBlocking !== true) {
        break;
      }
      if (snapshot.failed === true) {
        if (snapshot.terminal === true) {
          break;
        }
        if (!(firstFailureAt > 0)) {
          firstFailureAt = java.lang.System.currentTimeMillis();
        } else if ((java.lang.System.currentTimeMillis() - firstFailureAt) >= failureGraceMs) {
          break;
        }
      } else {
        firstFailureAt = 0;
      }
      try {
        java.lang.Thread.sleep(800);
      } catch (_ignoreSleep) {}
    }

    if (!ready) {
      ready = refreshCurrentState();
    }
    if (ready || snapshot.failed === true || (
      launchState != null &&
      launchState.processObserved === true &&
      !(editorState && editorState.builderProcessAlive === true)
    ) || (
      launchState != null &&
      java.lang.System.currentTimeMillis() >= launchState.requestedAt + BUILDER_STARTUP_GRACE_MS
    )) {
      clearBuilderLaunch(projectName);
      launchState = null;
    }

    var finishedAt = java.lang.System.currentTimeMillis();
    var elapsedMs = finishedAt - startedAt;
    var viewerUrl = snapshot.openUrl || "";
    var port = snapshot.port != null ? parseInt(snapshot.port, 10) : 0;
    if (!(port > 0)) {
      port = parsePortFromUrl(viewerUrl);
    }
    var nodeUrl = port > 0 ? ("http://localhost:" + port) : "";
    if (!viewerUrl.length && nodeUrl.length) {
      viewerUrl = nodeUrl;
    }
    var viewerBaseUrl = deriveViewerBaseUrl(viewerUrl, nodeUrl);
    // The agent browser of the Electron Studio (none in the Eclipse Studio).
    var agentBrowserPort = studioMode ? 0 : studioAgentBrowserPort();
    var agentBrowser = agentBrowserPort > 0 ? readStudioAgentBrowser(agentBrowserPort) : null;
    var engineAppUrl = webStudioDevBuild !== null && webStudioDevBuild.state === "serving" ? engineApplicationUrl(endpoint, webStudioDevBuild.url) : "";
    if (agentBrowser !== null && engineAppUrl.length) {
      // The URL the agent browser opens: the application on the engine, where it is signed in as the Studio; never the
      // development server (localUrl).
      viewerBaseUrl = engineAppUrl;
      viewerUrl = engineAppUrl;
    } else if (webStudioDevBuild !== null && webStudioDevBuild.state === "serving" && webStudioDevBuild.localUrl.length) {
      // the application on the development server of the web Studio, as its engine serves it
      viewerBaseUrl = webStudioDevBuild.localUrl;
    }
    var viewerHomeUrl = deriveViewerHomeUrl(viewerBaseUrl, viewerUrl, rootPageSegmentValue);
    if (!viewerUrl.length && viewerHomeUrl.length) {
      viewerUrl = viewerHomeUrl;
    }
    var browserDebugUrl = editorState && editorState.browserDebugUrl ? editorState.browserDebugUrl : "";
    var browserDevToolsJsonUrl = editorState && editorState.browserDevToolsJsonUrl ? editorState.browserDevToolsJsonUrl : "";
    var browserDevToolsWebSocketUrl = editorState && editorState.browserDevToolsWebSocketUrl ? editorState.browserDevToolsWebSocketUrl : "";
    var browserDevToolsTarget = editorState && editorState.browserDevToolsTarget ? editorState.browserDevToolsTarget : null;
    var browserRemoteDebuggingPort = editorState && editorState.browserRemoteDebuggingPort ? editorState.browserRemoteDebuggingPort : parsePortFromUrl(browserDebugUrl);
    var browserDebugPortMatched = browserDebugPortValue <= 0 || browserRemoteDebuggingPort === browserDebugPortValue;
    var browserControlReady = browserDebugPortMatched && isBrowserControlReady(editorState, browserState, viewerBaseUrl);
    var browserControlUrl = browserControlTargetUrl(editorState, browserState);
    if (agentBrowser !== null) {
      // The port of the property is the one the agent host attaches to: the port a conversation asked has no effect in the
      // Electron Studio, so it counts as matched. Ready once the browser answers: the agent navigates its page itself.
      browserDebugUrl = agentBrowser.browserDebugUrl;
      browserDevToolsJsonUrl = agentBrowser.browserDevToolsJsonUrl;
      browserRemoteDebuggingPort = agentBrowser.browserRemoteDebuggingPort;
      browserDevToolsTarget = agentBrowser.target;
      browserDevToolsWebSocketUrl = agentBrowser.target && agentBrowser.target.webSocketDebuggerUrl ? agentBrowser.target.webSocketDebuggerUrl : "";
      browserDebugPortMatched = true;
      browserControlReady = agentBrowser.live === true;
      browserControlUrl = agentBrowser.target && agentBrowser.target.url ? agentBrowser.target.url : "";
    }
    var viewerReady = readinessDecision && readinessDecision.viewerReady === true;
    var compileState = readinessDecision && readinessDecision.compileState ? readinessDecision.compileState : "unknown";
    var readyReason = readinessDecision && readinessDecision.readyReason ? readinessDecision.readyReason : "";

    var viewerOnLauncher = ready !== true && viewerOnLauncherPage(browserState);
    var waited = waitValue === true && timeoutSecValue > 0;
    if (snapshot.compileErrors && snapshot.compileErrors.length && withGeneratedLines) {
      snapshot.compileErrors = withGeneratedLines(snapshot.compileErrors, function (path, line) { return generatedSourceLine(projectName, path, line); });
    }
    var status = ready
      ? "ready"
      : (snapshot.failed === true
        ? "compile_error"
        : (snapshot.building === true
          ? "building"
          : (launchRequested === true
            ? (waited ? "timeout" : "starting")
            : "stopped")));
    // The CDP endpoint the agent drives does not answer while the builder runs: said at once, with its cause.
    var browserControlError = "";
    if (status !== "stopped") {
      checkBrowserReach(editorState, !(browserReach && browserReach.ok === true));
      if (browserUnreachable && browserReach) {
        browserControlReady = false;
        browserControlError = C8O.browserReach.errorText(browserReach.endpoint, browserReach.cause);
      }
    }
    var message = ready
      ? (compileState === "success"
        ? "Mobile builder compilation and viewer are ready."
        : (compileState === "not_required"
          ? "Mobile builder viewer is ready; source generation reported no changes."
          : (browserControlReady
            ? "Mobile builder viewer and browser control are ready; compilation completion was not observed."
            : "Mobile builder viewer is ready; compilation completion was not observed.")))
      : (status === "compile_error"
        ? (
          snapshot.compileErrors && snapshot.compileErrors.length
            ? ("Mobile builder compile failed: " + compactText((snapshot.compileErrors[0].message || "") + " " + (snapshot.compileErrors[0].extra || "")) +
              (snapshot.compileErrors[0].generatedLine
                ? " Generated line " + snapshot.compileErrors[0].generatedFile + ": " + snapshot.compileErrors[0].generatedLine +
                  " Fix the bean that wrote it (an action, a custom action or a script of that page) and build again: the generated sources come from the beans."
                : ""))
            : "Mobile builder compile failed before exposing the browser URL."
        )
        : (status === "building"
          ? (
            idleViewerWithoutApp
              ? "No build is running and the Studio viewer does not show the application; stateOnly does not reload it. " +
                "Call mobile-builder-open with stateOnly false and wait true: it opens the application root page in the viewer."
              : viewerHydrating
              ? "Mobile builder is reachable, but the application DOM is still loading in the Studio viewer."
              : (browserState && compactText(browserState.statusText || "").length
              ? ("Mobile builder is still building: " + compactText(browserState.statusText))
              : (waitValue === true
                ? (viewerHomeUrl.length
                  ? "Mobile builder is still building; the viewer URL is available, but compilation did not reach a terminal state before the timeout. Call mobile-builder-open again with stateOnly true and wait true."
                  : "Mobile builder is still building and did not expose the browser URL before the timeout. Call mobile-builder-open again with stateOnly true and wait true.")
                : "Mobile builder is building; call again with wait=true or stateOnly=true to poll readiness."))
          )
          : (status === "starting"
            ? "Mobile builder launch requested; returning without waiting for readiness."
            : (status === "stopped"
              ? "No running mobile builder viewer was detected."
            : "Mobile builder start timed out before detecting the browser URL."))));
    var nextAction = status === "stopped"
      ? {
        tool: "mobile-builder-open",
        arguments: {
          project: projectName,
          stateOnly: false,
          wait: false
        }
      }
      : (status === "building" && idleViewerWithoutApp
        ? { tool: "mobile-builder-open", arguments: { project: projectName, stateOnly: false, wait: true } }
        : null);
    if (viewerOnLauncher && status !== "compile_error") {
      message = "The Studio viewer shows the Convertigo FlashUpdate launcher page (" +
        compactText(browserState.currentUrl || browserState.locationHref || "") + "), not the application" +
        (viewerLauncherLeft ? ", and stayed on it after it was sent to " + viewerLauncherHome : "") +
        ". Call mobile-builder-open with forceRestart true; polling with stateOnly does not leave that page.";
      nextAction = { tool: "mobile-builder-open", arguments: { project: projectName, forceRestart: true, wait: true, timeoutSec: 45 } };
    } else if (viewerLauncherLeft) {
      message = message + " The viewer was on the Convertigo FlashUpdate launcher page and was sent to " + viewerLauncherHome +
        (ready ? "." : ": call mobile-builder-open with stateOnly true and wait true to read the application.");
    }
    if (webStudio) {
      message = message + (webStudioBuild === null
        ? " Web Studio: the state of its development build was read; no build was started (stateOnly)."
        : (webStudioBuild.supported !== true
          ? " Web Studio: this engine cannot start the development build of its web Studio; start it from the Build view of the Studio."
          : (webStudioBuild.error.length
            ? " Web Studio: the development build could not be started: " + webStudioBuild.error
            : (webStudioBuild.started === true
              ? " Web Studio: the development build was started, as from the Build view of the Studio."
              : " Web Studio: the development build already serves the application (forceRestart true starts it again)."))));
    } else if (serverEngine) {
      message = "This engine runs no Studio (a server): it has no development viewer to open or wait for. The viewer of " +
        "an application runs in a Studio.";
      nextAction = null;
    }
    // The measured runs proved their pages with dozens of Playwright calls by hand (72 in one run), never browser-verify.
    if (ready && (compileState === "success" || compileState === "not_required") && !browserControlError.length) {
      message = message + " To prove what a page shows, call browser-verify {url, paths}: one call, a verifier drives this " +
        "viewer and answers what it saw with screenshots, instead of many browser calls by hand.";
    }
    if (studioUiBusy) {
      message = editorResult.message + " " + message;
      nextAction = { tool: "mobile-builder-open", arguments: { project: projectName, stateOnly: editorResult.uiStarted === true, wait: false } };
    } else if (studioMode && studioUiFrozen !== null) {
      message = studioUiFrozen.message + " " + message;
    }
    var publicEditorResult = {
      requested: editorResult && editorResult.requested === true,
      opened: editorResult && editorResult.opened === true,
      builderLaunchRequested: editorResult && editorResult.builderLaunchRequested === true,
      stateOnly: editorResult && editorResult.stateOnly === true,
      message: editorResult && editorResult.message ? editorResult.message : "",
      error: editorResult && editorResult.error ? editorResult.error : "",
      uiBusy: studioUiBusy === true || (studioMode && studioUiFrozen !== null)
    };

    var builderState = {
      status: status,
      project: projectName,
      message: message,
      ready: ready,
      viewerReady: viewerReady,
      viewerHydrating: viewerHydrating,
      viewerOnLauncherPage: viewerOnLauncher,
      viewerLauncherLeft: viewerLauncherLeft,
      compileState: compileState,
      buildObserved: buildJobObserved === true || terminalBuildObserved === true,
      readyReason: readyReason,
      launched: stateOnlyValue !== true,
      launchRequested: launchRequested,
      reusedBuild: reusedExistingBuilder,
      wait: waitValue,
      waited: waited,
      revealWaitCapApplied: revealWaitCapApplied,
      stateOnly: stateOnlyValue,
      studioMode: studioMode === true,
      webStudio: webStudio === true,
      webStudioBuild: webStudioBuild,
      webStudioReveal: webStudioReveal,
      webStudioDevBuild: webStudioDevBuild,
      threadAlive: ready || status === "building" || status === "starting",
      timeoutSec: timeoutSecValue,
      elapsedMs: elapsedMs,
      startedAt: startedAt,
      finishedAt: finishedAt,
      endpoint: endpoint,
      baseUrl: viewerBaseUrl,
      viewerUrl: viewerUrl,
      viewerBaseUrl: viewerBaseUrl,
      viewerHomeUrl: viewerHomeUrl,
      port: port,
      nodeUrl: nodeUrl,
      browserDebugUrl: browserDebugUrl,
      browserDevToolsJsonUrl: browserDevToolsJsonUrl,
      browserDevToolsWebSocketUrl: browserDevToolsWebSocketUrl,
      browserDevToolsTarget: browserDevToolsTarget,
      browserRemoteDebuggingPort: browserRemoteDebuggingPort,
      browserDebugPortRequested: browserDebugPortValue,
      browserDebugPortApplied: editorResult && editorResult.browserDebugPortApplied === true,
      browserDebugPortMatched: browserDebugPortMatched,
      browserControlReady: browserControlReady,
      browserControlTargetUrl: browserControlUrl,
      browserControlHint: browserControlError.length
        ? C8O.browserReach.INSTRUCTION
        : serverEngine
        ? ""
        : status === "stopped"
        ? "No builder runtime is active. Call mobile-builder-open once with stateOnly=false and wait=false, continue other work, then poll readiness."
        : agentBrowser !== null
        ? (agentBrowser.live !== true
          ? "The agent browser of the Electron Studio does not answer on " + agentBrowser.browserDebugUrl + " yet (the Studio starts it, and restarts it within 10 s " +
            "when it stops): call mobile-builder-open again with stateOnly=true before using the Playwright tools."
          : "Use the Playwright tools on the agent browser of the Electron Studio: one existing page" + (browserControlUrl.length ? " (now on " + browserControlUrl + ")" : "") +
            ". Navigate that page to viewerHomeUrl once status is ready, then snapshot, click and evaluate on it. Do not open a new tab or page (not " +
            "supported), never close it or the browser, and do not run ad hoc Node or CDP scripts. If the tools are unavailable, report the configuration problem.")
        : (browserDebugUrl.length
        ? (!browserDebugPortMatched
          ? "Studio JxBrowser is not using the managed CDP port yet. Retry mobile-builder-open after the Studio classes are updated; do not use Playwright until browserDebugPortMatched is true."
          : (browserControlReady && browserDebugPortValue <= 0
            ? "No managed browser is attached to this MCP client (browserDebugPortRequested is 0), so a generic Playwright MCP cannot reach the Studio JxBrowser. Smoke the viewer by navigating your own browser tool to viewerHomeUrl, in a browser profile that holds no session of another Studio on localhost."
            : browserControlReady
            ? "Use the existing Studio JxBrowser CDP target through Playwright/browser-control MCP; do not create a new browser tab/page or run ad hoc Node/CDP scripts. If those MCP tools are unavailable or stale, report the configuration problem."
            : "Studio JxBrowser CDP exists, but the current target is still the loader/about:blank. Poll mobile-builder-open with stateOnly=true and wait=true before using Playwright/browser-control."))
        : ""),
      nextAction: nextAction,
      editor: publicEditorResult,
      editorOpened: publicEditorResult.opened === true,
      browser: {
        currentUrl: browserState && browserState.currentUrl ? browserState.currentUrl : "",
        locationHref: browserState && browserState.locationHref ? browserState.locationHref : "",
        title: browserState && browserState.title ? browserState.title : "",
        statusText: browserState && browserState.statusText ? browserState.statusText : "",
        errorText: browserState && browserState.errorText ? browserState.errorText : "",
        bodyTextSample: browserState && browserState.bodyTextSample ? browserState.bodyTextSample : "",
        appRootHydrated: browserState && browserState.appRootHydrated === true,
        appRootChildCount: browserState && browserState.appRootChildCount ? browserState.appRootChildCount : 0,
        progress: browserState && browserState.progress ? browserState.progress : 0
      },
      build: {
        supported: buildJobState && buildJobState.supported === true,
        jobName: buildJobNameValue,
        active: buildJobState && buildJobState.active === true,
        state: buildJobState && buildJobState.state ? buildJobState.state : "none",
        processAlive: editorState && editorState.builderProcessAlive === true,
        launchRequestedAt: launchState && launchState.requestedAt ? launchState.requestedAt : 0,
        observed: buildJobObserved === true,
        finishedAtObserved: buildJobFinishedObservedAt,
        requestedAt: pendingBuildRequestedAt,
        terminalObserved: terminalBuildObserved === true,
        generation: {
          supported: generationState && generationState.supported === true,
          id: generationState && generationState.id ? generationState.id : 0,
          status: generationState && generationState.status ? generationState.status : "none",
          startedAt: generationState && generationState.startedAt ? generationState.startedAt : 0,
          completedAt: generationState && generationState.completedAt ? generationState.completedAt : 0,
          changedFileCount: generationState && generationState.changedFileCount ? generationState.changedFileCount : 0,
          noChange: generationNoChange === true,
          failed: generationFailed === true,
          error: generationState && generationState.error ? generationState.error : ""
        }
      },
      compileErrors: snapshot.compileErrors || [],
      logs: snapshot.lines || [],
      logQuery: snapshot.query || {}
    };
    // The output schema types this as an object: clients that validate structured content (Vibe,
    // the MCP Python SDK) reject the whole call when it is null, so leave it out when there is none.
    if (builderState.browserDevToolsTarget == null) {
      delete builderState.browserDevToolsTarget;
    }
    if (browserControlError.length) {
      builderState.browserControlError = browserControlError;
      builderState.message = builderState.message + " Browser control: " + browserControlError + ".";
    }
    return builderState;
  };
})();

var openMobileBuilderResult = C8O.mobileBuilder.open({
  project: project,
  timeoutSec: (typeof timeoutSec !== "undefined") ? timeoutSec : 90,
  logsLimit: (typeof logsLimit !== "undefined") ? logsLimit : 40,
  forceRestart: (typeof forceRestart !== "undefined") ? forceRestart : false,
  browserDebugPort: (typeof browserDebugPort !== "undefined") ? browserDebugPort : 0,
  wait: (typeof wait !== "undefined") ? wait : true,
  stateOnly: (typeof stateOnly !== "undefined") ? stateOnly : false,
  reveal: (typeof reveal !== "undefined") ? reveal : false
});
if (openMobileBuilderResult && C8O.uiReveal && C8O.uiReveal.enabled((typeof reveal !== "undefined") ? reveal : false, false) === true) {
  openMobileBuilderResult.reveal = C8O.uiReveal.mobileBuilder(project, openMobileBuilderResult, { reveal: true });
}
// The address of the live app, for viewer-sign-in and browser-verify called without url (js/browser_reach.js)
if (openMobileBuilderResult && C8O.browserReach && typeof C8O.browserReach.rememberViewer === "function") {
  C8O.browserReach.rememberViewer(context, project, openMobileBuilderResult);
}
// The html edit profile (js/edit_profile.js): the generated files of the pages and shared components it edits
if (openMobileBuilderResult && C8O.editProfile.current() === "html") {
  var openMobileBuilderIonicFiles = C8O.ionicRoundTrip.projectSummary(project);
  if (openMobileBuilderIonicFiles) {
    openMobileBuilderResult.ionicFiles = openMobileBuilderIonicFiles;
  }
}
var openMobileBuilderLogs = openMobileBuilderResult && openMobileBuilderResult.logs ? openMobileBuilderResult.logs : [];
var openMobileBuilderLogQuery = openMobileBuilderResult && openMobileBuilderResult.logQuery ? openMobileBuilderResult.logQuery : {};

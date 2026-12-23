/*
 * No Code form publication for lib_ConvertigoMCP.
 * Publishes a draft only through C8Oforms.APIV2_Publish, the sequence of the No Code Studio Publish button:
 * C8Oforms checks that the authenticated No Code user may publish the draft and copies its current revision
 * (C8Oforms 2.2 ignores the rev it is given), so the tool refuses a draft saved after the revision the user checked.
 * Requires js/nocode_forms.js (form read and validation, No Code token authentication).
 */

if (typeof C8O === "undefined") {
  var C8O = {};
}

C8O.nocodePublish = C8O.nocodePublish || {};

(function () {
  var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
  var HashMap = Packages.java.util.HashMap;
  var InternalHttpServletRequest = Packages.com.twinsoft.convertigo.engine.requesters.InternalHttpServletRequest;
  var InternalRequester = Packages.com.twinsoft.convertigo.engine.requesters.InternalRequester;
  var XMLUtils = Packages.com.twinsoft.convertigo.engine.util.XMLUtils;
  var JsonOutput = Packages.com.twinsoft.convertigo.engine.enums.JsonOutput;

  // The defaults of the No Code Studio "create the application" dialog.
  var DEFAULT_BACKGROUND_COLOR = "#ffffff";
  var DEFAULT_THEME_COLOR = "#0cbbe7";
  var ICON_SIZE = 512;

  function trimmed(value) {
    return value == null ? "" : String(value).trim();
  }

  function isTrue(value) {
    return value === true || trimmed(value).toLowerCase() === "true";
  }

  function callC8oSequence(project, sequence, variables) {
    var params = new HashMap();
    var projectArray = java.lang.reflect.Array.newInstance(java.lang.String, 1);
    projectArray[0] = project;
    params.put("__project", projectArray);
    params.put("__sequence", sequence);
    params.put("__context", "syncContext_" + java.util.UUID.randomUUID());
    var keys = Object.keys(variables || {});
    for (var i = 0; i < keys.length; i++) {
      if (variables[keys[i]] != null) {
        params.put(keys[i], variables[keys[i]]);
      }
    }
    // read once: the engine removes context from the scope when the sequence of the call ends, which a publication
    // running in a thread of its own (js/nocode_form_write_job.js) outlives
    var hasContext = typeof context !== "undefined" && context ? context : null;
    // the internal request of a publication running in its own thread, else the request of the call
    var request = C8O.detachedRequest || (hasContext && hasContext.httpServletRequest) || new InternalHttpServletRequest();
    var requester = new InternalRequester(params, request);
    var response = requester.processRequest();
    var json = JSON.parse(XMLUtils.XmlToJson(response.getDocumentElement(), true, true, JsonOutput.JsonRoot.docNode).toString());
    try {
      var ctx2 = requester.getContext();
      Engine.theApp.contextManager.remove(ctx2);
    } catch (_ignoreCtx) {}
    if (hasContext && hasContext.logParameters) {
      org.apache.log4j.MDC.put("ContextualParameters", hasContext.logParameters);
    }
    return json;
  }

  function apiError(response) {
    if (!response) {
      return null;
    }
    if (response.document && response.document.error) {
      return response.document.error;
    }
    if (response.doc && response.doc.document && response.doc.document.error) {
      return response.doc.document.error;
    }
    if (response.error) {
      return response.error;
    }
    return null;
  }

  function apiResult(response) {
    if (response && response.document && Object.prototype.hasOwnProperty.call(response.document, "res")) {
      return response.document.res;
    }
    if (response && response.doc && response.doc.document && Object.prototype.hasOwnProperty.call(response.doc.document, "res")) {
      return response.doc.document.res;
    }
    return null;
  }

  // A document the No Code user may read, or null (missing and forbidden look the same).
  function readDocument(project, id) {
    var response = callC8oSequence(project, "APIV2_getDocument", { id: id, fromResponse: "false", exportForm: "false" });
    if (apiError(response)) {
      return null;
    }
    var doc = apiResult(response);
    if (doc && Object.prototype.hasOwnProperty.call(doc, "res")) {
      doc = doc.res;
    }
    return doc && typeof doc === "object" && doc._id && !doc.error ? doc : null;
  }

  function accessOf(pwaDoc, publishedDoc) {
    if (pwaDoc && pwaDoc.notAnonymous != null) {
      return isTrue(pwaDoc.notAnonymous) ? "authenticated" : "anonymous";
    }
    if (publishedDoc) {
      return isTrue(publishedDoc.sharedAnonymous) ? "anonymous" : "authenticated";
    }
    return null;
  }

  function hexColor(value) {
    var text = trimmed(value);
    if (/^#[0-9a-fA-F]{6}$/.test(text)) {
      return text.toLowerCase();
    }
    if (/^#[0-9a-fA-F]{3}$/.test(text)) {
      return ("#" + text.charAt(1) + text.charAt(1) + text.charAt(2) + text.charAt(2) + text.charAt(3) + text.charAt(3)).toLowerCase();
    }
    return null;
  }

  // The file name is one C8Oforms accepts as an MCP upload (js/upload_path.js): c8o-nocode-thumbnail-<n>.png.
  function writeColorIcon(color) {
    var BufferedImage = java.awt.image.BufferedImage;
    var image = new BufferedImage(ICON_SIZE, ICON_SIZE, BufferedImage.TYPE_INT_RGB);
    var graphics = image.createGraphics();
    try {
      graphics.setColor(new java.awt.Color(parseInt(color.substring(1), 16)));
      graphics.fillRect(0, 0, ICON_SIZE, ICON_SIZE);
    } finally {
      graphics.dispose();
    }
    var file = java.io.File.createTempFile("c8o-nocode-thumbnail-", ".png");
    file.deleteOnExit();
    javax.imageio.ImageIO.write(image, "png", file);
    return file;
  }

  // First publication: the application of the form, as the No Code Studio dialog creates it with its defaults.
  // The icon is the custom thumbnail of the draft, else a plain icon of its thumbnail color or of the theme color.
  // originalThumbnail is never sent: with an uploaded icon, APIV2_Publish would write it on the draft.
  function applicationMeta(id, draft, access) {
    var thumbnail = draft.thumbnail && typeof draft.thumbnail === "object" ? draft.thumbnail : {};
    var attachments = draft._attachments && typeof draft._attachments === "object" ? draft._attachments : {};
    var pwa = {
      name: trimmed(draft.name) || id,
      shortName: trimmed(draft.name) || id,
      backgroundColor: DEFAULT_BACKGROUND_COLOR,
      themeColor: DEFAULT_THEME_COLOR,
      notAnonymous: access !== "anonymous",
      originalFormId: "published_" + id,
      querystr: "",
      queryStr: ""
    };
    if (thumbnail.type === "custom" && Object.prototype.hasOwnProperty.call(attachments, "thumbnail")) {
      pwa.thumbnail = { fromVar: false, fromId: id, content_type: "" };
      return { pwa: pwa, iconColor: null };
    }
    var iconColor = (thumbnail.type === "color" && hexColor(thumbnail.color)) || DEFAULT_THEME_COLOR;
    pwa.thumbnail = { fromVar: true, fromId: "", content_type: "image/png" };
    return { pwa: pwa, iconColor: iconColor };
  }

  // The root of the server as the caller reaches it (<server>/convertigo), from the request of the call: a publication
  // running in a thread of its own takes it in the call, before the request of the call is gone. null when unknown.
  function linkRoot() {
    try {
      if (typeof context === "undefined" || !context || !context.httpServletRequest) {
        return null;
      }
      var request = context.httpServletRequest;
      var url = String(Packages.com.twinsoft.convertigo.engine.util.HttpUtils.originalRequestURL(request));
      var base = /^(.*?)\/(?:api|admin|projects\/[^\/]+)\/.*$/.exec(url);
      var root = base ? base[1] : (/^(https?:\/\/[^\/]+)/.exec(url) || [null, ""])[1] + String(request.getContextPath() || "");
      return /^https?:\/\//.test(root) ? root : null;
    } catch (_ignoreLink) {
      return null;
    }
  }
  C8O.nocodePublish.linkRoot = linkRoot;

  // For the go card of the project mode (js/nocode_pm_tools.js): a document read with the rights of the user, and who
  // a publication would reach. C8Oforms.APIV2_PublishAccessPreview (2.4.0-beta20, contract v100) answers it without
  // publishing nor writing anything, with the function APIV2_Publish uses (js/publish_access.js plan): {ok, sharing}, or
  // {error} (unauthorized: the user may not edit the application), {unsupported: true} on a C8Oforms without it.
  C8O.nocodePublish.readDocument = function (project, id) {
    return readDocument(trimmed(project) || "C8Oforms", id);
  };
  C8O.nocodePublish.accessPreview = function (project, id) {
    var response;
    try {
      response = callC8oSequence(trimmed(project) || "C8Oforms", "APIV2_PublishAccessPreview", { id: id });
    } catch (e) {
      return /sequence|not found|does not exist|unknown/i.test(String(e && e.message ? e.message : e)) ? { unsupported: true } : { error: "preview_failed" };
    }
    var error = apiError(response);
    if (error) {
      var detail = typeof error === "object" ? String(error.message || error.code || "") : String(error);
      return /sequence|not found|does not exist|unknown/i.test(detail) ? { unsupported: true } : { error: "preview_failed" };
    }
    var res = apiResult(response);
    return res && typeof res === "object" ? res : { error: "preview_failed" };
  };

  // The link No Code Studio opens: <server>/convertigo/projects/C8Oforms/DisplayObjects/<pwa_subPath>.
  function publishedLink(project, publishedDoc, publishedId, root) {
    var subPath = publishedDoc && trimmed(publishedDoc.pwa_subPath) ? trimmed(publishedDoc.pwa_subPath) : "pwas/" + publishedId + "/index.html";
    var base = trimmed(root) || linkRoot();
    return base ? base + "/projects/" + project + "/DisplayObjects/" + subPath : null;
  }
  // for the answer "already online" of the project mode (js/nocode_pm_tools.js alreadyOnline)
  C8O.nocodePublish.publishedLink = function (project, publishedDoc, publishedId, root) {
    return publishedLink(trimmed(project) || "C8Oforms", publishedDoc, publishedId, root);
  };

  // The names of No Code Studio in its five languages (js/nocode_ui_labels.js, usage feedback M44): an English name in
  // a message, its labels in uiLabels for the agent to say the user's one.
  function noCodeUiLabels(answer, ids) {
    try {
      if (typeof C8O.nocodeUiLabels === "undefined" || typeof C8O.nocodeUiLabels.withLabels !== "function") {
        include("js/nocode_ui_labels.js");
      }
      return C8O.nocodeUiLabels.withLabels(answer, ids);
    } catch (_noLabels) {
      return answer;
    }
  }

  function refused(status, code, message, extra) {
    var out = { status: status, published: false, error: { code: code, message: message } };
    Object.keys(extra || {}).forEach(function (key) { out[key] = extra[key]; });
    return out;
  }

  function callPublish(project, id, rev, meta, file) {
    var variables = { id: id, rev: rev, meta: JSON.stringify(meta) };
    if (file) {
      variables.file = String(file.getAbsolutePath());
    }
    var response = callC8oSequence(project, "APIV2_Publish", variables);
    var error = apiError(response);
    if (error) {
      return { error: error };
    }
    var res = apiResult(response);
    return { res: res && typeof res === "object" ? res : {} };
  }

  // ---- nocode-form-pwa-update (2026-12-10-2 M2) ---------------------------------------------------------------------
  // The installed application of a published form (its PWA: name, short name, theme color, splash color, icon) was set only
  // in No Code Studio (Published > ... > Update the progressive web application), the icon chosen as a file of the device.
  // The same sequence as that screen: C8Oforms.APIV2_Publish with publishing false (no new version) and the settings of the
  // application, with the same rights (the owner or an editor with the publication right). The access of the application
  // is sent back as it is (APIV2_Publish computes it from the call: left out, it would make it anonymous). The icon is given
  // in base64 (PNG or JPEG), checked to be one: its type from its first bytes, decoded as an image, 2 MB and 48 to 4096
  // pixels a side at most; or iconColor, an icon of one color as the screen draws it.
  var PWA_ICON_MAX_BYTES = 2 * 1024 * 1024;
  var PWA_ICON_MIN_SIDE = 48;
  var PWA_ICON_MAX_SIDE = 4096;
  var PWA_NAME_MAX = 45;
  var PWA_SHORT_NAME_MAX = 30;

  function pwaIconOf(value) {
    var given = value && typeof value === "object" ? value : { base64: value };
    var text = trimmed(given.base64 != null ? given.base64 : given.data);
    var declared = trimmed(given.contentType || given.content_type || given.mimeType).toLowerCase();
    var dataUrl = /^data:([^;,]+)?(;base64)?,/i.exec(text);
    if (dataUrl) {
      declared = declared || trimmed(dataUrl[1]).toLowerCase();
      text = text.substring(dataUrl[0].length);
    }
    text = text.replace(/\s+/g, "");
    if (!text.length || !/^[A-Za-z0-9+\/]+={0,2}$/.test(text)) {
      return { error: "icon is an image in base64 (PNG or JPEG), as a text or a data URL (data:image/png;base64,...)." };
    }
    if (Math.floor(text.length * 3 / 4) > PWA_ICON_MAX_BYTES + 3) {
      return { error: "The icon is over 2 MB: give a smaller image (512 x 512 pixels is enough)." };
    }
    var bytes;
    try {
      bytes = java.util.Base64.getDecoder().decode(new java.lang.String(text));
    } catch (_badBase64) {
      return { error: "icon is not valid base64." };
    }
    if (bytes.length > PWA_ICON_MAX_BYTES) {
      return { error: "The icon is over 2 MB: give a smaller image (512 x 512 pixels is enough)." };
    }
    var b = function (i) { return i < bytes.length ? (bytes[i] & 0xff) : -1; };
    var type = b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4e && b(3) === 0x47 && b(4) === 0x0d && b(5) === 0x0a && b(6) === 0x1a && b(7) === 0x0a ? "image/png" :
      (b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff ? "image/jpeg" : null);
    if (!type) {
      return { error: "The icon is not a PNG nor a JPEG image (its first bytes say so" + (declared.length ? ", whatever its type " + declared + " says" : "") + "): give a PNG or a JPEG image." };
    }
    var read = readIconImage(bytes);
    var image = read.image;
    if (image == null) {
      return { error: "The icon could not be read as an image" + (read.reason ? " (" + read.reason + ")" : "") + ": give a valid PNG or JPEG image (a PNG with a palette, in true colors or in grays, with or without transparency, is read)." };
    }
    var width = image.getWidth();
    var height = image.getHeight();
    if (width < PWA_ICON_MIN_SIDE || height < PWA_ICON_MIN_SIDE || width > PWA_ICON_MAX_SIDE || height > PWA_ICON_MAX_SIDE) {
      return { error: "The icon is " + width + " x " + height + " pixels: each side is " + PWA_ICON_MIN_SIDE + " to " + PWA_ICON_MAX_SIDE + " pixels (512 x 512 is best)." };
    }
    var warnings = [];
    if (width !== height) {
      warnings.push({ code: "icon_not_square", message: "The icon is " + width + " x " + height + " pixels: an installed application shows it in a square, so it is cut or framed. A square image is best." });
    }
    if (width < 512 || height < 512) {
      warnings.push({ code: "icon_small", message: "The icon is " + width + " x " + height + " pixels: it is enlarged for the 512 pixels of an installed application and may look blurred." });
    }
    // 2026-12-15-2 B1: a PNG with a palette (indexed colors), or one read only without its metadata, is sent as a PNG in true colors
    // with its transparency (RGBA), the image the icons of the installed application are made from
    var model = null;
    try { model = image.getColorModel(); } catch (_noColorModel) { model = null; }
    var converted = type === "image/png" && (read.lenient === true || (model != null && model instanceof java.awt.image.IndexColorModel)) ? iconAsRgba(image) : null;
    if (converted) {
      warnings.push({ code: "icon_converted", message: "The icon is a PNG " + (read.lenient === true ? "whose extra data could not be read" : "with a palette (indexed colors)") +
        ": it was sent as a PNG in true colors with its transparency (RGBA), the same picture." });
      bytes = converted;
    }
    return { bytes: bytes, contentType: type, extension: type === "image/png" ? ".png" : ".jpg", width: width, height: height, warnings: warnings, converted: !!converted };
  }

  // 2026-12-15-2 B1: an icon PNG with a palette was refused, « could not be read as an image », while the same image was taken as
  // the thumbnail. ImageIO reads the ancillary chunks of a PNG (a color profile, texts, a background, a histogram of the palette,
  // significant bits, a date, a resolution) before the picture, and refuses the whole image when one of them is malformed, whatever
  // its picture. The image is read as ImageIO reads it; failing that, a PNG is read again with its critical chunks only (IHDR,
  // PLTE, IDAT, IEND) and its transparency (tRNS), then without it. The reason of a refusal is given back (its cause when ImageIO
  // gives one). {image, lenient (read without some of its chunks)} or {reason}.
  function readIconImage(bytes) {
    var reason = "";
    var describe = function (error) {
      var thrown = error && error.javaException ? error.javaException : null;
      var cause = thrown && thrown.getCause() ? thrown.getCause().getMessage() : null;
      return trimmed(cause || (thrown ? thrown.getMessage() : (error && error.message) || error)).substring(0, 160);
    };
    var read = function (data) {
      try {
        return javax.imageio.ImageIO.read(new java.io.ByteArrayInputStream(data));
      } catch (unreadable) {
        reason = reason || describe(unreadable);
        return null;
      }
    };
    var image = read(bytes);
    if (image != null) { return { image: image }; }
    var kept = [pngCriticalChunks(bytes, true), pngCriticalChunks(bytes, false)];
    for (var k = 0; k < kept.length; k++) {
      var lenient = kept[k] ? read(kept[k]) : null;
      if (lenient != null) { return { image: lenient, lenient: true }; }
    }
    return { reason: reason };
  }

  // The PNG with its critical chunks only (an uppercase first letter of the type), and tRNS when asked; null when it is no PNG
  // or a chunk runs past its end.
  function pngCriticalChunks(bytes, withTransparency) {
    var b = function (i) { return bytes[i] & 0xff; };
    if (bytes.length < 8 || b(0) !== 0x89 || b(1) !== 0x50 || b(2) !== 0x4e || b(3) !== 0x47) { return null; }
    var out = new java.io.ByteArrayOutputStream();
    out.write(bytes, 0, 8);
    var pos = 8;
    while (pos + 12 <= bytes.length) {
      var length = ((b(pos) << 24) >>> 0) + (b(pos + 1) << 16) + (b(pos + 2) << 8) + b(pos + 3);
      if (pos + 12 + length > bytes.length) { return null; }
      var type = String.fromCharCode(b(pos + 4), b(pos + 5), b(pos + 6), b(pos + 7));
      if (/^[A-Z]/.test(type) || (withTransparency && type === "tRNS")) { out.write(bytes, pos, 12 + length); }
      pos += 12 + length;
      if (type === "IEND") { return out.toByteArray(); }
    }
    return null;
  }

  // The image as a PNG in true colors with its transparency (TYPE_INT_ARGB), or null when it cannot be written.
  function iconAsRgba(image) {
    try {
      var rgba = new java.awt.image.BufferedImage(image.getWidth(), image.getHeight(), java.awt.image.BufferedImage.TYPE_INT_ARGB);
      var graphics = rgba.createGraphics();
      graphics.drawImage(image, 0, 0, null);
      graphics.dispose();
      var out = new java.io.ByteArrayOutputStream();
      if (!javax.imageio.ImageIO.write(rgba, "png", out)) { return null; }
      return out.toByteArray();
    } catch (_notWritten) {
      return null;
    }
  }
  C8O.nocodePublish.pwaIconOf = pwaIconOf;

  // The file name is one C8Oforms accepts as an MCP upload (js/upload_path.js): c8o-nocode-thumbnail-<n>.png or .jpg.
  function writeIconFile(icon) {
    var file = java.io.File.createTempFile("c8o-nocode-thumbnail-", icon.extension);
    file.deleteOnExit();
    java.nio.file.Files.write(file.toPath(), icon.bytes);
    return file;
  }

  C8O.nocodePublish.pwaUpdate = function (id, options) {
    var opts = options || {};
    var project = trimmed(opts.project) || "C8Oforms";
    var formId = trimmed(id);
    var out = function (status, code, message, extra) {
      var answer = refused(status, code, message, extra);
      delete answer.published;
      answer.updated = false;
      return answer;
    };
    if (!formId.length) {
      return out("invalid", "missing_id", "id is the draft form id of the published application (nocode-form-list).");
    }
    if (formId.indexOf("published_") === 0) {
      return out("invalid", "published_id", "Pass the draft form id, without the published_ prefix.");
    }
    var has = function (key) { return opts[key] != null && trimmed(opts[key]).length > 0; };
    var settings = {};
    var problems = [];
    if (has("name")) {
      settings.name = trimmed(opts.name);
      if (settings.name.length > PWA_NAME_MAX) { problems.push("name has " + PWA_NAME_MAX + " characters at most."); }
    }
    if (has("shortName")) {
      settings.shortName = trimmed(opts.shortName);
      if (settings.shortName.length > PWA_SHORT_NAME_MAX) { problems.push("shortName has " + PWA_SHORT_NAME_MAX + " characters at most (about 12 show under the icon of a phone)."); }
    }
    ["themeColor", "backgroundColor", "iconColor"].forEach(function (key) {
      if (has(key)) {
        settings[key] = hexColor(opts[key]);
        if (!settings[key]) { problems.push(key + " is a color #RRGGBB or #RGB, not " + JSON.stringify(trimmed(opts[key])) + "."); }
      }
    });
    var icon = null;
    if (opts.icon != null && trimmed(typeof opts.icon === "object" ? JSON.stringify(opts.icon) : opts.icon).length) {
      if (settings.iconColor) {
        problems.push("give icon or iconColor, not both.");
      } else {
        icon = pwaIconOf(typeof opts.icon === "string" && /^\s*\{/.test(opts.icon) ? JSON.parse(opts.icon) : opts.icon);
        if (icon.error) { problems.push(icon.error); }
      }
    }
    if (problems.length) {
      return out("invalid", "invalid_pwa_settings", "Nothing was changed: " + problems.join(" "), { id: formId });
    }
    if (!Object.keys(settings).length && !icon) {
      return out("invalid", "nothing_to_update", "Give at least one of name, shortName, themeColor, backgroundColor, icon (base64) or iconColor.", { id: formId });
    }

    var draft = C8O.nocodeForms.get(formId, { project: project, token: opts.token });
    if (!draft || draft.fetched === false) {
      var unread = draft || { status: "error" };
      delete unread.fetched;
      unread.updated = false;
      return unread;
    }
    if (draft.c8o_view_type_drafts_form !== true && trimmed(draft.c8o_view_type_drafts_form) !== "true") {
      return out("invalid", "not_a_draft", "This document is not a No Code form draft.", { id: formId });
    }
    var publishedId = "published_" + formId;
    var pwaBefore = readDocument(project, publishedId + "_pwa_document");
    var publishedBefore = readDocument(project, publishedId);
    if (!pwaBefore || !publishedBefore) {
      return out("invalid", "not_published", "This form has no installed application yet: it is made at its first publication (nocode-form-publish, on the request of the user). Nothing was changed.", { id: formId });
    }
    var access = accessOf(pwaBefore, publishedBefore);
    var nameBefore = trimmed(pwaBefore.name) || trimmed(draft.name) || formId;
    var shortOwn = trimmed(pwaBefore.shortName);
    var shortBefore = shortOwn || trimmed(draft.name) || formId;
    // A new name given without a short name: the short name that was the name (as the first publication writes it), or
    // that the application never had, takes the new name too when it fits; one the user had set apart stays, and the
    // answer says so and how to change it. test-nocode 11/12: a rename left the old name under the icon, and the agent
    // found it only by reading the answer, then called twice more.
    var renamed = !!settings.name && settings.name !== nameBefore;
    var shortFollows = renamed && !settings.shortName && (!shortOwn.length || shortOwn === nameBefore) && settings.name.length <= PWA_SHORT_NAME_MAX;
    var notes = [];
    if (shortFollows) {
      notes.push({ code: "short_name_follows_name", message: "shortName (the label under the icon) was the name of the application, so it is the new name too. Give shortName to set another one." });
    } else if (renamed && !settings.shortName) {
      notes.push({ code: "short_name_kept", message: "shortName (the label under the icon) stays " + JSON.stringify(shortBefore) + ": " +
        (settings.name.length > PWA_SHORT_NAME_MAX
          ? "the new name has " + settings.name.length + " characters and a short name " + PWA_SHORT_NAME_MAX + " at most."
          : "it was set apart from the name.") +
        " Call again with shortName alone to change it, when the user wants the label under the icon changed too." });
    }
    // Every setting given is already the one the installed application holds: nothing is sent to C8Oforms.
    var same = !icon && !settings.iconColor &&
      (!settings.name || settings.name === trimmed(pwaBefore.name)) &&
      (!settings.shortName || settings.shortName === shortOwn) &&
      (!settings.themeColor || settings.themeColor.toLowerCase() === trimmed(pwaBefore.themeColor).toLowerCase()) &&
      (!settings.backgroundColor || settings.backgroundColor.toLowerCase() === trimmed(pwaBefore.backgroundColor).toLowerCase());
    if (same) {
      return {
        status: "ok",
        updated: false,
        unchanged: true,
        id: formId,
        application: {
          name: nameBefore,
          shortName: shortBefore,
          themeColor: trimmed(pwaBefore.themeColor) || DEFAULT_THEME_COLOR,
          backgroundColor: trimmed(pwaBefore.backgroundColor) || DEFAULT_BACKGROUND_COLOR,
          icon: "unchanged",
          access: access
        },
        link: publishedLink(project, publishedBefore, publishedId, opts.linkRoot),
        next: "The installed application already has these settings: nothing was sent, do not call again with them."
      };
    }
    var pwa = {
      backgroundColor: settings.backgroundColor || trimmed(pwaBefore.backgroundColor) || DEFAULT_BACKGROUND_COLOR,
      name: settings.name || nameBefore,
      notAnonymous: access !== "anonymous",
      originalFormId: publishedId,
      querystr: pwaBefore.queryStr != null ? String(pwaBefore.queryStr) : "",
      queryStr: pwaBefore.queryStr != null ? String(pwaBefore.queryStr) : "",
      shortName: settings.shortName || (shortFollows ? settings.name : shortBefore),
      themeColor: settings.themeColor || trimmed(pwaBefore.themeColor) || DEFAULT_THEME_COLOR,
      // no new icon: the one of the application stays; originalThumbnail is never sent (it would change the thumbnail of
      // the form too)
      thumbnail: { fromVar: false, fromId: "", content_type: "" }
    };
    var file = null;
    var warnings = icon ? icon.warnings.slice() : [];
    var appColor = draft.config && draft.config.theme && typeof draft.config.theme.color === "string" ? trimmed(draft.config.theme.color) : "";
    if (settings.themeColor && appColor.length && appColor.toLowerCase() !== settings.themeColor.toLowerCase()) {
      warnings.push({ code: "theme_color_of_application", message: "The application has a main color (" + appColor + ", its settings, Styles): the installed application takes it as its theme color, not " +
        settings.themeColor + ". To change it, change the main color (nocode-form-edit set_root themeColor), then call this tool again." });
    }
    var outcome;
    try {
      if (icon) {
        file = writeIconFile(icon);
        pwa.thumbnail = { fromVar: true, fromId: "", content_type: icon.contentType };
      } else if (settings.iconColor) {
        file = writeColorIcon(settings.iconColor);
        pwa.thumbnail = { fromVar: true, fromId: "", content_type: "image/png" };
      }
      outcome = callPublish(project, formId, "", { publishing: false, pwa: pwa }, file);
    } finally {
      if (file) {
        try { file["delete"](); } catch (_ignoreIconDelete) {}
      }
    }
    if (outcome.error) {
      var detail = typeof outcome.error === "object" ? trimmed(outcome.error.message || outcome.error.code) : trimmed(outcome.error);
      return out("error", "pwa_update_failed", "C8Oforms reported an error while updating the installed application" + (detail.length ? " (" + detail + ")" : "") +
        ": part of it may be updated. Do not retry: tell the user to check it in No Code Studio (Published).", { id: formId });
    }
    var serverRefusal = trimmed(outcome.res.error);
    if (serverRefusal === "unauthorized") {
      return out("unauthorized", "unauthorized", "C8Oforms refused: only the owner of the form or an editor with the publication right may change its installed application.", { id: formId });
    }
    if (serverRefusal.length) {
      return out("error", "pwa_update_refused", "C8Oforms refused the update of the installed application (" + serverRefusal + "). Do not retry: tell the user.", { id: formId });
    }
    var pwaAfter = readDocument(project, publishedId + "_pwa_document") || {};
    var published = readDocument(project, publishedId);
    var result = {
      status: "ok",
      updated: true,
      id: formId,
      application: {
        name: trimmed(pwaAfter.name || pwa.name),
        shortName: trimmed(pwaAfter.shortName || pwa.shortName),
        themeColor: trimmed(pwaAfter.themeColor || pwa.themeColor),
        backgroundColor: trimmed(pwaAfter.backgroundColor || pwa.backgroundColor),
        icon: icon ? icon.contentType + ", " + icon.width + " x " + icon.height : (settings.iconColor ? "one color, " + settings.iconColor : "unchanged"),
        access: accessOf(pwaAfter, published) || access
      },
      link: publishedLink(project, published, publishedId, opts.linkRoot),
      next: "Tell the user what changed with the names of No Code Studio. An installed application takes the new name, colors and icon when the phone or the browser updates it; reinstalling it shows them at once."
    };
    if (notes.length) {
      result.notes = notes;
    }
    if (warnings.length) {
      result.warnings = warnings;
    }
    return result;
  };

  C8O.nocodePublish.publish = function (id, options) {
    var opts = options || {};
    var project = trimmed(opts.project) || "C8Oforms";
    var formId = trimmed(id);
    var rev = trimmed(opts.rev);
    var access = trimmed(opts.access).toLowerCase();
    if (!formId.length) {
      return refused("invalid", "missing_id", "id is the draft form id to publish.");
    }
    if (formId.indexOf("published_") === 0) {
      return refused("invalid", "published_id", "Pass the draft form id, without the published_ prefix.");
    }
    if (!isTrue(opts.confirm)) {
      return refused("confirmation_required", "confirmation_required",
        "Publishing makes the form available to its respondents. Call this tool only when the user explicitly asked to publish this form, with confirm:true.");
    }
    if (!rev.length) {
      return refused("invalid", "missing_revision", "Read the form with nocode-form-get and pass the revision (_rev) the user checked.");
    }
    if (access.length && access !== "authenticated" && access !== "anonymous") {
      return refused("invalid", "invalid_access", "access is authenticated or anonymous.");
    }

    var draft = C8O.nocodeForms.get(formId, { project: project, token: opts.token });
    if (!draft || draft.fetched === false) {
      var unread = draft || { status: "error" };
      unread.published = false;
      delete unread.fetched;
      return unread;
    }
    if (draft.c8o_view_type_drafts_form !== true && trimmed(draft.c8o_view_type_drafts_form) !== "true") {
      return refused("invalid", "not_a_draft", "This document is not a No Code form draft.");
    }
    if (trimmed(draft._rev) !== rev) {
      return refused("conflict", "revision_changed",
        "The form changed since the revision you read: read it again and check it with the user before publishing.",
        { id: formId, rev: trimmed(draft._rev) });
    }
    var checked = JSON.parse(JSON.stringify(draft));
    delete checked._attachments;
    delete checked._c8oMeta;
    var validation = C8O.nocodeForms.validate(checked, { project: project }).validation;
    if (!validation.valid) {
      return refused("invalid", "form_invalid", "The form has blocking issues: fix them before publishing.",
        { id: formId, rev: rev, validation: validation });
    }

    var publishedId = "published_" + formId;
    var pwaBefore = readDocument(project, publishedId + "_pwa_document");
    var publishedBefore = readDocument(project, publishedId);
    var accessBefore = accessOf(pwaBefore, publishedBefore);
    if (access.length && accessBefore && access !== accessBefore) {
      return noCodeUiLabels(refused("refused", "access_change_not_supported",
        "This form is already published with " + accessBefore + " access. Publishing does not change who may answer: " +
        "the user changes it in No Code Studio, in Share the application of this application. Publish again without access to keep " + accessBefore + " access.",
        { id: formId, rev: rev, access: accessBefore }), ["shareApplication"]);
    }

    // The go of the project mode bound to the access its card showed (js/nocode_pm_tools.js checkAccessKey): who the
    // publication reaches is read again just before it, and nothing is published when it changed since the user's go.
    if (trimmed(opts.accessKey).length && typeof C8O.nocodePmTools !== "undefined") {
      var accessRefusal = C8O.nocodePmTools.checkAccessKey(opts.accessKey, C8O.nocodePublish.accessPreview(project, formId));
      if (accessRefusal) {
        return refused("refused", "access_moved", accessRefusal.error.message, { id: formId, rev: rev, access: accessRefusal.access });
      }
    }
    var outcome = callPublish(project, formId, rev, { publishing: true }, null);
    var firstPublication = false;
    if (!outcome.error && isTrue(outcome.res.pwa_required)) {
      firstPublication = true;
      var application = applicationMeta(formId, draft, access || accessBefore || "authenticated");
      var icon = null;
      try {
        if (application.iconColor) {
          icon = writeColorIcon(application.iconColor);
        }
        outcome = callPublish(project, formId, rev, { publishing: true, pwa: application.pwa }, icon);
      } finally {
        if (icon) {
          try { icon["delete"](); } catch (_ignoreIconDelete) {}
        }
      }
    }
    if (outcome.error) {
      var detail = typeof outcome.error === "object" ? trimmed(outcome.error.message || outcome.error.code) : trimmed(outcome.error);
      return refused("error", "publish_failed",
        "C8Oforms reported an error while publishing" + (detail.length ? " (" + detail + ")" : "") +
        ": the form may be partly published. Do not retry: tell the user to check it in No Code Studio.", { id: formId, rev: rev });
    }
    var serverRefusal = trimmed(outcome.res.error);
    if (serverRefusal === "unauthorized") {
      return refused("unauthorized", "unauthorized",
        "C8Oforms refused the publication: only the owner of the form or an editor with the publication right may publish it.", { id: formId, rev: rev });
    }
    if (serverRefusal.length) {
      return refused("error", serverRefusal === "draft_not_found" ? "draft_not_found" : "publish_refused",
        "C8Oforms refused the publication (" + serverRefusal + "). Do not retry: tell the user.", { id: formId, rev: rev });
    }
    if (isTrue(outcome.res.pwa_required)) {
      return refused("error", "application_required", "C8Oforms did not create the application of the form.", { id: formId, rev: rev });
    }

    var published = readDocument(project, publishedId);
    var pwa = readDocument(project, publishedId + "_pwa_document");
    var result = {
      status: "ok",
      published: true,
      id: formId,
      rev: rev,
      publishedId: publishedId,
      version: published && published.version != null ? String(published.version) : null,
      firstPublication: firstPublication,
      access: accessOf(pwa, published),
      link: publishedLink(project, published, publishedId, opts.linkRoot)
    };
    // A save between the revision check and the publication: C8Oforms published that newer revision.
    if (published && trimmed(published.parentRev).length && trimmed(published.parentRev) !== rev) {
      result.publishedRev = trimmed(published.parentRev);
      result.warnings = [{
        code: "newer_revision_published",
        message: "The form was saved again during the publication: C8Oforms published revision " + result.publishedRev +
          ", not the revision the user checked. Tell the user."
      }];
    }
    // C8Oforms (2.4) answers who the publication reaches: the collaborators of the draft and the sharing of
    // the published form, never an account left in the access list of the draft; an account taken off in Share stays off.
    var sharing = outcome.res && outcome.res.sharing && typeof outcome.res.sharing === "object" ? outcome.res.sharing : null;
    if (sharing) {
      result.sharing = sharing;
      var losing = Array.isArray(sharing.losing) ? sharing.losing : [];
      if (losing.length) {
        result.warnings = (result.warnings || []).concat([{
          code: "access_removed",
          message: "This publication took the access from " + losing.map(function (item) { return trimmed(item && item.who); }).join(", ") +
            ": they were neither collaborators nor in the sharing of the published form. Tell the user; they share it again in No Code Studio (Share) if it was meant."
        }]);
      }
    }
    if (validation.warningCount) {
      result.validation = { warningCount: validation.warningCount, warnings: validation.warnings };
    }
    return result;
  };
})();

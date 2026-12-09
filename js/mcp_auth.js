if (typeof C8O === "undefined") {
  var C8O = {};
}

C8O.mcpAuth = C8O.mcpAuth || {};

(function () {
  var Engine = Packages.com.twinsoft.convertigo.engine.Engine;
  var Role = Packages.com.twinsoft.convertigo.engine.AuthenticatedSessionManager.Role;
  var SessionKey = Packages.com.twinsoft.convertigo.engine.AuthenticatedSessionManager.SessionKey;
  var InternalRequester = Packages.com.twinsoft.convertigo.engine.requesters.InternalRequester;
  var XMLUtils = Packages.com.twinsoft.convertigo.engine.util.XMLUtils;
  var JsonOutput = Packages.com.twinsoft.convertigo.engine.enums.JsonOutput;
  var File = Packages.java.io.File;
  var Files = Packages.java.nio.file.Files;
  var StandardCharsets = Packages.java.nio.charset.StandardCharsets;
  var StandardOpenOption = Packages.java.nio.file.StandardOpenOption;
  var StandardCopyOption = Packages.java.nio.file.StandardCopyOption;
  var AtomicMoveNotSupportedException = Packages.java.nio.file.AtomicMoveNotSupportedException;
  var PosixFilePermissions = Packages.java.nio.file.attribute.PosixFilePermissions;
  var IOException = Packages.java.io.IOException;
  var Base64 = Packages.java.util.Base64;
  var SecureRandom = Packages.java.security.SecureRandom;
  var MessageDigest = Packages.java.security.MessageDigest;
  var Mac = Packages.javax.crypto.Mac;
  var SecretKeySpec = Packages.javax.crypto.spec.SecretKeySpec;
  var UUID = Packages.java.util.UUID;
  var HashMap = Packages.java.util.HashMap;
  var SimpleDateFormat = Packages.java.text.SimpleDateFormat;
  var TimeZone = Packages.java.util.TimeZone;

  var ISSUER = "lib_ConvertigoMCP";
  var AUDIENCE = "ConvertigoMCP";
  var DEFAULT_DURABLE_DAYS = 365;
  var MAX_DURABLE_DAYS = 3650;
  var DEFAULT_MANAGED_SECONDS = 7200;
  var MIN_MANAGED_SECONDS = 300;
  var MAX_MANAGED_SECONDS = 86400;
  var LAST_USED_WRITE_INTERVAL_MS = 300000;
  var STORE_READ_ATTEMPTS = 4;
  var STORE_READ_PAUSE_MS = 25;

  // A managed token of the Tigo panel lasts as long as its conversation works, not a fixed time: a turn can run for
  // hours (PCA eval 29/10: GLM lost every Convertigo tool 2 h into its turn, the token had a fixed 2 h expiry and only
  // the next message renewed it). A token created with idleSeconds is leased: its JWT exp only caps its life
  // (LEASE_MAX_SECONDS) and the engine keeps a lease that ends idleSeconds after the last activity. Every call it
  // authenticates slides the lease, and so does the Agent Bridge of the engine on the events of a running turn (a long
  // tool or a wait without MCP call). The leases live in the store the server shares between projects: a restart of the
  // engine ends every leased token, and revoke() ends one at once.
  // Store contract, also read by the Agent Bridge and the Assistant: context.server.get(MANAGED_LEASES_KEY) is a
  // java.util.concurrent.ConcurrentHashMap from the token id (JWT kid) to a JSON string {idleMs, expiresAt, maxAt}. An
  // update replaces the exact previous string (replace(key, old, new)), so a removed or ended lease never comes back.
  // The leases live in the memory of the engine that issued the token: on a server of several nodes, a call must reach
  // that node (the Agent Bridge calls the MCP of its own engine on localhost).
  var MANAGED_LEASES_KEY = "lib_ConvertigoMCP.managedTokenLeases";
  var LEASE_MAX_SECONDS = 7 * 86400;
  var MIN_LEASE_IDLE_SECONDS = 60;
  var LEASE_SLIDE_MIN_MS = 30000;
  var MANAGED_EXPIRED_HINT = "Send a new message in the Tigo panel: it renews the authorization. The work done so far is kept.";
  var DURABLE_EXPIRED_HINT = "Create a new MCP token in the lib_ConvertigoMCP token page and put it in the client configuration.";

  function trim(value) {
    return value === null || typeof value === "undefined"
      ? ""
      : String(value).replace(/^\s+|\s+$/g, "");
  }

  function bytes(value) {
    return new java.lang.String(String(value)).getBytes(StandardCharsets.UTF_8);
  }

  function base64UrlBytes(value) {
    return String(Base64.getUrlEncoder().withoutPadding().encodeToString(value));
  }

  function base64Url(value) {
    return base64UrlBytes(bytes(value));
  }

  function decodeBase64Url(value) {
    return String(new java.lang.String(Base64.getUrlDecoder().decode(String(value)), StandardCharsets.UTF_8));
  }

  function randomBase64Url(size) {
    var random = new SecureRandom();
    var data = java.lang.reflect.Array.newInstance(java.lang.Byte.TYPE, size);
    random.nextBytes(data);
    return base64UrlBytes(data);
  }

  function signBytes(data, secret) {
    var mac = Mac.getInstance("HmacSHA256");
    mac.init(new SecretKeySpec(bytes(secret), "HmacSHA256"));
    return mac.doFinal(bytes(data));
  }

  function sign(data, secret) {
    return base64UrlBytes(signBytes(data, secret));
  }

  // Only the canonical encoding of a signature is accepted (base64url without padding, unused trailing
  // bits at zero, as RFC 7515 requires): the decoder ignores those bits, so several strings decoded to
  // the same signature and a token could be altered while staying valid. Every issuer encodes this way.
  function signaturesEqual(actual, expected) {
    try {
      var text = String(actual);
      if (!/^[A-Za-z0-9_-]+$/.test(text)) {
        return false;
      }
      var decoded = Base64.getUrlDecoder().decode(text);
      return base64UrlBytes(decoded) === text &&
        MessageDigest.isEqual(decoded, Base64.getUrlDecoder().decode(String(expected)));
    } catch (_invalidSignatureEncoding) {
      return false;
    }
  }

  function sha256(value) {
    var digest = MessageDigest.getInstance("SHA-256");
    return base64UrlBytes(digest.digest(bytes(value)));
  }

  function isoDate(ms) {
    var format = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'");
    format.setTimeZone(TimeZone.getTimeZone("UTC"));
    return String(format.format(new java.util.Date(ms)));
  }

  function parseIsoDate(value) {
    var text = trim(value);
    if (!text.length) {
      return 0;
    }
    try {
      return Number(java.time.Instant.parse(text).toEpochMilli());
    } catch (_invalidDate) {
      return 0;
    }
  }

  function rootDirectory() {
    var override = trim(Packages.java.lang.System.getProperty("convertigo.mcp.jwt.path"));
    return override.length
      ? new File(override)
      : new File(new File(String(Engine.USER_WORKSPACE_PATH), "jwt"), "mcp");
  }

  function legacyRootDirectory() {
    var override = trim(Packages.java.lang.System.getProperty("convertigo.mcp.jwt.path"));
    return override.length ? rootDirectory() : new File(String(Engine.USER_WORKSPACE_PATH), "mcp");
  }

  function keysDirectory(root) {
    return new File(root || rootDirectory(), "keys");
  }

  function activeDirectory(root) {
    return new File(new File(root || rootDirectory(), "tokens"), "active");
  }

  function revokedDirectory(root) {
    return new File(new File(root || rootDirectory(), "tokens"), "revoked");
  }

  function tokenRoots() {
    var canonical = rootDirectory();
    var legacy = legacyRootDirectory();
    return String(canonical.getAbsolutePath()) === String(legacy.getAbsolutePath())
      ? [canonical]
      : [canonical, legacy];
  }

  function ensureDirectory(directory) {
    if (!directory.isDirectory() && !directory.mkdirs() && !directory.isDirectory()) {
      throw new Error("Unable to create MCP token directory: " + directory.getAbsolutePath());
    }
    return directory;
  }

  // Owner-only access. Where POSIX permissions exist one chmod sets them: the File setters below clear a bit for
  // everyone, the owner included, before giving it back to the owner, so the file is unreadable in between.
  function protectFile(file) {
    try {
      Files.setPosixFilePermissions(file.toPath(), PosixFilePermissions.fromString("rw-------"));
      return;
    } catch (_posixPermissionsUnsupported) {}
    try {
      file.setReadable(false, false);
      file.setWritable(false, false);
      file.setExecutable(false, false);
      file.setReadable(true, true);
      file.setWritable(true, true);
    } catch (_permissionsUnsupported) {}
  }

  function readText(file) {
    return String(new java.lang.String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8));
  }

  function writeCreateOnly(file, content) {
    ensureDirectory(file.getParentFile());
    Files.write(
      file.toPath(),
      bytes(content),
      StandardOpenOption.CREATE_NEW,
      StandardOpenOption.WRITE
    );
    protectFile(file);
  }

  function atomicWrite(file, content) {
    ensureDirectory(file.getParentFile());
    var temporary = new File(file.getParentFile(), file.getName() + ".tmp-" + String(UUID.randomUUID()));
    try {
      writeCreateOnly(temporary, content);
      try {
        Files.move(
          temporary.toPath(),
          file.toPath(),
          StandardCopyOption.ATOMIC_MOVE,
          StandardCopyOption.REPLACE_EXISTING
        );
      } catch (moveError) {
        if (!(moveError instanceof AtomicMoveNotSupportedException)) {
          var className = "";
          try {
            className = String(moveError.getClass().getName());
          } catch (_ignoreMoveClass) {}
          if (className.indexOf("AtomicMoveNotSupportedException") === -1) {
            throw moveError;
          }
        }
        Files.move(temporary.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING);
      }
      // The move keeps the permissions given to the temporary file. Protecting the file again in place made a token
      // record unreadable for a moment to the calls checking it: a valid token was refused with a 401.
    } finally {
      try {
        if (temporary.exists()) {
          temporary.delete();
        }
      } catch (_ignoreTempDelete) {}
    }
  }

  function signingKeyFile() {
    return new File(keysDirectory(), "signing-current.key");
  }

  function signingKey() {
    var file = signingKeyFile();
    if (file.isFile()) {
      var existing = trim(readText(file));
      if (existing.length >= 32) {
        return existing;
      }
      throw new Error("The MCP signing key is invalid.");
    }
    ensureDirectory(keysDirectory());
    var candidate = "";
    var legacyFile = new File(keysDirectory(legacyRootDirectory()), "signing-current.key");
    if (legacyFile.isFile()) {
      candidate = trim(readText(legacyFile));
      if (candidate.length < 32) {
        throw new Error("The legacy MCP signing key is invalid.");
      }
    } else {
      candidate = randomBase64Url(64);
    }
    try {
      writeCreateOnly(file, candidate + "\n");
      return candidate;
    } catch (createError) {
      if (file.isFile()) {
        var raced = trim(readText(file));
        if (raced.length >= 32) {
          return raced;
        }
      }
      throw createError;
    }
  }

  function safeIdentifier(value) {
    var text = trim(value);
    return /^[A-Za-z0-9_-]{8,160}$/.test(text) ? text : "";
  }

  function tokenFile(directory, tokenId) {
    var safe = safeIdentifier(tokenId);
    if (!safe.length) {
      throw new Error("Invalid MCP token identifier.");
    }
    return new File(directory, safe + ".json");
  }

  function parseJsonFile(file) {
    return JSON.parse(readText(file));
  }

  function publicRecord(record) {
    record = record || {};
    var revoked = trim(record.revokedAt).length > 0;
    var expiration = parseIsoDate(record.expiresAt);
    return {
      id: trim(record.id),
      name: trim(record.name),
      kind: trim(record.kind) || "durable",
      scope: trim(record.scope) || "mcp:full",
      createdAt: trim(record.createdAt),
      expiresAt: trim(record.expiresAt),
      lastUsedAt: trim(record.lastUsedAt),
      revokedAt: trim(record.revokedAt),
      createdBy: trim(record.createdBy),
      status: revoked ? "revoked" : (expiration > 0 && java.lang.System.currentTimeMillis() >= expiration ? "expired" : "active")
    };
  }

  function currentAdminUser(contextObject) {
    var user = "";
    try {
      user = trim(contextObject.getAuthenticatedUser());
    } catch (_ignoreAuthenticatedUser) {}
    if (!user.length) {
      try {
        var request = contextObject.httpServletRequest;
        var session = request === null ? null : request.getSession(false);
        var value = session === null ? null : session.getAttribute(SessionKey.ADMIN_USER.toString());
        user = trim(value);
      } catch (_ignoreAdminUser) {}
    }
    return user.length ? user : "studio-admin";
  }

  function isWebAdmin(contextObject) {
    try {
      var request = contextObject && contextObject.httpServletRequest;
      var session = request === null ? null : request.getSession(false);
      return session !== null && Engine.authenticatedSessionManager.hasRole(session, Role.WEB_ADMIN);
    } catch (_notAdmin) {
      return false;
    }
  }

  function requireWebAdmin(contextObject) {
    if (!isWebAdmin(contextObject)) {
      var error = new Error("A WEB_ADMIN session is required.");
      error.code = "forbidden";
      throw error;
    }
  }

  function isStudioMode() {
    try {
      return Engine.isStudioMode() === true;
    } catch (_studioModeUnavailable) {
      return false;
    }
  }

  // A Studio on the desktop of its one user: the Eclipse Studio (Studio mode) or the Electron Studio (a desktop Studio
  // engine, Engine.isDesktopStudio, Convertigo 8.5; an older engine has no such method). Its agents run on this
  // workstation, where the local setup writes their configuration.
  function isLocalStudio() {
    if (isStudioMode()) {
      return true;
    }
    try {
      return Engine.isDesktopStudio() === true;
    } catch (_desktopStudioUnavailable) {
      return false;
    }
  }

  function endpointUrl(contextObject) {
    try {
      var base = trim(contextObject.getConvertigoUrl()).replace(/\/+$/g, "");
      if (base.length) {
        return base + "/api/mcp";
      }
    } catch (_ignoreConvertigoUrl) {}
    return "http://localhost:18080/convertigo/api/mcp";
  }

  function buildToken(header, payload, secret) {
    var signingInput = base64Url(JSON.stringify(header)) + "." + base64Url(JSON.stringify(payload));
    return signingInput + "." + sign(signingInput, secret);
  }

  function createResultError(code, message) {
    return {
      status: "error",
      error: {
        code: String(code || "mcp_token_error"),
        message: String(message || "MCP token operation failed.")
      }
    };
  }

  function tokenLabel(value, fallback) {
    var label = trim(value);
    if (!label.length) {
      label = fallback;
    }
    return label.length > 100 ? label.substring(0, 100) : label;
  }

  function boundedInteger(value, fallback, minimum, maximum) {
    var parsed = parseInt(trim(value), 10);
    if (isNaN(parsed)) {
      parsed = fallback;
    }
    return Math.max(minimum, Math.min(maximum, parsed));
  }

  function createDurable(contextObject, name, expiresInDays) {
    try {
      requireWebAdmin(contextObject);
      var label = tokenLabel(name, "");
      if (!label.length) {
        return createResultError("missing_token_name", "A token label is required.");
      }
      var days = boundedInteger(expiresInDays, DEFAULT_DURABLE_DAYS, 1, MAX_DURABLE_DAYS);
      var nowMs = java.lang.System.currentTimeMillis();
      var nowSeconds = Math.floor(nowMs / 1000);
      var expiresSeconds = nowSeconds + days * 86400;
      var tokenId = "mcp_" + String(UUID.randomUUID()).replace(/-/g, "");
      var jti = String(UUID.randomUUID());
      var record = {
        id: tokenId,
        name: label,
        kind: "durable",
        scope: "mcp:full",
        jtiHash: sha256(jti),
        createdAt: isoDate(nowMs),
        expiresAt: isoDate(expiresSeconds * 1000),
        lastUsedAt: "",
        revokedAt: "",
        createdBy: currentAdminUser(contextObject)
      };
      var secret = signingKey();
      var active = tokenFile(ensureDirectory(activeDirectory()), tokenId);
      writeCreateOnly(active, JSON.stringify(record, null, 2) + "\n");
      var token = buildToken(
        { alg: "HS256", typ: "JWT", kid: tokenId },
        {
          iss: ISSUER,
          aud: AUDIENCE,
          sub: record.createdBy,
          jti: jti,
          kind: "durable",
          scope: "mcp:full",
          iat: nowSeconds,
          nbf: nowSeconds,
          exp: expiresSeconds
        },
        secret
      );
      return {
        status: "ok",
        token: token,
        tokenInfo: publicRecord(record),
        tokens: listRecords(),
        mcpUrl: endpointUrl(contextObject),
        tokenEnvironmentVariable: "CONVERTIGO_MCP_TOKEN",
        instructions: "Copy this token now. It will not be shown again."
      };
    } catch (error) {
      return createResultError(error.code || "token_creation_failed", String(error.message || error));
    }
  }

  function sharedStore(contextObject) {
    try {
      if (contextObject && contextObject.server) {
        return contextObject.server;
      }
    } catch (_ignoreContextServer) {}
    try {
      if (typeof server !== "undefined" && server) {
        return server;
      }
    } catch (_ignoreServer) {}
    return null;
  }

  // context.server has no putIfAbsent: the first lease of the engine creates the map, once.
  function managedLeases(contextObject, create) {
    var store = sharedStore(contextObject);
    if (!store) {
      return null;
    }
    var leases = store.get(MANAGED_LEASES_KEY);
    if (leases == null && create === true) {
      leases = new Packages.org.mozilla.javascript.Synchronizer(function () {
        if (store.get(MANAGED_LEASES_KEY) == null) {
          store.set(MANAGED_LEASES_KEY, new Packages.java.util.concurrent.ConcurrentHashMap());
        }
        return store.get(MANAGED_LEASES_KEY);
      }, store)();
    }
    return leases;
  }

  function readLease(leases, tokenId) {
    var text = leases == null ? null : leases.get(tokenId);
    if (text == null) {
      return null;
    }
    try {
      return { text: text, lease: JSON.parse(String(text)) };
    } catch (_unreadableLease) {
      return null;
    }
  }

  // Moves the end of a live lease to nowMs + its idle time (within its cap). An ended lease stays ended, and a lease
  // removed meanwhile is not written again.
  function slideLease(leases, tokenId, nowMs) {
    for (var attempt = 0; attempt < 3; attempt++) {
      var current = readLease(leases, tokenId);
      if (current === null || !(nowMs < Number(current.lease.expiresAt))) {
        return current === null ? null : current.lease;
      }
      var next = nowMs + Number(current.lease.idleMs);
      if (Number(current.lease.maxAt) > 0) {
        next = Math.min(next, Number(current.lease.maxAt));
      }
      if (next - Number(current.lease.expiresAt) < LEASE_SLIDE_MIN_MS) {
        return current.lease;
      }
      current.lease.expiresAt = next;
      if (leases.replace(tokenId, current.text, JSON.stringify(current.lease))) {
        return current.lease;
      }
    }
    var latest = readLease(leases, tokenId);
    return latest === null ? null : latest.lease;
  }

  // ttlSeconds alone: a token with a fixed expiry, as before (the callers that do not know leases). With idleSeconds:
  // a leased token (see MANAGED_LEASES_KEY); ttlSeconds is then ignored.
  function createManaged(contextObject, label, ttlSeconds, idleSeconds) {
    try {
      requireWebAdmin(contextObject);
      var leased = trim(idleSeconds).length > 0 && trim(idleSeconds) !== "0";
      var idle = leased ? boundedInteger(idleSeconds, DEFAULT_MANAGED_SECONDS, MIN_LEASE_IDLE_SECONDS, MAX_MANAGED_SECONDS) : 0;
      var lifetime = leased ? LEASE_MAX_SECONDS : boundedInteger(ttlSeconds, DEFAULT_MANAGED_SECONDS, MIN_MANAGED_SECONDS, MAX_MANAGED_SECONDS);
      var nowMs = java.lang.System.currentTimeMillis();
      var nowSeconds = Math.floor(nowMs / 1000);
      var tokenId = "managed_" + String(UUID.randomUUID()).replace(/-/g, "");
      var payload = {
        iss: ISSUER,
        aud: AUDIENCE,
        sub: currentAdminUser(contextObject),
        jti: String(UUID.randomUUID()),
        kind: "managed",
        label: tokenLabel(label, "Convertigo Assistant"),
        scope: "mcp:full",
        iat: nowSeconds,
        nbf: nowSeconds,
        exp: nowSeconds + lifetime
      };
      var expiresAtMs = (nowSeconds + lifetime) * 1000;
      if (leased) {
        var leases = managedLeases(contextObject, true);
        if (leases == null) {
          throw new Error("The server store that keeps the MCP token leases is not available.");
        }
        payload.lease = "turn";
        expiresAtMs = nowMs + idle * 1000;
        leases.put(tokenId, JSON.stringify({ idleMs: idle * 1000, expiresAt: expiresAtMs, maxAt: (nowSeconds + lifetime) * 1000 }));
      }
      var token = buildToken({ alg: "HS256", typ: "JWT", kid: tokenId }, payload, signingKey());
      var tokenInfo = {
        id: tokenId,
        name: tokenLabel(label, "Convertigo Assistant"),
        kind: "managed",
        scope: "mcp:full",
        createdAt: isoDate(nowSeconds * 1000),
        expiresAt: isoDate(expiresAtMs),
        status: "active"
      };
      if (leased) {
        tokenInfo.lease = { idleSeconds: idle, maxExpiresAt: isoDate((nowSeconds + lifetime) * 1000), leasesKey: MANAGED_LEASES_KEY };
      }
      return {
        status: "ok",
        token: token,
        tokenInfo: tokenInfo,
        mcpUrl: endpointUrl(contextObject)
      };
    } catch (error) {
      return createResultError(error.code || "managed_token_creation_failed", String(error.message || error));
    }
  }

  // An expired managed token (its signature checked) is refused with handshake: the endpoint still lets it open an MCP
  // session (initialize, notifications), because Vibe opens one per tool call and a 401 on initialize made it drop the
  // Convertigo server with "The provided tool call failed"; the tool call that follows reads why, and what to do.
  function managedExpired(message) {
    var refusal = invalid("expired_token", message, MANAGED_EXPIRED_HINT);
    refusal.error.handshake = true;
    return refusal;
  }

  // A leased managed token is refused once its lease is gone (revoked, or the engine restarted) or ended (no activity
  // for its idle time). Otherwise this call slides it.
  function checkManagedLease(contextObject, tokenId) {
    var leases = managedLeases(contextObject, false);
    var lease = leases == null || !tokenId.length ? null : slideLease(leases, tokenId, java.lang.System.currentTimeMillis());
    if (lease === null) {
      return managedExpired("MCP token expired: this engine holds no lease for it any more (revoked, or the engine "
        + "restarted since it was issued).");
    }
    if (!(java.lang.System.currentTimeMillis() < Number(lease.expiresAt))) {
      return managedExpired("MCP token expired: its conversation used it last at " + isoDate(Number(lease.expiresAt) - Number(lease.idleMs))
        + " and a token stays valid " + Math.round(Number(lease.idleMs) / 60000) + " min without a turn using it.");
    }
    return null;
  }

  function filesIn(directory) {
    if (!directory.isDirectory()) {
      return [];
    }
    var files = directory.listFiles();
    var result = [];
    if (files !== null) {
      for (var i = 0; i < files.length; i++) {
        if (files[i].isFile() && /\.json$/.test(String(files[i].getName()))) {
          result.push(files[i]);
        }
      }
    }
    return result;
  }

  function listRecords() {
    var byId = {};
    var roots = tokenRoots();
    var directories = [];
    for (var rootIndex = 0; rootIndex < roots.length; rootIndex++) {
      directories.push(activeDirectory(roots[rootIndex]));
      directories.push(revokedDirectory(roots[rootIndex]));
    }
    for (var d = 0; d < directories.length; d++) {
      var files = filesIn(directories[d]);
      for (var i = 0; i < files.length; i++) {
        try {
          var record = parseJsonFile(files[i]);
          if (d % 2 === 1 && !trim(record.revokedAt).length) {
            record.revokedAt = isoDate(files[i].lastModified());
          }
          var item = publicRecord(record);
          if (item.id.length && (!byId[item.id] || d % 2 === 1)) {
            byId[item.id] = item;
          }
        } catch (_invalidRecord) {}
      }
    }
    var result = [];
    for (var id in byId) {
      if (Object.prototype.hasOwnProperty.call(byId, id)) {
        result.push(byId[id]);
      }
    }
    result.sort(function (left, right) {
      return String(right.createdAt).localeCompare(String(left.createdAt));
    });
    return result;
  }

  function adminStatus(contextObject) {
    var authorized = isWebAdmin(contextObject);
    var studioMode = isStudioMode();
    return {
      status: authorized ? "ok" : "forbidden",
      authorized: authorized,
      studioMode: studioMode,
      localSetupAvailable: authorized && isLocalStudio(),
      storagePath: authorized ? String(rootDirectory().getAbsolutePath()) : "",
      mcpUrl: endpointUrl(contextObject),
      tokens: authorized ? listRecords() : [],
      error: authorized ? null : {
        code: "forbidden",
        message: "A WEB_ADMIN session is required."
      }
    };
  }

  function list(contextObject) {
    try {
      requireWebAdmin(contextObject);
      return {
        status: "ok",
        mcpUrl: endpointUrl(contextObject),
        tokenEnvironmentVariable: "CONVERTIGO_MCP_TOKEN",
        tokens: listRecords()
      };
    } catch (error) {
      return createResultError(error.code || "token_list_failed", String(error.message || error));
    }
  }

  function revoke(contextObject, tokenId) {
    try {
      requireWebAdmin(contextObject);
      // A leased managed token (see MANAGED_LEASES_KEY) ends with its lease.
      if (/^managed_[0-9a-f]{32}$/.test(trim(tokenId))) {
        var leases = managedLeases(contextObject, false);
        var removed = leases != null && leases.remove(trim(tokenId)) != null;
        return removed
          ? { status: "ok", token: { id: trim(tokenId), kind: "managed", status: "revoked", revokedAt: isoDate(java.lang.System.currentTimeMillis()) } }
          : createResultError("token_not_found", "No leased managed MCP token with this id on this engine (already revoked, ended with a restart, or created without a lease).");
      }
      var roots = tokenRoots();
      var active = null;
      var revokedExisting = null;
      for (var rootIndex = 0; rootIndex < roots.length; rootIndex++) {
        var activeCandidate = tokenFile(activeDirectory(roots[rootIndex]), tokenId);
        var revokedCandidate = tokenFile(revokedDirectory(roots[rootIndex]), tokenId);
        if (active === null && activeCandidate.isFile()) {
          active = activeCandidate;
        }
        if (revokedExisting === null && revokedCandidate.isFile()) {
          revokedExisting = revokedCandidate;
        }
      }
      if (active === null) {
        if (revokedExisting !== null) {
          return {
            status: "ok",
            token: publicRecord(parseJsonFile(revokedExisting)),
            tokens: listRecords()
          };
        }
        return createResultError("token_not_found", "MCP token was not found.");
      }
      var record = parseJsonFile(active);
      record.revokedAt = trim(record.revokedAt) || isoDate(java.lang.System.currentTimeMillis());
      var revoked = tokenFile(ensureDirectory(revokedDirectory()), tokenId);
      atomicWrite(revoked, JSON.stringify(record, null, 2) + "\n");
      if (!active.delete() && active.exists()) {
        throw new Error("Unable to remove the active token record after revocation.");
      }
      return {
        status: "ok",
        token: publicRecord(record),
        tokens: listRecords()
      };
    } catch (error) {
      return createResultError(error.code || "token_revoke_failed", String(error.message || error));
    }
  }

  function unwrapSequenceResult(response) {
    if (response && response.document && response.document.result) {
      return response.document.result;
    }
    if (response && response.doc && response.doc.document && response.doc.document.result) {
      return response.doc.document.result;
    }
    if (response && response.result) {
      return response.result;
    }
    return response;
  }

  function callSequence(contextObject, project, sequence, variables) {
    var params = new HashMap();
    var projectArray = java.lang.reflect.Array.newInstance(java.lang.String, 1);
    projectArray[0] = String(project);
    params.put("__project", projectArray);
    params.put("__sequence", String(sequence));
    params.put("__context", "mcpAuth_" + String(UUID.randomUUID()));
    variables = variables || {};
    for (var key in variables) {
      if (Object.prototype.hasOwnProperty.call(variables, key) && variables[key] !== null && typeof variables[key] !== "undefined") {
        params.put(key, variables[key]);
      }
    }
    var requester = new InternalRequester(params, contextObject.httpServletRequest);
    try {
      var response = requester.processRequest();
      var json = JSON.parse(XMLUtils.XmlToJson(response.getDocumentElement(), true, true, JsonOutput.JsonRoot.docNode).toString());
      return unwrapSequenceResult(json);
    } finally {
      try {
        Engine.theApp.contextManager.remove(requester.getContext());
      } catch (_ignoreContextCleanup) {}
    }
  }

  function setupLocalAgent(contextObject, agent, token) {
    try {
      requireWebAdmin(contextObject);
      if (!isLocalStudio()) {
        return createResultError(
          "local_setup_unavailable",
          "Local agent setup is available only when this application runs from Convertigo Studio on the same workstation."
        );
      }
      var validation = validate(token, contextObject);
      if (!validation || validation.authenticated !== true) {
        return validation && validation.error
          ? createResultError(validation.error.code, validation.error.message)
          : createResultError("invalid_token", "The MCP bearer token is invalid.");
      }
      var normalizedAgent = trim(agent).toLowerCase();
      var sequence;
      var variables = {
        mcpUrl: endpointUrl(contextObject),
        mcpToken: trim(token),
        __nolog: "true"
      };
      if (normalizedAgent === "codex") {
        sequence = "_setupCodex";
      } else if (normalizedAgent === "vibe") {
        sequence = "_setupVibe";
        variables.replaceConfig = false;
      } else if (normalizedAgent === "claude" || normalizedAgent === "claude-code") {
        normalizedAgent = "claude";
        sequence = "_setupClaude";
        variables.configureMcp = true;
      } else {
        return createResultError("unsupported_agent", "Choose Codex, Vibe, or Claude for local setup.");
      }
      var setup = callSequence(contextObject, "lib_ConvertigoMCP", sequence, variables) || {};
      if (String(setup.status || "").toLowerCase() === "error") {
        return setup;
      }
      return {
        status: "ok",
        agent: normalizedAgent,
        configStatus: trim(setup.configStatus),
        configPath: trim(setup.configPath),
        tokenConfigured: setup.tokenConfigured === true || String(setup.tokenConfigured) === "true",
        warnings: setup.warnings || [],
        message: normalizedAgent === "codex"
          ? "Codex is configured. Restart Codex before using the Convertigo MCP server."
          : (normalizedAgent === "claude"
            ? "Claude Code is configured. Start a new Claude Code session before using the Convertigo MCP server."
            : "Vibe is configured. Restart Vibe before using the Convertigo MCP server.")
      };
    } catch (error) {
      return createResultError(error.code || "local_setup_failed", String(error.message || error));
    }
  }

  // hint: what the user does about it, for a token that expired (the endpoint shows it to the agent).
  function invalid(code, message, hint) {
    var result = {
      status: "error",
      authenticated: false,
      error: {
        code: String(code || "invalid_token"),
        message: String(message || "MCP token is invalid.")
      }
    };
    if (trim(hint).length) {
      result.error.hint = String(hint);
    }
    return result;
  }

  // Not a refusal: the token could not be checked, because its store could not be read or C8Oforms could not run its
  // check. The endpoint answers 503, which fails that call only, where a 401 tells the client to get another token (Vibe
  // drops the server for its session). details (the Java exception, with the store path) is for the engine log only.
  function unavailable(code, message, details) {
    return {
      status: "error",
      authenticated: false,
      retryable: true,
      error: {
        code: String(code),
        message: String(message),
        details: String(details || "")
      }
    };
  }

  function isReadFailure(error) {
    var cause = error && error.javaException ? error.javaException : error;
    try {
      return cause instanceof IOException;
    } catch (_notJavaObject) {
      return false;
    }
  }

  // Every call reads the token store while another call, of this Studio or of one sharing its jwt folder, may be
  // rewriting it (lastUsedAt, at most every 5 minutes). A read that fails for a moment (a file held open on Windows, a
  // record replaced on a network share) is read again: read() answers { retry: true } for such an outcome.
  function readStore(read) {
    var outcome = read();
    for (var attempt = 1; attempt < STORE_READ_ATTEMPTS && outcome.retry; attempt++) {
      java.lang.Thread.sleep(STORE_READ_PAUSE_MS * attempt);
      outcome = read();
    }
    return outcome;
  }

  function lookupDurableRecord(tokenId) {
    var roots = tokenRoots();
    var file = null;
    for (var rootIndex = 0; rootIndex < roots.length; rootIndex++) {
      if (tokenFile(revokedDirectory(roots[rootIndex]), tokenId).isFile()) {
        return { revoked: true };
      }
      var candidate = tokenFile(activeDirectory(roots[rootIndex]), tokenId);
      if (file === null && candidate.isFile()) {
        file = candidate;
      }
    }
    if (file === null) {
      return { retry: true, missing: true };
    }
    try {
      return { file: file, record: parseJsonFile(file) };
    } catch (readError) {
      return { retry: true, error: readError };
    }
  }

  // A redeploy of C8Oforms unloads it for about 46 s, and each check in that time answered 503 at once: two such answers
  // ended a No Code Tigo turn on test-nocode (08/12, feedback groups 7f60bc15, 0c5117d3...). A check that could not run
  // is asked again with a backoff (NOCODE_CHECK_PAUSES_MS, 4 s at most so a check sees C8Oforms back within 4 s) until
  // C8Oforms answers, within a budget that keeps a short tool call under the 60 s some hosts give it and lets a call that
  // came at the start of a 46 s redeploy through: NOCODE_CHECK_RETRY_MS from the first try of this check, and NOCODE_OUTAGE_RETRY_MS from
  // the start of the outage this engine saw (kept in the store the server shares, cleared by the first check that runs,
  // started again after NOCODE_OUTAGE_QUIET_MS without a failed check). Past it, a check answers 503 at once, so a long
  // outage does not hold every call for its whole budget. A token C8Oforms refused is never asked again.
  var NOCODE_CHECK_RETRY_MS = 50000;
  var NOCODE_OUTAGE_RETRY_MS = 60000;
  var NOCODE_OUTAGE_QUIET_MS = 120000;
  var NOCODE_CHECK_PAUSES_MS = [500, 1000, 2000, 3000, 4000];
  var NOCODE_OUTAGE_KEY = "lib_ConvertigoMCP.nocodeCheckOutage";

  // One check by C8Oforms: {result} when C8Oforms answered (accepted or refused), {unavailable: details} when it could
  // not run (C8Oforms not loaded: "Unknown project "C8Oforms"", or an error document of the engine instead of its answer).
  function checkC8oFormsOnce(contextObject, parts, header, payload) {
    var validation;
    try {
      validation = callSequence(contextObject, "C8Oforms", "APIV2_McpTokenValidate", {
        headerJson: JSON.stringify(header),
        payloadJson: JSON.stringify(payload),
        signingInput: parts[0] + "." + parts[1],
        signature: parts[2],
        __nolog: "true"
      });
    } catch (error) {
      return { unavailable: String(error.message || error) };
    }
    if (!validation || typeof validation !== "object" || validation.status === undefined || validation.status === null) {
      var engineError = validation && validation.document && validation.document.error ? validation.document.error :
        (validation && validation.error) || {};
      return { unavailable: "C8Oforms gave no answer: " + String(engineError.message || engineError.details || "empty response").substring(0, 300) };
    }
    if (String(validation.status) === "ok" && (validation.authenticated === true || String(validation.authenticated) === "true")) {
      return { result: {
        status: "ok",
        authenticated: true,
        kind: "nocode",
        scope: trim(validation.payload && validation.payload.scope) || "forms:write",
        user: trim(validation.user || (validation.payload && validation.payload.user)),
        payload: validation.payload || payload
      } };
    }
    var error = validation.error ? validation.error : {};
    return { result: invalid(error.code || "invalid_token", error.message || "The C8Oforms MCP token is invalid.") };
  }

  // The start of the outage this engine saw, noted at now: {since, last} in the shared store.
  function noteNocodeOutage(store, now) {
    var since = now;
    try {
      var kept = store ? store.get(NOCODE_OUTAGE_KEY) : null;
      var record = kept == null ? null : JSON.parse(String(kept));
      if (record && now - Number(record.last) >= 0 && now - Number(record.last) < NOCODE_OUTAGE_QUIET_MS && Number(record.since) <= now) {
        since = Number(record.since);
      }
      if (store) {
        store.set(NOCODE_OUTAGE_KEY, JSON.stringify({ since: since, last: now }));
      }
    } catch (_ignoreOutageNote) {}
    return since;
  }

  function clearNocodeOutage(store) {
    try {
      if (store && store.get(NOCODE_OUTAGE_KEY) != null) {
        store.set(NOCODE_OUTAGE_KEY, null);
      }
    } catch (_ignoreOutageClear) {}
  }

  function validateC8oForms(contextObject, parts, header, payload) {
    var store = null;
    try {
      store = contextObject && contextObject.server ? contextObject.server : null;
    } catch (_noStore) {}
    var started = Number(java.lang.System.currentTimeMillis());
    for (var attempt = 0; ; attempt++) {
      var checked = checkC8oFormsOnce(contextObject, parts, header, payload);
      if (!checked.unavailable) {
        clearNocodeOutage(store);
        return checked.result;
      }
      var now = Number(java.lang.System.currentTimeMillis());
      var deadline = Math.min(started + NOCODE_CHECK_RETRY_MS, noteNocodeOutage(store, now) + NOCODE_OUTAGE_RETRY_MS);
      var pause = Math.min(NOCODE_CHECK_PAUSES_MS[Math.min(attempt, NOCODE_CHECK_PAUSES_MS.length - 1)], deadline - now);
      if (pause < 200) {
        // C8Oforms could not check the token (not loaded while it is deployed or reloaded): it did not refuse it. A 401
        // made Vibe drop the server for the rest of the session.
        var waited = Math.round((now - started) / 1000);
        return unavailable("nocode_token_check_unavailable", "C8Oforms could not check the MCP token " +
          (waited >= 1 ? "for " + waited + " s (it is probably being deployed)" : "just now") + ". The token was not refused: retry the call.",
          checked.unavailable);
      }
      java.lang.Thread.sleep(pause);
    }
  }

  function updateLastUsed(file, record, nowMs) {
    var previous = parseIsoDate(record.lastUsedAt);
    if (previous > 0 && nowMs - previous < LAST_USED_WRITE_INTERVAL_MS) {
      return;
    }
    record.lastUsedAt = isoDate(nowMs);
    try {
      atomicWrite(file, JSON.stringify(record, null, 2) + "\n");
    } catch (_ignoreLastUsedWrite) {}
  }

  function validate(token, contextObject) {
    var raw = trim(token);
    if (!raw.length) {
      return invalid("missing_token", "An MCP bearer token is required.");
    }
    var parts = raw.split(".");
    if (parts.length !== 3) {
      return invalid("invalid_token_format", "The MCP bearer token is malformed.");
    }
    var header;
    var payload;
    try {
      header = JSON.parse(decodeBase64Url(parts[0]));
      payload = JSON.parse(decodeBase64Url(parts[1]));
    } catch (_decodeError) {
      return invalid("invalid_token_encoding", "The MCP bearer token cannot be decoded.");
    }
    if (String(header.alg || "") !== "HS256" || String(header.typ || "JWT").toUpperCase() !== "JWT") {
      return invalid("unsupported_token", "The MCP bearer token must be an HS256 JWT.");
    }
    if (String(payload.iss || "") === "C8Oforms") {
      return validateC8oForms(contextObject, parts, header, payload);
    }
    if (String(payload.iss || "") !== ISSUER || String(payload.aud || "") !== AUDIENCE) {
      return invalid("invalid_token_claims", "The MCP bearer token issuer or audience is invalid.");
    }
    var signingInput = parts[0] + "." + parts[1];
    var key = readStore(function () {
      try {
        return { secret: signingKey() };
      } catch (keyError) {
        return { retry: true, error: keyError };
      }
    });
    if (key.error) {
      return isReadFailure(key.error)
        ? unavailable("token_store_unreadable", "The MCP signing key could not be read just now. The token was not refused: retry the call.", key.error.message || key.error)
        : invalid("signing_key_unavailable", String(key.error.message || key.error));
    }
    var expected = sign(signingInput, key.secret);
    if (!signaturesEqual(parts[2], expected)) {
      return invalid("invalid_token_signature", "The MCP bearer token signature is invalid.");
    }
    // The dates are checked once the signature is: an expired managed token is one this engine issued, and it may still
    // open a session to read why it is refused (see managedExpired).
    var nowSeconds = Math.floor(java.lang.System.currentTimeMillis() / 1000);
    if (payload.exp !== null && typeof payload.exp !== "undefined" && nowSeconds >= Number(payload.exp)) {
      var expiredMessage = "MCP token expired: it reached its expiry date (" + isoDate(Number(payload.exp) * 1000) + ").";
      return trim(payload.kind) === "managed"
        ? managedExpired(expiredMessage)
        : invalid("expired_token", expiredMessage, DURABLE_EXPIRED_HINT);
    }
    if (payload.nbf !== null && typeof payload.nbf !== "undefined" && nowSeconds < Number(payload.nbf)) {
      return invalid("token_not_yet_valid", "The MCP bearer token is not valid yet.");
    }
    var kind = trim(payload.kind) || "durable";
    if (kind === "managed") {
      var managedId = safeIdentifier(header.kid);
      if (trim(payload.lease) === "turn") {
        var leaseRefusal = checkManagedLease(contextObject, managedId);
        if (leaseRefusal !== null) {
          return leaseRefusal;
        }
      }
      return {
        status: "ok",
        authenticated: true,
        kind: "managed",
        scope: trim(payload.scope) || "mcp:full",
        user: trim(payload.sub),
        tokenId: managedId,
        payload: payload
      };
    }
    if (kind !== "durable") {
      return invalid("invalid_token_kind", "The MCP bearer token kind is invalid.");
    }
    var tokenId = safeIdentifier(header.kid);
    var jti = trim(payload.jti);
    if (!tokenId.length || !jti.length) {
      return invalid("missing_token_identifier", "The MCP bearer token identifier is missing.");
    }
    var lookup;
    try {
      lookup = readStore(function () {
        return lookupDurableRecord(tokenId);
      });
    } catch (identifierError) {
      return invalid("invalid_token_identifier", String(identifierError.message || identifierError));
    }
    if (lookup.revoked) {
      return invalid("revoked_token", "The MCP bearer token has been revoked.");
    }
    if (lookup.missing) {
      return invalid("revoked_or_unknown_token", "The MCP bearer token is revoked or unknown.");
    }
    if (lookup.error) {
      return isReadFailure(lookup.error)
        ? unavailable("token_store_unreadable", "The MCP token record could not be read just now. The token was not refused: retry the call.", lookup.error.message || lookup.error)
        : invalid("invalid_token_record", String(lookup.error.message || lookup.error));
    }
    var file = lookup.file;
    try {
      var record = lookup.record;
      if (trim(record.id) !== tokenId || trim(record.jtiHash) !== sha256(jti)) {
        return invalid("invalid_token_record", "The MCP bearer token does not match its active record.");
      }
      if (trim(record.revokedAt).length) {
        return invalid("revoked_token", "The MCP bearer token has been revoked.");
      }
      var recordExpiration = parseIsoDate(record.expiresAt);
      if (recordExpiration > 0 && java.lang.System.currentTimeMillis() >= recordExpiration) {
        return invalid("expired_token", "MCP token expired: it reached its expiry date (" + isoDate(recordExpiration) + ").", DURABLE_EXPIRED_HINT);
      }
      updateLastUsed(file, record, java.lang.System.currentTimeMillis());
      return {
        status: "ok",
        authenticated: true,
        kind: "durable",
        scope: trim(record.scope) || "mcp:full",
        user: trim(record.createdBy),
        tokenId: tokenId,
        payload: payload
      };
    } catch (recordError) {
      return invalid("invalid_token_record", String(recordError.message || recordError));
    }
  }

  function bearerToken(contextObject) {
    try {
      var request = contextObject && contextObject.httpServletRequest;
      var authorization = request === null ? null : request.getHeader("Authorization");
      var match = /^\s*Bearer\s+(.+?)\s*$/i.exec(String(authorization || ""));
      return match ? trim(match[1]) : "";
    } catch (_missingRequest) {
      return "";
    }
  }

  // One HTTP request checks its bearer once. Its sequences asked again: mcp_initialize and mcp_tools_list for the feedback
  // consent of a No Code user (js/reporting.js, up to three times for an initialize), several tools for the token kind or
  // user; and the check of a C8Oforms token is a C8Oforms sequence that reads the user's document. A check that
  // authenticated is kept on the request (an attribute, which the sequences it calls see), for the same token.
  var REQUEST_CHECK_ATTRIBUTE = "lib_ConvertigoMCP.bearerCheck";

  // Vibe 3 opens an MCP session for each tool call (initialize, notifications/initialized, tools/call, tools/list: see
  // js/mcp_tools_list_cache.js), so each call checked its token four times, two of them for the handshake. A handshake
  // (initialize, notifications/*, ping) of a token that authenticated less than HANDSHAKE_REUSE_MS ago reuses that check:
  // a handshake reads and changes nothing, and the tools/call or tools/list after it is checked in full. Kept in the
  // store the server shares between requests, under the SHA-256 of the token.
  var HANDSHAKE_CHECKS_KEY = "lib_ConvertigoMCP.handshakeChecks";
  var HANDSHAKE_REUSE_MS = 30000;
  var HANDSHAKE_MAX_ENTRIES = 1000;
  var HANDSHAKE_MAX_BODY = 4096;

  function handshakeBody(body) {
    var text = body === null || body === undefined ? "" : String(body);
    if (!text.length || text.length > HANDSHAKE_MAX_BODY) {
      return false;
    }
    try {
      var call = JSON.parse(text);
      var method = call && typeof call.method === "string" ? call.method : "";
      return method === "initialize" || method === "ping" || /^notifications\//.test(method);
    } catch (_notJson) {
      return false;
    }
  }

  function requestCheck(request, tokenDigest) {
    try {
      var kept = request ? request.getAttribute(REQUEST_CHECK_ATTRIBUTE) : null;
      if (kept == null) {
        return null;
      }
      var record = JSON.parse(String(kept));
      return record && record.token === tokenDigest && record.result && record.result.authenticated === true ? record.result : null;
    } catch (_unreadableRequestCheck) {
      return null;
    }
  }

  function keepRequestCheck(request, tokenDigest, result) {
    try {
      if (request) {
        request.setAttribute(REQUEST_CHECK_ATTRIBUTE, JSON.stringify({ token: tokenDigest, result: result }));
      }
    } catch (_ignoreRequestCheck) {}
  }

  function handshakeCheck(store, tokenDigest, nowMs) {
    var checks = store.get(HANDSHAKE_CHECKS_KEY);
    var kept = checks == null ? null : checks.get(tokenDigest);
    if (kept == null) {
      return null;
    }
    var record = null;
    try {
      record = JSON.parse(String(kept));
    } catch (_unreadableHandshakeCheck) {}
    if (!record || !(nowMs - Number(record.at) >= 0 && nowMs - Number(record.at) < HANDSHAKE_REUSE_MS) || !record.result || record.result.authenticated !== true) {
      checks.remove(tokenDigest);
      return null;
    }
    return record.result;
  }

  function keepHandshakeCheck(store, tokenDigest, result, nowMs) {
    // context.server has no putIfAbsent: of two first writes at once, one map is kept
    if (store.get(HANDSHAKE_CHECKS_KEY) == null) {
      store.set(HANDSHAKE_CHECKS_KEY, new java.util.concurrent.ConcurrentHashMap());
    }
    var checks = store.get(HANDSHAKE_CHECKS_KEY);
    if (checks.size() >= HANDSHAKE_MAX_ENTRIES) {
      var entries = checks.entrySet().iterator();
      while (entries.hasNext()) {
        var record = null;
        try {
          record = JSON.parse(String(entries.next().getValue()));
        } catch (_unreadable) {}
        if (!record || !(nowMs - Number(record.at) >= 0 && nowMs - Number(record.at) < HANDSHAKE_REUSE_MS)) {
          entries.remove();
        }
      }
      if (checks.size() >= HANDSHAKE_MAX_ENTRIES) {
        checks.clear();
      }
    }
    checks.put(tokenDigest, JSON.stringify({ at: nowMs, result: result }));
  }

  // body: the JSON-RPC request of the endpoint, to tell a handshake; the other callers pass nothing.
  function authenticateRequest(contextObject, body) {
    var token = bearerToken(contextObject);
    if (!token.length) {
      return validate(token, contextObject);
    }
    var request = null;
    var store = null;
    try {
      request = contextObject.httpServletRequest || null;
      store = contextObject.server || null;
    } catch (_noRequestOrStore) {}
    var tokenDigest = sha256(token);
    var same = requestCheck(request, tokenDigest);
    if (same !== null) {
      return same;
    }
    var nowMs = Number(java.lang.System.currentTimeMillis());
    if (store !== null && handshakeBody(body)) {
      var reused = null;
      try {
        reused = handshakeCheck(store, tokenDigest, nowMs);
      } catch (_ignoreHandshakeCheck) {}
      if (reused !== null) {
        keepRequestCheck(request, tokenDigest, reused);
        return reused;
      }
    }
    var result = validate(token, contextObject);
    if (result && result.authenticated === true) {
      keepRequestCheck(request, tokenDigest, result);
      if (store !== null) {
        try {
          keepHandshakeCheck(store, tokenDigest, result, nowMs);
        } catch (_ignoreKeepHandshake) {}
      }
    }
    return result;
  }

  // The retryable answers of the endpoint, for the Agent Bridge of the same engine: Vibe reports any HTTP error of an MCP
  // as mcp_http_error, not retryable, without its status or its body, so the 503 of a token C8Oforms could not check
  // (C8Oforms deployed during a No Code turn, test-nocode 28/10) read as a lasting failure (feedback group 1d0f4cb9).
  // The last one of each Tigo conversation (X-Convertigo-Conversation-Id, which the Bridge sends) is kept for
  // RETRYABLE_ANSWER_KEEP_MS in the store the server shares between projects, as one JSON string {at, status, code}.
  var RETRYABLE_ANSWERS_KEY = "lib_ConvertigoMCP.retryableAnswers";
  var RETRYABLE_ANSWER_KEEP_MS = 10 * 60000;

  function noteRetryableAnswer(contextObject, status, code) {
    try {
      var request = contextObject && contextObject.httpServletRequest;
      var conversationId = request ? trim(request.getHeader("X-Convertigo-Conversation-Id")) : "";
      var store = contextObject ? contextObject.server : null;
      if (!/^[A-Za-z0-9._-]{1,128}$/.test(conversationId) || !store) {
        return false;
      }
      // context.server has no putIfAbsent: the first retryable answer of the engine creates the map
      if (store.get(RETRYABLE_ANSWERS_KEY) == null) {
        store.set(RETRYABLE_ANSWERS_KEY, new Packages.java.util.concurrent.ConcurrentHashMap());
      }
      var answers = store.get(RETRYABLE_ANSWERS_KEY);
      var at = Number(Packages.java.lang.System.currentTimeMillis());
      var kept = answers.entrySet().iterator();
      while (kept.hasNext()) {
        var answer = null;
        try {
          answer = JSON.parse(String(kept.next().getValue()));
        } catch (_unreadable) {}
        if (!answer || !(at - Number(answer.at) < RETRYABLE_ANSWER_KEEP_MS)) {
          kept.remove();
        }
      }
      answers.put(conversationId, JSON.stringify({ at: at, status: Number(status), code: String(code || "") }));
      return true;
    } catch (_ignoreNote) {
      return false;
    }
  }

  C8O.mcpAuth.adminStatus = adminStatus;
  C8O.mcpAuth.list = list;
  C8O.mcpAuth.createDurable = createDurable;
  C8O.mcpAuth.createManaged = createManaged;
  C8O.mcpAuth.revoke = revoke;
  C8O.mcpAuth.validate = validate;
  C8O.mcpAuth.authenticateRequest = authenticateRequest;
  C8O.mcpAuth.noteRetryableAnswer = noteRetryableAnswer;
  C8O.mcpAuth.setupLocalAgent = setupLocalAgent;
  C8O.mcpAuth.isWebAdmin = isWebAdmin;
  C8O.mcpAuth.endpointUrl = endpointUrl;
})();

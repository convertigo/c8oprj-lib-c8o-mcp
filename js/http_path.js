// The URL of an HTTP transaction, as HttpConnector (and ProxyHttpConnector, which keeps it) builds it, on purpose and kept
// as it is: http[s]://host[:port], the root path of its connector (baseDir, "/" by default), then the sub path of the
// transaction (subDir); a sub path that starts with http is a whole URL and replaces them. A root path that ends with /
// and a sub path that starts with / keep both. A path that then starts with //: over HTTP the URL goes as it is, over
// HTTPS the method receives the path alone and reads //users/1 as a host name, so the request goes to /1 (e9-A-cli,
// 08/12: baseDir left to its default, subDir /users/{num}, a 404 answered {}, read as an empty answer with no error in
// the log). A // further in (/api//users) goes as it is. A warning where a write brings it: js/project_source_sync.js
// (the files) and js/databaseobject_batch.js (tree-apply).
if (typeof C8O === "undefined") { var C8O = {}; }
C8O.httpPath = {
  // the connector classes that build the URL this way (short names, as the source files write them)
  CONNECTOR: /^connectors\.(Proxy)?HttpConnector$/,
  TRANSACTION: /^transactions\.\w*HttpTransaction$/,
  // the warning for a transaction of the connector, or null; the paths are quoted with ' (an answer read JSON-encoded
  // escapes ")
  doubleSlash: function (connector, baseDir, subDir) {
    var root = String(baseDir == null ? "" : baseDir);
    var sub = String(subDir == null ? "" : subDir);
    if (root.charAt(root.length - 1) !== "/" || sub.charAt(0) !== "/") {
      return null;
    }
    return "baseDir '" + root + "' of " + connector + (root === "/" ? " (its default value)" : "") + " and subDir '" + sub + "' join as '" + root + sub + "': " +
      (root === "/" ? "over HTTPS the request goes to another path." : "the request path keeps the double /.") + " Remove one of the two /.";
  }
};

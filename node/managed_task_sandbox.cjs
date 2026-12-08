"use strict";
// Server-owned launch policy. Callers cannot opt out through tool inputs.
var fs = require('fs');
var path = require('path');
var cp = require('child_process');
var SYSTEM_READ = ['/bin', '/sbin', '/lib', '/lib32', '/lib64', '/usr/bin', '/usr/sbin', '/usr/lib', '/usr/lib64', '/usr/share', '/etc/ssl/certs', '/etc/resolv.conf', '/etc/nsswitch.conf', '/etc/gai.conf', '/etc/localtime', '/dev', '/sys', '/proc/self', '/proc/thread-self', '/proc/cpuinfo', '/proc/meminfo', '/proc/stat', '/proc/uptime', '/proc/version'];
// Reviewed runtime series: from 3.1.0 to 3.1.5 the CLI flags, the environment settings and the tool allow-list this policy
// relies on are unchanged, and the tools 3.1.5 adds go through the allow-list. Another minor or major version
// requires reviewing this policy again.
var RUNTIME_SERIES = '3.1';
var RUNTIME_VERSION_RANGE = RUNTIME_SERIES + '.x';
function runtimeVersionAccepted(text) {
  var found = /(?:^|\s)(\d+)\.(\d+)\.(\d+)(?=\s|$)/.exec(text || '');
  return !!found && found[1] + '.' + found[2] === RUNTIME_SERIES;
}
function allowedTools(config) {
  if (!['Convertigo', 'convertigo-flow'].includes(config.server || 'Convertigo')) throw new Error('Unsupported managed task server');
  var names = [(config.server || 'Convertigo') + '_*', 'todo', 'skill'];
  if (config.pack !== 'flow' && config.nativeFileToolsAllowed === true) names = names.concat(['read_file', 'write_file', 'edit']);
  return names;
}
function policyLines(config) {
  return ['enable_auto_approve = true', 'bypass_tool_permissions = false', 'enabled_tools = ' + JSON.stringify(allowedTools(config)), 'enable_background_processes = false', 'enable_subagents = false', 'outside_workdir = "deny"'];
}
function prepare(config, home, deps) {
  deps = deps || {};
  var owner = config.executionScope === 'studio-owner';
  var linux = (deps.platform || process.platform) === 'linux';
  if (!linux && !owner) throw new Error('Managed tasks require Landlock confinement');
  var helper = config.sandboxHelper || '/usr/local/bin/c8o-agent-sandbox';
  if (!path.isAbsolute(helper) || !path.isAbsolute(config.vibeBin)) throw new Error('Managed task executables must be absolute paths');
  var exec = deps.spawnSync || cp.spawnSync;
  var probe = linux ? exec(helper, ['--probe'], {encoding: 'utf8', timeout: 5000, env: {}, maxBuffer: 4096}) : null;
  var confined = !!(probe && !probe.error && probe.status === 0 && /^[1-9]\d*\s*$/.test(probe.stdout || ''));
  if (!confined && !owner) throw new Error('Managed tasks require a usable Landlock helper');
  // Derived here, never copied from the caller's task fields.
  config.nativeFileToolsAllowed = confined;
  var runtime = path.dirname(path.dirname(config.vibeBin));
  var ro = SYSTEM_READ.concat([runtime]);
  // A venv may use a Python installation outside its own directory.
  try {
    var python = fs.realpathSync(path.join(runtime, 'bin', 'python3'));
    ro.push(python);
    var pythonPrefix = path.dirname(path.dirname(python));
    // Never grant a whole system prefix such as /usr/local: it can also hold the engine.
    ['lib', 'lib64'].forEach(function (folder) {
      var lib = path.join(pythonPrefix, folder);
      try { fs.readdirSync(lib).filter(function (name) { return /^python\d+\.\d+$|^libpython[\d.]+\.so(?:\.[\d.]+)?$/.test(name); }).forEach(function (name) { ro.push(path.join(lib, name)); }); } catch (_noLib) {}
    });
  } catch (_noPython) {}
  if (config.sandboxPythonPath) ro.push(config.sandboxPythonPath);
  var prefix = [];
  ro.forEach(p => prefix.push('--ro', p));
  [config.outDir, config.workdir, '/dev/null'].forEach(p => prefix.push('--rw', p));
  prefix.push('--', config.vibeBin);
  var env = Object.assign({}, deps.env || process.env, {VIBE_HOME: home, HOME: home, XDG_CACHE_HOME: path.join(home, '.cache'), TMPDIR: path.join(home, '.tmp')});
  // Environment and CLI overrides keep project-level settings from widening the task policy.
  env.VIBE_ENABLED_TOOLS = JSON.stringify(allowedTools(config));
  env.VIBE_ENABLE_BACKGROUND_PROCESSES = 'false';
  env.VIBE_ENABLE_SUBAGENTS = 'false';
  env.VIBE_OUTSIDE_WORKDIR = 'deny';
  env.VIBE_ENABLE_AUTO_APPROVE = 'true';
  env.VIBE_BYPASS_TOOL_PERMISSIONS = 'false';
  fs.mkdirSync(env.TMPDIR, {recursive: true});
  // Do not inherit a global Python hook; ABI 1 compatibility comes from the shipped helper only.
  delete env.PYTHONPATH;
  if (config.sandboxPythonPath) env.PYTHONPATH = config.sandboxPythonPath;
  var bin = confined ? helper : config.vibeBin;
  if (!confined) prefix = [];
  var version = exec(bin, prefix.concat(['--version']), {encoding: 'utf8', timeout: 10000, env: env, cwd: config.workdir, maxBuffer: 4096});
  if (version.error || version.status !== 0 || !runtimeVersionAccepted(version.stdout)) throw new Error('Managed task runtime version must be ' + RUNTIME_VERSION_RANGE);
  return {bin: bin, prefix: prefix, env: env, confined: confined, scope: owner ? 'studio-owner' : 'shared',
    warning: confined ? '' : 'Local Studio owner task runs with the developer operating-system permissions; no kernel confinement is available.'};
}
module.exports = {prepare, allowedTools, policyLines, runtimeVersionAccepted, RUNTIME_VERSION_RANGE};

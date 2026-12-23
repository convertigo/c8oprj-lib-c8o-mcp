// The viewer address of the conversation and the refusals of browser verification (js/browser_reach.js), used by
// viewer-sign-in (js/viewer_session.js) and browser-verify (js/tools_browser_verify.js). TigoAccess 01958cb5, c18e4f67:
// the viewer address of an Eclipse Studio refused 8 times without naming the one expected; bf747331, cede85e7,
// f4ad6e82: a Studio browser that does not answer, called 5 times in a minute.
// node --test tests/scripts/validate_viewer_address.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

function load(opts) {
  const o = Object.assign({ now: 5000000 }, opts || {});
  const clock = { now: o.now };
  const context = {
    C8O: {},
    Packages: { com: { twinsoft: { convertigo: { engine: { Engine: {
      isStudioMode: () => true, isDesktopStudio: () => false,
      theApp: { databaseObjectsManager: { existsProject: () => true } } } } } } },
      org: { mozilla: { javascript: { Synchronizer: function (fn) { return fn; } } } } },
    java: {
      lang: { System: { currentTimeMillis: () => clock.now }, Byte: { TYPE: 'byte' }, reflect: { Array: { newInstance: (_t, n) => new Array(n).fill(0) } } },
      security: { SecureRandom: function () { this.nextBytes = (b) => { for (let i = 0; i < b.length; i++) b[i] = (i * 31) % 256 - 128; }; } },
      util: { concurrent: { ConcurrentHashMap: function () {
        const m = new Map();
        Object.assign(this, { put: (k, v) => m.set(String(k), v), get: (k) => m.has(String(k)) ? m.get(String(k)) : null,
          remove: (k) => { const v = m.has(String(k)) ? m.get(String(k)) : null; m.delete(String(k)); return v; }, size: () => m.size, clear: () => m.clear(),
          entrySet: () => ({ iterator: () => { const keys = [...m.keys()]; let i = -1; return { hasNext: () => i + 1 < keys.length, next: () => { i++; return { getValue: () => m.get(keys[i]) }; }, remove: () => m.delete(keys[i]) }; } }) });
      } } }
    }
  };
  context.include = (file) => vm.runInContext(read(file), context, { filename: file });
  vm.createContext(context);
  context.include('js/browser_reach.js');
  context.C8O.browserReach.host = {
    now: () => clock.now,
    digest: (v) => 'd:' + v,
    newMap: () => { const m = new Map(); return { get: (k) => m.has(k) ? m.get(k) : null, put: (k, v) => m.set(k, v), remove: (k) => m.delete(k), size: () => m.size, keySet: () => ({ toArray: () => [...m.keys()] }) }; }
  };
  context.include('js/viewer_session.js');
  const store = {};
  const ctxFor = (conversation) => ({
    server: { get: (k) => (k in store ? store[k] : null), set: (k, v) => { store[k] = v; } },
    httpServletRequest: { getHeader: (name) => name === 'X-Convertigo-Conversation-Id' ? conversation : '' }
  });
  return { context, reach: context.C8O.browserReach, viewer: context.C8O.viewerSession, ctxFor, clock };
}

const helperHost = (seen, probe) => ({
  cdpEndpoint: () => 'http://127.0.0.1:39084',
  probe: () => probe === undefined ? 'http://127.0.0.1:39084' : probe,
  run: (_h, input) => { seen.push(input); return { status: 'signed_in', signedIn: true, url: input.url, sessionUser: 'demo@x.io' }; },
  playwrightModule: () => '/fixture/playwright-core'
});

test('mobile-builder-open leaves its address for the conversation; viewer-sign-in without url or project takes it', () => {
  const t = load();
  const ctx = t.ctxFor('conv-1');
  t.reach.rememberViewer(ctx, 'Sales', { viewerHomeUrl: 'http://192.168.1.20:8100/home', viewerBaseUrl: 'http://192.168.1.20:8100' });
  const seen = [];
  const result = t.viewer.signIn(ctx, { user: 'demo@x.io' }, helperHost(seen));
  assert.equal(result.signedIn, true);
  assert.equal(seen[0].url, 'http://192.168.1.20:8100/home');
  assert.equal(seen[0].project, 'Sales');
  // the same origin with another route is the viewer too; another conversation knows nothing of it
  t.viewer.signIn(ctx, { project: 'Sales', user: 'demo@x.io', url: 'http://192.168.1.20:8100/orders' }, helperHost(seen));
  assert.equal(seen[1].url, 'http://192.168.1.20:8100/orders');
  assert.equal(t.reach.lastViewer(t.ctxFor('conv-2'), 'Sales'), null);
  // a loopback address with no trailing slash is local
  assert.equal(t.reach.viewerUrlAccepted('http://localhost:4200', null), true);
  assert.equal(t.reach.viewerUrlAccepted('https://evil.example.com/p', null), false);
});

test('a refused address names the one expected; the second refusal says browser verification is unavailable here', () => {
  const t = load();
  const ctx = t.ctxFor('conv-3');
  t.reach.rememberViewer(ctx, 'Sales', { viewerHomeUrl: 'http://localhost:51234/home' });
  const seen = [];
  assert.throws(() => t.viewer.signIn(ctx, { project: 'Sales', user: 'demo@x.io', url: 'http://studio-host:18080/x' }, helperHost(seen)),
    (e) => /url must be the viewerHomeUrl of mobile-builder-open \(a local address of this Studio\): http:\/\/localhost:51234\/home for Sales, or leave url out to use it \(got http:\/\/studio-host:18080\/x\)\./.test(e.message)
      && e.message.indexOf('unavailable here') < 0);
  assert.throws(() => t.viewer.signIn(ctx, { project: 'Sales', user: 'demo@x.io' }, helperHost(seen, '')),
    /The Studio browser does not answer at http:\/\/127\.0\.0\.1:39084: the viewer is closed[\s\S]*Browser verification is unavailable here[\s\S]*requestable-execute/);
  assert.equal(seen.length, 0);
  // without any mobile-builder-open, the refusal says to call it
  const fresh = load();
  assert.throws(() => fresh.viewer.signIn(fresh.ctxFor('c'), { project: 'Sales', user: 'demo@x.io', url: 'http://10.0.0.5:8100/' }, helperHost([])),
    /call mobile-builder-open on the project first, then call again without url/);
});

test('refusals older than the window do not count', () => {
  const t = load();
  const ctx = t.ctxFor('conv-4');
  assert.equal(t.reach.refused(ctx, 'x'), 'x');
  t.clock.now += t.reach.REFUSAL_KEEP_MS + 1;
  assert.equal(t.reach.refused(ctx, 'y'), 'y');
  assert.match(t.reach.refused(ctx, 'z'), /^z Browser verification is unavailable here/);
});

test('browser-verify takes the address too, and counts its browser refusals once', () => {
  const src = read('js/tools_browser_verify.js');
  assert.match(src, /reach\.lastViewer\(contextObject, params\.project\)/);
  assert.match(src, /error\.browserRefusalCounted === true/);
  const t = load();
  t.context.include('js/tools_browser_verify.js');
  const bv = t.context.C8O.browserVerify;
  for (const m of ['url must be the viewerHomeUrl of mobile-builder-open', 'browserControlReady false: the Studio browser does not answer on 127.0.0.1:1',
    'signInAs a failed (no_viewer): The Studio browser does not show the application of P']) assert.equal(bv.isBrowserRefusal(m), true, m);
  assert.equal(bv.isBrowserRefusal('paths is required'), false);
  assert.match(read('js/tools_mobile_builder_open.js'), /C8O\.browserReach\.rememberViewer\(context, project, openMobileBuilderResult\)/);
});

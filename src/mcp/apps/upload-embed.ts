/**
 * The upload dropzone as an MCP App: `create_upload_link` names this
 * resource in `_meta.ui.resourceUri`, and a host that supports MCP Apps
 * (claude.ai) renders it inside the chat, so the person drops the file where
 * they already are. Every other host shows the link in the tool's text.
 *
 * WHY ITS OWN DOCUMENT and not the app's `/upload/{id}` page in a frame: the app
 * answers `X-Frame-Options: DENY`, and the host renders an MCP App from HTML it
 * fetched through `resources/read` anyway. So this is a small hand-written page
 * with an inline script (nothing here bundles browser code), speaking the MCP Apps
 * postMessage JSON-RPC to the host and calling the same session-less
 * `/api/v1/upload-requests/{id}` routes as the page: one `PUT` per file, whose
 * bytes the app streams into Storage, so the embed talks to the app's origin
 * only. It takes STORAGE files only: a videos request shows a button that opens
 * the page, because the video pipeline needs a streaming SHA-256 and a multipart
 * upload the page already has.
 *
 * ⛔ Names no vendor.
 *
 * Registered by `registerResources`, BESIDE `registerTools` rather than inside
 * it, so the fake servers in the tool tests (which implement only
 * `registerTool`) keep working.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { STORAGE_MAX_FILE_BYTES } from '../../platform';

export const UPLOAD_UI_URI = 'ui://pepita/upload';
/** The MCP Apps mime type: HTML the host renders in a sandboxed iframe. */
export const UPLOAD_UI_MIME = 'text/html;profile=mcp-app';

export interface UploadEmbedConfig {
  /** Where `/api/v1/upload-requests/…` lives: the app's origin. */
  appOrigin: string;
}

const origin = (u: string) => new URL(u).origin;

/** The resource's `_meta.ui`: the host builds the iframe's CSP from it, so the
 *  embed may call exactly the app, and nothing else. */
export function uploadEmbedMeta(cfg: UploadEmbedConfig) {
  return {
    ui: {
      csp: { connectDomains: [origin(cfg.appOrigin)] },
      prefersBorder: true
    }
  };
}

/** A value inlined into the script, safe against `</script>` in it. */
const inline = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c');

export function uploadEmbedHtml(cfg: UploadEmbedConfig): string {
  // Function replacers, so a `$` in a value is never read as a pattern.
  return HTML.replace('__APP_ORIGIN__', () => inline(origin(cfg.appOrigin))).replace(
    '__MAX_BYTES__',
    () => inline(STORAGE_MAX_FILE_BYTES)
  );
}

export function registerResources(server: McpServer, cfg: UploadEmbedConfig): void {
  const html = uploadEmbedHtml(cfg);
  const _meta = uploadEmbedMeta(cfg);
  server.registerResource(
    'upload',
    UPLOAD_UI_URI,
    {
      title: 'Upload files',
      description: 'A dropzone for the files create_upload_link asked for.',
      mimeType: UPLOAD_UI_MIME,
      _meta
    },
    async () => ({ contents: [{ uri: UPLOAD_UI_URI, mimeType: UPLOAD_UI_MIME, text: html, _meta }] })
  );
}

const HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Upload files</title>
<style>
:root { --bg: #ffffff; --fg: #1d1d1f; --muted: #6e6e73; --line: #d2d2d7; --accent: #2f6fde; --ok: #1f8a4c; --bad: #c62828; color-scheme: light; }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { --bg: #1c1c1e; --fg: #f5f5f7; --muted: #a1a1a6; --line: #3a3a3c; --accent: #6ea0ff; --ok: #5fd08a; --bad: #ff7b72; color-scheme: dark; } }
:root[data-theme="dark"] { --bg: #1c1c1e; --fg: #f5f5f7; --muted: #a1a1a6; --line: #3a3a3c; --accent: #6ea0ff; --ok: #5fd08a; --bad: #ff7b72; color-scheme: dark; }
* { box-sizing: border-box; }
body { margin: 0; padding: 16px; background: var(--color-background-primary, var(--bg)); color: var(--color-text-primary, var(--fg)); font: 14px/1.45 var(--font-sans, system-ui, -apple-system, "Segoe UI", sans-serif); }
h1 { font-size: 16px; margin: 0 0 4px; }
p { margin: 0 0 12px; }
.muted { color: var(--muted); }
.zone { display: block; border: 1.5px dashed var(--line); border-radius: 10px; padding: 14px; margin: 0 0 10px; cursor: pointer; }
.zone.over { border-color: var(--accent); }
.zone input { display: none; }
.label { font-weight: 600; }
.file { margin-top: 8px; }
.bar { height: 4px; background: var(--line); border-radius: 2px; overflow: hidden; margin-top: 4px; }
.bar > i { display: block; height: 100%; width: 0; background: var(--accent); }
.done { color: var(--ok); }
.error { color: var(--bad); }
code { font-size: 12px; word-break: break-all; user-select: all; }
.button { display: inline-block; padding: 8px 14px; border-radius: 8px; background: var(--accent); color: #fff; text-decoration: none; font-weight: 600; }
</style>
</head>
<body>
<main id="app"><p class="muted">Loading…</p></main>
<script>
(function () {
  var APP_ORIGIN = __APP_ORIGIN__;
  var MAX_BYTES = __MAX_BYTES__;
  var EXPIRED = 'This link has expired. Ask for a new one.';
  var expiresAt = Infinity;
  var app = document.getElementById('app');
  var nextId = 1;
  var pending = {};
  var apiBase = null;

  // ── The MCP Apps channel: JSON-RPC 2.0 over postMessage to the host ──
  function send(msg) { window.parent.postMessage(msg, '*'); }
  function request(method, params) {
    var id = nextId++;
    send({ jsonrpc: '2.0', id: id, method: method, params: params || {} });
    return new Promise(function (resolve, reject) { pending[id] = { resolve: resolve, reject: reject }; });
  }
  function notify(method, params) { send({ jsonrpc: '2.0', method: method, params: params || {} }); }

  window.addEventListener('message', function (e) {
    if (e.source !== window.parent) return;
    var m = e.data;
    if (!m || m.jsonrpc !== '2.0') return;
    if (!m.method && m.id != null && pending[m.id]) {
      var p = pending[m.id];
      delete pending[m.id];
      if (m.error) p.reject(new Error(m.error.message || 'host error')); else p.resolve(m.result);
      return;
    }
    if (m.method === 'ui/notifications/tool-result') onToolResult(m.params || {});
    else if (m.method === 'ui/notifications/host-context-changed') applyContext(m.params);
    else if (m.method && m.id != null) {
      // A request from the host (e.g. ui/resource-teardown): nothing to clean up.
      if (m.method === 'ui/resource-teardown') send({ jsonrpc: '2.0', id: m.id, result: {} });
      else send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found' } });
    }
  });

  function applyContext(ctx) {
    if (!ctx) return;
    if (ctx.theme === 'light' || ctx.theme === 'dark') document.documentElement.setAttribute('data-theme', ctx.theme);
    var vars = ctx.styles && ctx.styles.variables;
    if (vars) Object.keys(vars).forEach(function (k) { if (vars[k]) document.documentElement.style.setProperty(k, vars[k]); });
  }

  request('ui/initialize', {
    protocolVersion: '2026-01-26',
    appInfo: { name: 'pepita-upload', version: '1.0.0' },
    appCapabilities: {}
  }).then(function (r) {
    applyContext(r && r.hostContext);
    notify('ui/notifications/initialized', {});
  }).catch(function () { notify('ui/notifications/initialized', {}); });

  if (window.ResizeObserver) {
    new ResizeObserver(function () {
      notify('ui/notifications/size-changed', { height: document.documentElement.scrollHeight });
    }).observe(document.body);
  }

  // ── Rendering ──
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function show(nodes) {
    app.textContent = '';
    nodes.forEach(function (n) { app.appendChild(n); });
  }
  function message(text, cls) { show([el('p', cls || 'muted', text)]); }
  function mb(bytes) { return (bytes / 1048576).toFixed(bytes < 10485760 ? 1 : 0) + ' MB'; }

  function openPage(url) {
    var a = el('a', 'button', 'Open the upload page');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener';
    a.addEventListener('click', function (e) {
      e.preventDefault();
      request('ui/open-link', { url: url }).catch(function () { window.open(url, '_blank', 'noopener'); });
    });
    return a;
  }

  function onToolResult(result) {
    var sc = result.structuredContent || {};
    if (!sc.apiBase || !sc.url) return message('This upload link could not be read. Use the link in the reply instead.', 'error');
    var ok = false;
    try { ok = new URL(sc.apiBase).origin === APP_ORIGIN; } catch (e) { ok = false; }
    if (!ok) return message('This upload link could not be read. Use the link in the reply instead.', 'error');
    if (sc.target === 'videos') {
      return show([
        el('h1', null, 'Upload your videos'),
        el('p', 'muted', 'Videos are uploaded on the pepita page, which shows the per-minute charge and the credit available before anything is charged.'),
        openPage(sc.url)
      ]);
    }
    apiBase = sc.apiBase;
    fetch(apiBase, { headers: { Accept: 'application/json' } })
      .then(readJson)
      .then(function (state) { render(state, sc.url); })
      .catch(function (err) { message(err.message, 'error'); });
  }

  function render(state, pageUrl) {
    var head = [el('h1', null, 'Upload to ' + ((state.site && state.site.name) || 'your site'))];
    if (state.ask) head.push(el('p', null, state.ask));
    if (state.expired) return show(head.concat([el('p', 'error', EXPIRED)]));
    expiresAt = state.expiresAt || Infinity;
    var slots = state.slots && state.slots.length ? state.slots : null;
    var zones = slots
      ? slots.map(function (s, i) { return zone(s.label, s.accept, i, state.files || []); })
      : [zone('Drop files here, or click to choose', null, null, state.files || [])];
    var foot = el('p', 'muted', 'Up to ' + mb(MAX_BYTES) + ' per file. ');
    var a = el('a', null, 'Open the full page');
    a.href = pageUrl; a.target = '_blank'; a.rel = 'noopener';
    foot.appendChild(a);
    show(head.concat(zones, [foot]));
  }

  function zone(label, accept, slot, files) {
    var z = el('label', 'zone');
    var input = el('input');
    input.type = 'file';
    if (slot === null) input.multiple = true;
    if (accept) input.accept = accept.map(function (x) { return '.' + x; }).join(',');
    z.appendChild(input);
    z.appendChild(el('div', 'label', label));
    if (accept) z.appendChild(el('div', 'muted', accept.map(function (x) { return '.' + x; }).join(', ')));
    files.filter(function (f) { return f.slot === slot && f.status === 'ready'; }).forEach(function (f) {
      var row = el('div', 'file');
      row.appendChild(el('div', 'done', '✓ ' + f.name));
      if (f.url) row.appendChild(el('code', null, f.url));
      z.appendChild(row);
    });
    function take(list) {
      var chosen = Array.prototype.slice.call(list || []);
      if (slot !== null) chosen = chosen.slice(0, 1);
      chosen.forEach(function (file) { upload(file, slot, z); });
    }
    input.addEventListener('change', function () { take(input.files); input.value = ''; });
    z.addEventListener('dragover', function (e) { e.preventDefault(); z.classList.add('over'); });
    z.addEventListener('dragleave', function () { z.classList.remove('over'); });
    z.addEventListener('drop', function (e) { e.preventDefault(); z.classList.remove('over'); take(e.dataTransfer && e.dataTransfer.files); });
    return z;
  }

  // ── Uploading: one PUT per file, the bytes as the body ──
  function readJson(res) {
    return res.json().catch(function () { return {}; }).then(function (body) {
      if (!res.ok) throw new Error(body.message || 'Something went wrong (' + res.status + ').');
      return body;
    });
  }
  function put(url, file, bar) {
    return new Promise(function (resolve, reject) {
      var x = new XMLHttpRequest();
      x.open('PUT', url);
      // Octet-stream: the body is the file's raw bytes, never a form.
      x.setRequestHeader('Content-Type', 'application/octet-stream');
      x.setRequestHeader('Accept', 'application/json');
      x.upload.onprogress = function (e) { if (e.lengthComputable) bar.style.width = Math.round((e.loaded / e.total) * 100) + '%'; };
      x.onload = function () {
        var body = {};
        try { body = JSON.parse(x.responseText) || {}; } catch (e) { body = {}; }
        if (x.status >= 200 && x.status < 300) resolve(body);
        else reject(new Error(body.message || 'The upload was refused (' + x.status + '). Try again.'));
      };
      x.onerror = function () { reject(new Error('The connection dropped. Try again.')); };
      x.send(file);
    });
  }
  function upload(file, slot, z) {
    var row = el('div', 'file');
    var name = el('div', null, file.name + ' · ' + mb(file.size));
    var track = el('div', 'bar');
    var bar = el('i');
    track.appendChild(bar);
    row.appendChild(name);
    row.appendChild(track);
    z.appendChild(row);
    function fail(err) { track.remove(); row.appendChild(el('div', 'error', err.message)); }
    if (file.size > MAX_BYTES) return fail(new Error('This file is larger than ' + mb(MAX_BYTES) + '.'));
    // Checked before sending: the server would only refuse once the whole body arrived.
    if (Date.now() >= expiresAt) return fail(new Error(EXPIRED));
    var url = apiBase + '/files?name=' + encodeURIComponent(file.name);
    if (slot !== null) url += '&slot=' + slot;
    put(url, file, bar)
      .then(function (r) {
        track.remove();
        name.className = 'done';
        name.textContent = '✓ ' + file.name;
        if (r.file && r.file.url) row.appendChild(el('code', null, r.file.url));
        row.appendChild(el('div', 'muted', 'Done. You can go back to your chat.'));
      })
      .catch(fail);
  }
})();
</script>
</body>
</html>
`;

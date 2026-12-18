/** Actual page handlers/effects with controlled React hooks and fake fetch.
 * No browser hydration, database or provider calls; not a live acceptance test. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
const dependencies = createRequire(import.meta.url);
const root = fileURLToPath(new URL('../../', import.meta.url));
const pageFile = path.join(root, 'app/azure/page.tsx');
const source = fs.readFileSync(process.argv[2] || pageFile, 'utf8');
const stateNames = [...source.matchAll(/const \[([a-zA-Z]+),\s*set\w+\]\s*=\s*useState/g)].map(m => m[1]);
const ID = '11111111-1111-4111-8111-111111111111';
const HISTORY_ID = '22222222-2222-4222-8222-222222222222';
const A = 'https://alpha.public.com/a', B = 'https://beta.public.com/b';
const historyItem = { id: HISTORY_ID, raw_input: A, status: 'complete', verdict: 'unknown', created_at: '2026-12-18T12:00:00.000Z' };
const read = (id = ID, raw = A) => ({ scan: { id, raw_input: raw, input_type: 'url', status: 'complete', verdict: 'unknown', ai_explanation: null, recommended_action: null }, evidence: [{ title: 'Retained evidence', detail: null }] });
const response = (status, body) => ({ status, ok: status === 200 || status === 201, json: async () => body });
const tick = () => new Promise(resolve => setImmediate(resolve));
function find(tree, predicate) {
  if (!tree || typeof tree !== 'object') return [];
  return [...(predicate(tree) ? [tree] : []), ...React.Children.toArray(tree.props?.children).flatMap(c => find(c, predicate))];
}
function fixture(seed = {}) {
  const state = { input: A, authState: 'signed_in', historyBusy: false, history: { scans: [historyItem], has_more: false }, ...seed };
  const refs = [], requests = [], timers = [];
  let cursor = 0, refCursor = 0, effects = [];
  const cache = new Map();
  function load(file) {
    if (cache.has(file)) return cache.get(file);
    const exports = {}; cache.set(file, exports);
    const compiled = ts.transpileModule(file === pageFile ? source : fs.readFileSync(file, 'utf8'), {
      fileName: file, compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020 }
    }).outputText;
    vm.runInNewContext(compiled, { exports, URL, AbortController,
      setTimeout(fn) { timers.push(fn); return timers.length; }, clearTimeout() {},
      window: { matchMedia: () => ({ matches: true }), setInterval() { return 0; }, clearInterval() {} },
      document: { getElementById: () => ({ scrollIntoView() {} }), addEventListener() {}, removeEventListener() {} },
      fetch(url, options) { return new Promise(resolve => requests.push({ url, options, resolve })); },
      require(name) {
        if (name === 'react') return { ...React, useCallback: fn => fn,
          useEffect(fn, deps) { effects.push({ fn, deps }); },
          // The fixture represents an already established session; match its
          // authoritative auth ref as well as the display state.
          useRef(initial) { const i = refCursor++; return refs[i] ??= { current: initial === 'checking' ? state.authState : initial }; },
          useState(initial) { const key = stateNames[cursor++]; assert.ok(key, 'unmapped page state');
            if (!Object.hasOwn(state, key)) state[key] = initial;
            return [state[key], next => { state[key] = typeof next === 'function' ? next(state[key]) : next; }]; }
        };
        if (name.endsWith('/useAzureTheme')) return { useAzureTheme: () => ({ preference: 'system', isDark: false, choose() {} }) };
        if (name === 'lucide-react') return new Proxy({}, { get: () => () => null });
        if (name === './AzureFooter') return { AzureFooter: () => null };
        if (name === './AccountMenu') return { AccountMenu: () => null };
        if (name.startsWith('.')) {
          const p = path.resolve(path.dirname(file), name);
          return load(fs.existsSync(p + '.ts') ? p + '.ts' : p + '.tsx');
        }
        return dependencies(name);
      }
    });
    return exports;
  }
  const Page = load(pageFile).default;
  function render() { cursor = 0; refCursor = 0; effects = []; return Page(); }
  return { state, requests, timers, render, effect: (index = 0) => effects[index],
    html: () => renderToStaticMarkup(render()),
    target: () => find(render(), e => e.type === 'p' && e.props.className === 'mt-1 break-all text-sm font-medium')[0]?.props.children,
    edit: value => find(render(), e => e.props?.id === 'scan-url')[0].props.onChange({ target: { value } }),
    submit: () => find(render(), e => e.type === 'form' && e.props.onSubmit)[0].props.onSubmit({ preventDefault() {} }),
    inspect: () => find(render(), e => e.props?.['aria-label'] === 'Inspect scan ' + HISTORY_ID)[0].props.onClick(),
    retry: () => find(render(), e => e.type === 'button' && renderToStaticMarkup(e).includes('Check again'))[0].props.onClick()
  };
}
(async () => {
  const f = fixture(); const submitting = f.submit(); f.edit(B);
  f.requests[0].resolve(response(201, { id: ID, status: 'pending' })); await submitting;
  assert.equal(f.target(), A); assert.equal(f.state.input, B);
  console.log('PASS draft edits while submitting do not relabel the selected investigation');
  f.render(); const stop = f.effect().fn();
  f.requests[1].resolve(response(200, read(ID, 'https://canonical.public.com/a'))); await tick();
  assert.equal(f.target(), 'https://canonical.public.com/a'); stop();
  console.log('PASS validated server URL replaces the captured submission URL');
  f.inspect(); f.edit(B); f.state.history = { scans: [], has_more: false };
  assert.equal(f.target(), A);
  console.log('PASS history selection survives draft edits and refreshed history dropping its row');
  f.edit('http://localhost'); const before = f.requests.length; await f.submit();
  assert.equal(f.requests.length, before); assert.equal(f.target(), A);
  console.log('PASS invalid submission preserves the selected investigation');
  const retained = fixture({ scanId: ID, investigationTarget: { id: ID, rawInput: A }, scan: read() });
  retained.render(); const stopOld = retained.effect().fn();
  retained.requests[0].resolve(response(500)); await tick();
  assert.match(retained.html(), /Last retrieved result/); assert.match(retained.html(), /Retained evidence/);
  retained.retry(); assert.match(retained.html(), /may be out of date/);
  retained.render(); assert.equal(retained.effect().deps[1], 1); stopOld();
  const stopNew = retained.effect().fn(); retained.requests[1].resolve(response(200, read())); await tick();
  assert.doesNotMatch(retained.html(), /Last retrieved result/); stopNew();
  console.log('PASS retry preserves stale-result disclosure until a successful parsed response');
  for (const status of [401, 403]) {
    const denied = fixture({ scanId: ID, investigationTarget: { id: ID, rawInput: A }, scan: read() });
    denied.render(); const cleanup = denied.effect().fn(); denied.requests[0].resolve(response(status)); await tick();
    const html = denied.html(); assert.doesNotMatch(html, /Retained evidence|Last retrieved result/);
    if (status === 401) {
      assert.equal(denied.state.investigationTarget, null); assert.equal(denied.state.history, null);
      assert.equal(denied.state.sessionEnded, true);
      assert.match(html, /Sign in to view your scan/);
    } else assert.match(html, /Current scan status unavailable/);
    assert.equal(denied.state.loginRequired, status === 401); cleanup();
  }
  console.log('PASS denied reads clear retained evidence and never present errors as loading');
  const loading = fixture({ scanId: ID, investigationTarget: { id: ID, rawInput: A } });
  assert.match(loading.html(), /Loading scan status/); assert.doesNotMatch(loading.html(), /Current scan status unavailable/);
  console.log('PASS initial loading remains distinct from an unavailable result');
  const revoked = fixture({ investigationTarget: { id: ID, rawInput: A }, scan: read() });
  revoked.render(); const stopRead = revoked.effect().fn(); const stopSession = revoked.effect(2).fn();
  revoked.requests[1].resolve(response(200, { authenticated: false })); await tick();
  assert.equal(revoked.state.investigationTarget, null); assert.equal(revoked.state.history, null);
  revoked.requests[0].resolve(response(200, read())); await tick();
  assert.equal(revoked.state.scan, null); assert.doesNotMatch(revoked.html(), /Retained evidence/);
  stopRead(); stopSession();
  console.log('PASS session revocation clears private context and a late read cannot restore evidence');
  console.log('Investigation context: 8 handler/render fixture groups passed; no browser/live API calls.');
})().catch(e => { console.error(e); process.exitCode = 1; });

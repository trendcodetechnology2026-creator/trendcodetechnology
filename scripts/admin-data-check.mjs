import assert from "node:assert/strict";
import { createRequire, Module } from "node:module";
import path from "node:path";
import { readFileSync } from "node:fs";
import { transform } from "esbuild";
import React from "react";
import createReconciler from "react-reconciler";

// Exercise the real hook and API with React's installed reconciler. No browser,
// database, credentials, or network access is required.
const api = readFileSync("src/api.js", "utf8")
  .replace(/import \{ apiUrl \} from "\.\/config\/site.js";/, "const apiUrl = path => path;")
  .replace(/^export /gm, "");
const hook = readFileSync("src/hooks/useAdminData.js", "utf8")
  .replace(/import\s*\{[^}]*\}\s*from "\.\.\/api.js";\r?\n/, "");
const compiled = await transform(`${api}\n${hook}`, { format: "cjs", platform: "node" });
const filename = path.resolve("scripts/admin-hook-fixture.cjs");
const fixture = new Module(filename);
fixture.filename = filename;
fixture.paths = createRequire(import.meta.url).resolve.paths("react");
fixture._compile(compiled.code, filename);
const useAdminData = fixture.exports.default;
const noop = () => {};
const renderer = createReconciler({
  isPrimaryRenderer: true, supportsMutation: true,
  getRootHostContext: () => ({}), getChildHostContext: () => ({}),
  getPublicInstance: value => value, prepareForCommit: () => null,
  resetAfterCommit: noop, clearContainer: noop,
  scheduleTimeout: setTimeout, cancelTimeout: clearTimeout, noTimeout: -1,
  getCurrentEventPriority: () => 16,
});
const storage = new Map();
globalThis.localStorage = globalThis.sessionStorage = {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: key => storage.delete(key),
};
const calls = [];
globalThis.fetch = (url, options) => new Promise((resolve, reject) => {
  const call = { url, options, reject, resolveResponse: resolve, resolve: (body, status = 200) => resolve({
    status, ok: status >= 200 && status < 300, json: async () => body,
  }) };
  options.signal.addEventListener("abort", () => {
    if (!call.ignoreAbort) reject(new DOMException("Request cancelled", "AbortError"));
  }, { once: true });
  calls.push(call);
});
const flush = async () => {
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
    renderer.flushPassiveEffects();
    renderer.flushSync(noop);
  }
};
const page = (id, extra = {}) => ({ items: [{ id }], total: 120, hasMore: true, nextCursor: "page-2", ...extra });
async function mount(tab = "applications", enabled = true, blocked = false) {
  let current;
  let props = { tab, enabled, blocked };
  let unauthorized = 0;
  const root = renderer.createContainer({}, 0, null, false, null, "", error => { throw error; }, null);
  function Probe(properties) {
    current = useAdminData(properties.tab, properties.enabled, () => unauthorized++, properties.blocked);
    return null;
  }
  const render = async changes => {
    props = { ...props, ...changes };
    renderer.flushSync(() => renderer.updateContainer(React.createElement(Probe, props), root, null, noop));
    await flush();
  };
  await render({});
  return {
    get data() { return current; }, get unauthorized() { return unauthorized; }, render,
    act: async action => { renderer.flushSync(() => action(current)); await flush(); },
    dispose: async () => { renderer.flushSync(() => renderer.updateContainer(null, root, null, noop)); await flush(); },
  };
}
let failures = 0;
async function check(name, run) {
  calls.length = 0;
  try { await run(); console.log(`PASS ${name}`); }
  catch (error) { failures++; console.error(`FAIL ${name}: ${error.message}`); }
}

await check("only active tab fetches; switching aborts; late result ignored; cache reused", async () => {
  const probe = await mount();
  try {
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /applications\?limit=50/);
    const initial = calls[0];
    initial.ignoreAbort = true;
    await probe.render({ tab: "leads" });
    assert.equal(initial.options.signal.aborted, true);
    assert.equal(calls.length, 2);
    calls[1].resolve(page("lead"));
    initial.resolve(page("stale-application"));
    await flush();
    assert.deepEqual(probe.data.entry.data, [{ id: "lead" }]);
    assert.equal(probe.data.entries.applications?.data, undefined);
    await probe.render({ tab: "tours" });
    const count = calls.length;
    await probe.render({ tab: "leads" });
    assert.equal(calls.length, count);
    assert.equal(probe.data.busy, false);
    assert.deepEqual(probe.data.entry.data, [{ id: "lead" }]);
  } finally { await probe.dispose(); }
});

await check("pagination cursor, debounced search, filter and refresh reset", async () => {
  const probe = await mount();
  try {
    calls[0].resolve(page("first")); await flush();
    await probe.act(data => data.next());
    assert.equal(probe.data.query.page, 1);
    assert.match(calls.at(-1).url, /cursor=page-2/);
    calls.at(-1).resolve(page("second")); await flush();
    const count = calls.length;
    await probe.act(data => { data.setSearch("Alice"); data.setSearch("Alice Smith"); });
    assert.equal(calls.length, count);
    await new Promise(resolve => setTimeout(resolve, 330)); await flush();
    assert.equal(calls.length, count + 1);
    assert.equal(probe.data.query.page, 0);
    assert.match(calls.at(-1).url, /q=Alice\+Smith/);
    assert.doesNotMatch(calls.at(-1).url, /cursor=/);
    calls.at(-1).resolve(page("search")); await flush();
    await probe.act(data => data.setFilter("type", "work"));
    assert.equal(probe.data.query.page, 0);
    assert.match(calls.at(-1).url, /type=work/);
    calls.at(-1).resolve(page("filtered")); await flush();
    await probe.act(data => data.next());
    const pending = calls.at(-1);
    await probe.act(data => data.reload("applications", true));
    assert.equal(pending.options.signal.aborted, true);
    assert.equal(probe.data.query.page, 0);
    assert.doesNotMatch(calls.at(-1).url, /cursor=/);
  } finally { await probe.dispose(); }
});

await check("initial error is retryable; unauthorized response invokes guard", async () => {
  const probe = await mount();
  try {
    calls[0].resolve({ error: "Temporary outage" }, 503); await flush();
    assert.equal(probe.data.busy, false);
    assert.equal(probe.data.entry.error, "Temporary outage");
    await probe.act(data => data.reload());
    assert.equal(calls.length, 2);
    calls[1].resolve(page("recovered")); await flush();
    assert.equal(probe.data.entry.error, "");
    assert.equal(probe.data.entry.data[0].id, "recovered");
    await probe.act(data => data.reload());
    calls[2].resolve({ error: "Expired" }, 401); await flush();
    assert.equal(probe.unauthorized, 1);
  } finally { await probe.dispose(); }
});

await check("clearing a pending search back to a cached query stops loading", async () => {
  const probe = await mount();
  try {
    calls[0].resolve(page("original")); await flush();
    await probe.act(data => data.setSearch("Alice"));
    await new Promise(resolve => setTimeout(resolve, 330)); await flush();
    const pending = calls.at(-1);
    assert.equal(probe.data.busy, true);
    await probe.act(data => data.setSearch(""));
    await new Promise(resolve => setTimeout(resolve, 330)); await flush();
    assert.equal(pending.options.signal.aborted, true);
    assert.equal(probe.data.query.q, "");
    assert.equal(probe.data.entry.data[0].id, "original");
    assert.equal(probe.data.busy, false);
  } finally { await probe.dispose(); }
});

await check("disabled access makes no requests and clears cached data", async () => {
  const probe = await mount("applications", false);
  try {
    assert.equal(calls.length, 0);
    await probe.render({ enabled: true });
    calls[0].resolve(page("private")); await flush();
    await probe.act(data => data.reload());
    const pending = calls.at(-1);
    await probe.render({ enabled: false });
    assert.deepEqual(probe.data.entries, {});
    assert.equal(pending.options.signal.aborted, true);
  } finally { await probe.dispose(); }
});

await check("failed search hides old rows/cursor and returning to cache clears the error", async () => {
  const probe = await mount();
  try {
    calls[0].resolve(page("original")); await flush();
    await probe.act(data => data.setSearch("Alice"));
    await new Promise(resolve => setTimeout(resolve, 330)); await flush();
    calls.at(-1).resolve({ error: "Search unavailable" }, 503); await flush();
    assert.equal(probe.data.entry.data, undefined);
    assert.equal(probe.data.entry.hasMore, false);
    const count = calls.length;
    await probe.act(data => data.next());
    assert.equal(calls.length, count);
    await probe.act(data => data.setSearch(""));
    await new Promise(resolve => setTimeout(resolve, 330)); await flush();
    assert.equal(calls.length, count);
    assert.equal(probe.data.entry.error, "");
    assert.equal(probe.data.entry.data[0].id, "original");
    assert.equal(probe.data.busy, false);
  } finally { await probe.dispose(); }
});

await check("locked finance does not fetch and locking clears only finance data", async () => {
  const probe = await mount("finance", true, true);
  try {
    assert.equal(calls.length, 0);
    assert.equal(probe.data.busy, false);
    await probe.render({ blocked: false });
    assert.match(calls[0].url, /expenses$/);
    calls[0].resolve([{ id: "expense" }]); await flush();
    await probe.render({ tab: "applications" });
    calls[1].resolve(page("application")); await flush();
    await probe.render({ tab: "finance", blocked: true });
    assert.equal(calls.length, 2);
    assert.equal(probe.data.entries.finance, undefined);
    assert.equal(probe.data.entries.applications.data[0].id, "application");
    await probe.render({ blocked: false });
    assert.equal(calls.length, 3);
  } finally { await probe.dispose(); }
});

await check("mutating during refresh aborts stale data and revalidates", async () => {
  const probe = await mount("ads");
  try {
    calls[0].resolve([{ id: "original" }]); await flush();
    await probe.act(data => data.reload());
    const pending = calls.at(-1);
    pending.ignoreAbort = true;
    await probe.act(data => data.updateData("ads", [{ id: "saved" }]));
    assert.equal(pending.options.signal.aborted, true);
    assert.equal(calls.length, 3);
    pending.resolve([{ id: "stale" }]); await flush();
    assert.equal(probe.data.entry.data[0].id, "saved");
    calls.at(-1).resolve([{ id: "server-saved" }]); await flush();
    assert.equal(probe.data.entry.data[0].id, "server-saved");
    const count = calls.length;
    await probe.act(data => data.updateData("ads", [{ id: "new-save" }]));
    assert.equal(calls.length, count);
  } finally { await probe.dispose(); }
});

await check("request timeout covers a stalled response body", async () => {
  const originalSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (callback, delay, ...args) => originalSetTimeout(callback, delay === 15000 ? 25 : delay, ...args);
  const probe = await mount();
  try {
    const call = calls[0];
    call.resolveResponse({ status: 200, ok: true, json: () => new Promise((_resolve, reject) => {
      call.options.signal.addEventListener("abort", () => reject(new DOMException("Timed out", "AbortError")), { once: true });
    }) });
    await flush();
    await new Promise(resolve => originalSetTimeout(resolve, 60)); await flush();
    assert.equal(probe.data.busy, false);
    assert.match(probe.data.entry.error, /took too long/);
  } finally {
    globalThis.setTimeout = originalSetTimeout;
    await probe.dispose();
  }
});

process.exitCode = failures ? 1 : 0;

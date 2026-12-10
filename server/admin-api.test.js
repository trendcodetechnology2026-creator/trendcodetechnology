import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import bcrypt from "bcryptjs";

let server;
let base;
let directory;
const token = "test-session-only";
const headers = { Authorization: `Bearer ${token}` };
const rows = Array.from({ length: 125 }, (_, index) => ({
  id: String(index), name: `Candidate ${index}`, email: `person${index}@example.test`,
  createdAt: new Date(1700000000000 + index).toISOString(),
  resumeFile: `${index}.pdf`, resumeData: "c2VjcmV0",
}));

before(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), "tct-admin-api-test-"));
  // No production database, files, mail or external service calls are used.
  process.env.TCT_DATA_DIR = directory;
  process.env.USE_MONGODB = "0";
  process.env.MONGODB_URI = "";
  process.env.VERCEL = "";
  process.env.SMTP_PASS = "";
  process.env.ADMIN_USER = "test-admin@example.test";
  process.env.ADMIN_PASS_HASH = await bcrypt.hash("test-only-password", 4);
  await Promise.all([
    writeFile(path.join(directory, "sessions.json"), JSON.stringify([{
      token, createdAt: new Date().toISOString(), lastSeenAt: new Date().toISOString(), ip: "127.0.0.1",
    }])),
    ...["applications", "internships", "leads", "tour-enquiries", "authlog", "offers"].map((key) =>
      writeFile(path.join(directory, `${key}.json`), JSON.stringify(rows))
    ),
  ]);
  const { default: app } = await import("./index.js");
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  if (directory) {
    assert.ok(path.resolve(directory).startsWith(path.resolve(os.tmpdir()) + path.sep + "tct-admin-api-test-"));
    await rm(directory, { recursive: true, force: true });
  }
});

test("all growing admin lists enforce authentication and return bounded pages", async () => {
  for (const resource of ["applications", "internships", "leads", "tour-enquiries", "authlog", "offers", "gallery"]) {
    const url = `${base}/api/admin/${resource}?limit=25`;
    assert.equal((await fetch(url)).status, 401);
    const response = await fetch(url, { headers });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control"), /no-store/);
    const result = await response.json();
    assert.ok(result.items.length <= 25);
    assert.equal(typeof result.total, "number");
    if (resource !== "gallery") assert.equal(result.total, rows.length);
  }
});

test("HTTP pages expose every row, strip resumes, and search beyond the first page", async () => {
  const first = await (await fetch(`${base}/api/admin/applications?limit=100`, { headers })).json();
  assert.equal(first.items.length, 100);
  assert.equal(first.items[0].id, "124");
  assert.equal(first.hasMore, true);
  assert.ok(first.items.every((row) => !Object.hasOwn(row, "resumeData")));
  const second = await (await fetch(`${base}/api/admin/applications?limit=100&cursor=${first.nextCursor}`, { headers })).json();
  assert.equal(second.items.length, 25);
  assert.equal(second.hasMore, false);
  assert.equal(new Set([...first.items, ...second.items].map((row) => row.id)).size, 125);
  const search = await (await fetch(`${base}/api/admin/applications?limit=50&q=person0%40`, { headers })).json();
  assert.equal(search.total, 1);
  assert.equal(search.items[0].id, "0");
  assert.equal((await fetch(`${base}/api/admin/applications?cursor=garbage`, { headers })).status, 400);
});

test("unpaged callers retain array responses and deletes invalidate page snapshots", async () => {
  const legacy = await (await fetch(`${base}/api/admin/leads`, { headers })).json();
  assert.equal(Array.isArray(legacy), true);
  assert.equal(legacy.length, 125);
  const deletion = await fetch(`${base}/api/admin/tour-enquiries`, {
    method: "DELETE", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ id: "124" }),
  });
  assert.equal(deletion.status, 200);
  const page = await (await fetch(`${base}/api/admin/tour-enquiries?limit=25`, { headers })).json();
  assert.equal(page.total, 124);
  assert.equal(page.items[0].id, "123");
});

test("login still authenticates and immediately grants admin access", async () => {
  const response = await fetch(`${base}/api/login`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "test-admin@example.test", password: "test-only-password" }),
  });
  assert.equal(response.status, 200);
  const login = await response.json();
  assert.ok(login.token);
  const check = await fetch(`${base}/api/admin/leads?limit=10`, { headers: { Authorization: `Bearer ${login.token}` } });
  assert.equal(check.status, 200);
});

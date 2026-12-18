import test from "node:test";
import assert from "node:assert/strict";
import {build} from "esbuild";
import {mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {DatabaseSync} from "node:sqlite";
import {signSession} from "../hosting/auth.mjs";

const ORIGIN = "https://fraudscape.example";

function fakeD1() {
  const db = new DatabaseSync(":memory:");
  const statement = (sql, args) => ({
    async first() {
      return db.prepare(sql).get(...args) ?? null;
    },
    async all() {
      return {results: db.prepare(sql).all(...args)};
    },
    async run() {
      const info = db.prepare(sql).run(...args);
      return {success: true, meta: {changes: Number(info.changes)}};
    }
  });
  return {
    prepare(sql) {
      return {...statement(sql, []), bind: (...args) => statement(sql, args)};
    },
    async batch(statements) {
      for (const item of statements) await item.run();
      return [];
    }
  };
}

async function loadWorker() {
  const dir = mkdtempSync(join(tmpdir(), "fraudscape-"));
  const outfile = join(dir, "worker.mjs");
  await build({
    entryPoints: ["hosting/worker.mjs"],
    bundle: true,
    format: "esm",
    platform: "browser",
    outfile,
    loader: {".html": "text", ".css": "text", ".client": "text"}
  });
  const module = await import(new URL(`file://${outfile}`).href + `?t=${Date.now()}`);
  return {worker: module.default, cleanup: () => rmSync(dir, {recursive: true, force: true})};
}

const ROWS = [
  {account: "demo-1", time: 1000, cents: 2000},
  {account: "demo-1", time: 1010, cents: 3000},
  {account: "demo-1", time: 1020, cents: 60000},
  {account: "demo-1", time: 1030, cents: 50000},
  {account: "demo-2", time: 1040, cents: 1500}
];
const TEST_SECRET = "local-test-secret";
const emailFor = owner => `${owner}@example.test`;
const envFor = (env, owner) => ({...env, SESSION_SECRET: TEST_SECRET, ALLOWED_EMAIL: emailFor(owner)});

async function as(owner, contentType = "application/json") {
  const token = await signSession(TEST_SECRET, {email: emailFor(owner), exp: 4102444800});
  return {Cookie: `app_session=${token}`, "Content-Type": contentType};
}

async function post(worker, env, owner, body) {
  return worker.fetch(new Request(`${ORIGIN}/api/batches`, {
    method: "POST", headers: await as(owner), body: JSON.stringify(body)
  }), envFor(env, owner));
}

test("session, health, static assets and metrics", async () => {
  const {worker, cleanup} = await loadWorker();
  const env = {DB: fakeD1()};
  try {
    const links = {loginUrl: "/auth/login", logoutUrl: "/auth/logout"};
    assert.deepEqual(await (await worker.fetch(new Request(`${ORIGIN}/api/session`), env)).json(), {signedIn: false, authMode: "none", email: null, ...links});
    assert.deepEqual(await (await worker.fetch(new Request(`${ORIGIN}/api/session`, {headers: await as("u")}), envFor(env, "u"))).json(), {signedIn: true, authMode: "google", email: emailFor("u"), ...links});
    const health = await worker.fetch(new Request(`${ORIGIN}/health`), env);
    assert.equal(health.status, 200);
    const body = await health.json();
    assert.equal(body.db, true);
    assert.deepEqual(body.rules, ["large_payment", "payment_burst", "high_window_spend"]);
    assert.equal((await worker.fetch(new Request(`${ORIGIN}/`), env)).status, 200);
    assert.equal((await worker.fetch(new Request(`${ORIGIN}/app.js`), env)).status, 200);
    assert.match(await (await worker.fetch(new Request(`${ORIGIN}/metrics`), env)).text(), /fraudscape_requests_total/);
  } finally {
    cleanup();
  }
});

test("the API is closed without an identity", async () => {
  const {worker, cleanup} = await loadWorker();
  const env = {DB: fakeD1()};
  try {
    for (const path of ["/api/batches", "/api/cases", "/api/stats", "/api/export.csv"]) {
      const response = await worker.fetch(new Request(ORIGIN + path), env);
      assert.equal(response.status, 401, path);
      assert.match((await response.json()).error, /Sign in/);
    }
  } finally {
    cleanup();
  }
});

test("the fixed Worker ignores forwarded identity metadata and preserves Google sessions", async () => {
  const {worker, cleanup} = await loadWorker();
  const env = envFor({DB: fakeD1()}, "fixture");
  try {
    // Run in process with synthetic data only.
    for (const name of ["oai-authenticated-user-id", "cf-access-authenticated-user-email"]) {
      const headers = {[name]: "untrusted@example.test"};
      assert.equal((await worker.fetch(new Request(`${ORIGIN}/api/cases`, {headers}), env)).status, 401);
      const session = await worker.fetch(new Request(`${ORIGIN}/api/session`, {headers}), env);
      assert.equal((await session.json()).signedIn, false);
      const signed = await worker.fetch(new Request(`${ORIGIN}/api/session`, {
        headers: {...headers, ...await as("fixture")}
      }), env);
      const body = await signed.json();
      assert.equal(body.authMode, "google");
      assert.equal(body.email, emailFor("fixture"));
    }
  } finally {
    cleanup();
  }
});

test("scoring a batch stores it, groups cases and lists them", async () => {
  const {worker, cleanup} = await loadWorker();
  const env = {DB: fakeD1()};
  try {
    const created = await post(worker, env, "owner-a", {transactions: ROWS});
    assert.equal(created.status, 201);
    const body = await created.json();
    assert.equal(body.batch.flagged, 1);
    assert.equal(body.cases[0].account, "demo-1");
    assert.equal(body.cases[0].score, 90);

    const cases = await (await worker.fetch(new Request(`${ORIGIN}/api/cases`, {headers: await as("owner-a")}), envFor(env, "owner-a"))).json();
    assert.equal(cases.cases.length, 1);
    assert.equal(cases.cases[0].decision, "open");

    const stats = await (await worker.fetch(new Request(`${ORIGIN}/api/stats`, {headers: await as("owner-a")}), envFor(env, "owner-a"))).json();
    assert.equal(stats.batches, 1);
    assert.equal(stats.transactions, 5);
    assert.equal(stats.flagged_accounts, 1);
    assert.deepEqual(stats.decisions, {open: 1});
  } finally {
    cleanup();
  }
});

test("one account cannot see, review or delete another account's batch", async () => {
  const {worker, cleanup} = await loadWorker();
  const env = {DB: fakeD1()};
  try {
    const created = await (await post(worker, env, "owner-a", {transactions: ROWS})).json();
    const id = created.batch.id;

    assert.equal((await worker.fetch(new Request(`${ORIGIN}/api/batches/${id}`, {headers: await as("owner-b")}), envFor(env, "owner-b"))).status, 404);
    assert.equal((await worker.fetch(new Request(`${ORIGIN}/api/batches/${id}`, {method: "DELETE", headers: await as("owner-b")}), envFor(env, "owner-b"))).status, 404);
    const review = await worker.fetch(new Request(`${ORIGIN}/api/batches/${id}/cases/demo-1/review`, {
      method: "POST", headers: await as("owner-b"), body: JSON.stringify({decision: "confirmed"})
    }), envFor(env, "owner-b"));
    assert.equal(review.status, 404);
    const otherCases = await (await worker.fetch(new Request(`${ORIGIN}/api/cases`, {headers: await as("owner-b")}), envFor(env, "owner-b"))).json();
    assert.equal(otherCases.cases.length, 0);
    assert.equal((await worker.fetch(new Request(`${ORIGIN}/api/batches/${id}`, {headers: await as("owner-a")}), envFor(env, "owner-a"))).status, 200);
  } finally {
    cleanup();
  }
});

test("review decisions stick, filter, and show up in the stats and CSV", async () => {
  const {worker, cleanup} = await loadWorker();
  const env = {DB: fakeD1()};
  try {
    const created = await (await post(worker, env, "owner-a", {transactions: ROWS})).json();
    const id = created.batch.id;
    const reviewed = await worker.fetch(new Request(`${ORIGIN}/api/batches/${id}/cases/demo-1/review`, {
      method: "POST", headers: await as("owner-a"), body: JSON.stringify({decision: "confirmed", note: "called the customer"})
    }), envFor(env, "owner-a"));
    assert.equal(reviewed.status, 200);
    const updated = await reviewed.json();
    assert.equal(updated.decision, "confirmed");
    assert.equal(updated.note, "called the customer");

    const confirmed = await (await worker.fetch(new Request(`${ORIGIN}/api/cases?decision=confirmed`, {headers: await as("owner-a")}), envFor(env, "owner-a"))).json();
    assert.equal(confirmed.cases.length, 1);
    const open = await (await worker.fetch(new Request(`${ORIGIN}/api/cases?decision=open`, {headers: await as("owner-a")}), envFor(env, "owner-a"))).json();
    assert.equal(open.cases.length, 0);

    const stats = await (await worker.fetch(new Request(`${ORIGIN}/api/stats`, {headers: await as("owner-a")}), envFor(env, "owner-a"))).json();
    assert.deepEqual(stats.decisions, {confirmed: 1});

    const csv = await (await worker.fetch(new Request(`${ORIGIN}/api/export.csv`, {headers: await as("owner-a")}), envFor(env, "owner-a"))).text();
    assert.match(csv, /demo-1,90/);

    const badDecision = await worker.fetch(new Request(`${ORIGIN}/api/batches/${id}/cases/demo-1/review`, {
      method: "POST", headers: await as("owner-a"), body: JSON.stringify({decision: "maybe"})
    }), envFor(env, "owner-a"));
    assert.equal(badDecision.status, 400);
  } finally {
    cleanup();
  }
});

test("invalid batches and oversized bodies are refused with clear statuses", async () => {
  const {worker, cleanup} = await loadWorker();
  const env = {DB: fakeD1()};
  try {
    const bad = await post(worker, env, "owner-a", {transactions: [{account: "a", time: 5, cents: 100}, {account: "a", time: 4, cents: 100}]});
    assert.equal(bad.status, 400);
    assert.match((await bad.json()).error, /never go backwards/);

    const wrongType = await worker.fetch(new Request(`${ORIGIN}/api/batches`, {
      method: "POST", headers: await as("owner-a", "text/plain"), body: "x"
    }), envFor(env, "owner-a"));
    assert.equal(wrongType.status, 415);

    const tooBig = await worker.fetch(new Request(`${ORIGIN}/api/batches`, {
      method: "POST", headers: await as("owner-a"), body: JSON.stringify({text: "a,1,1\n".repeat(12000)})
    }), envFor(env, "owner-a"));
    assert.equal(tooBig.status, 413);
  } finally {
    cleanup();
  }
});

test("rate limits one account without touching another", async () => {
  const {worker, cleanup} = await loadWorker();
  const env = {DB: fakeD1()};
  try {
    let last = 0;
    for (let i = 0; i < 125; i += 1) {
      last = (await worker.fetch(new Request(`${ORIGIN}/api/cases`, {headers: await as("noisy")}), envFor(env, "noisy"))).status;
    }
    assert.equal(last, 429);
    assert.equal((await worker.fetch(new Request(`${ORIGIN}/api/cases`, {headers: await as("quiet")}), envFor(env, "quiet"))).status, 200);
  } finally {
    cleanup();
  }
});

test("a signed Google session cookie is the owner, and only for the owner address", async () => {
  const {worker, cleanup} = await loadWorker();
  const env = {DB: fakeD1(), SESSION_SECRET: "test-secret"};
  const future = Math.floor(Date.now() / 1000) + 3600;
  try {
    const mine = await signSession("test-secret", {email: "pbalachandra002@gmail.com", exp: future});
    const session = await worker.fetch(new Request(`${ORIGIN}/api/session`, {headers: {cookie: `app_session=${mine}`}}), env);
    assert.deepEqual(await session.json(), {signedIn: true, authMode: "google", email: "pbalachandra002@gmail.com", loginUrl: "/auth/login", logoutUrl: "/auth/logout"});
    const other = await signSession("test-secret", {email: "someone@example.com", exp: future});
    assert.equal((await worker.fetch(new Request(`${ORIGIN}/api/cases`, {headers: {cookie: `app_session=${other}`}}), env)).status, 401);
    const tampered = mine.slice(0, -3) + "abc";
    assert.equal((await (await worker.fetch(new Request(`${ORIGIN}/api/session`, {headers: {cookie: `app_session=${tampered}`}}), env)).json()).signedIn, false);
  } finally {
    cleanup();
  }
});

test("the sign-in routes exist and refuse a callback without a matching state", async () => {
  const {worker, cleanup} = await loadWorker();
  const env = {DB: fakeD1(), SESSION_SECRET: "s", GOOGLE_CLIENT_ID: "client-1", GOOGLE_CLIENT_SECRET: "shh"};
  try {
    const login = await worker.fetch(new Request(`${ORIGIN}/auth/login`), env);
    assert.equal(login.status, 302);
    assert.equal(new URL(login.headers.get("location")).hostname, "accounts.google.com");
    assert.equal((await worker.fetch(new Request(`${ORIGIN}/auth/callback?code=x&state=y`), env)).status, 400);
    assert.equal((await worker.fetch(new Request(`${ORIGIN}/auth/logout`), env)).status, 302);
  } finally {
    cleanup();
  }
});

test("D1 failure returns correlated 503, logs safely and appears in metrics", async () => {
  const {worker, cleanup} = await loadWorker();
  const lines = [];
  const saved = console.error;
  const requestId = "local-health-check";
  console.error = line => lines.push(JSON.parse(line));
  try {
    const DB = {prepare: () => { throw new Error("private connection detail"); }};
    const response = await worker.fetch(new Request(`${ORIGIN}/health`, {headers: {"X-Request-Id": requestId}}), {DB});
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("X-Request-Id"), requestId);
    assert.equal((await response.json()).db, false);
    assert.equal(lines.some(line => line.requestId === requestId && line.status === 503 && line.event === "request"), true);
    assert.doesNotMatch(JSON.stringify(lines), /private connection detail/);
    const metrics = await worker.fetch(new Request(`${ORIGIN}/metrics`), {DB});
    const body = await metrics.text();
    assert.match(body, /fraudscape_requests_total\{route="route:GET \/health:503"\} 1/);
    assert.match(body, /fraudscape_request_duration_milliseconds_count\{route="GET \/health"\} 1/);
  } finally {
    console.error = saved;
    cleanup();
  }
});

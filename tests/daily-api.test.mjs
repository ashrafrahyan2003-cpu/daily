// Run with: node --test tests/daily-api.test.mjs
// Exercises the Edge Function handler against an in-memory docs table.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createHandler, ApiError } from "../supabase/functions/daily-api/index.ts";

const TOKEN = "test-token-not-a-real-secret";
const hash = createHash("sha256").update(TOKEN).digest("hex");

function makeDb(seed = {}) {
  const rows = new Map();
  let tick = 0;
  for (const [id, data] of Object.entries(seed)) {
    rows.set(id, { id, data: structuredClone(data), updated_at: "t" + ++tick });
  }
  return {
    rows,
    async get(id) {
      const row = rows.get(id);
      return row ? structuredClone(row) : null;
    },
    async listByPrefix(prefix) {
      return [...rows.values()].filter((r) => r.id.startsWith(prefix)).map((r) => structuredClone(r));
    },
    async insert(id, data) {
      if (rows.has(id)) return false;
      rows.set(id, { id, data: structuredClone(data), updated_at: "t" + ++tick });
      return true;
    },
    async updateIfUnchanged(id, data, expected) {
      const row = rows.get(id);
      if (!row || row.updated_at !== expected) return false;
      rows.set(id, { id, data: structuredClone(data), updated_at: "t" + ++tick });
      return true;
    },
  };
}

function makeHandler(db, scopes = ["read", "write"]) {
  let n = 0;
  return createHandler({
    // Mirrors the real resolveAuth: personal token by hash, or an OAuth
    // Bearer token (the test double accepts one known value).
    async resolveAuth(req) {
      const token = req.headers.get("x-daily-token") || "";
      if (token) {
        if (createHash("sha256").update(token).digest("hex") !== hash) {
          throw new ApiError(401, "unauthorized", "invalid X-Daily-Token");
        }
        return { db, scopes: new Set(scopes) };
      }
      if (req.headers.get("authorization") === "Bearer oauth-test-token") {
        return { db, scopes: new Set(scopes) };
      }
      throw new ApiError(401, "unauthorized", "unauthorized");
    },
    now: () => Date.parse("2027-01-02T12:00:00Z"),
    uuid: () => "task-" + ++n,
  });
}

const call = (handler, method, path, body, token = TOKEN) =>
  handler(new Request("https://example.supabase.co/functions/v1/daily-api" + path, {
    method,
    headers: { "x-daily-token": token, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }));

test("health is public, everything else needs the token", async () => {
  const handler = makeHandler(makeDb());
  assert.equal((await call(handler, "GET", "/health", undefined, "")).status, 200);
  assert.equal((await call(handler, "GET", "/status", undefined, "wrong")).status, 401);
  const ok = await (await call(handler, "GET", "/status")).json();
  assert.deepEqual(ok.scopes, ["read", "write"]);
});

test("read-only token cannot write", async () => {
  const handler = makeHandler(makeDb(), ["read"]);
  const res = await call(handler, "POST", "/tasks", { date: "2027-01-03", title: "X" });
  assert.equal(res.status, 403);
});

test("legacy timetable day reads as items and survives adding a task", async () => {
  const db = makeDb({
    cfg: { tt: "09:00 Lecture @study\n10:00 Gym @health ~" },
    "d-2027-01-03": { date: "2027-01-03", w: 70.5, ticks: ["lecture"], food: [], log: "" },
  });
  const handler = makeHandler(db);

  const day = await (await call(handler, "GET", "/day?date=2027-01-03")).json();
  assert.equal(day.items.length, 2);
  assert.equal(day.items[0].title, "Lecture");
  assert.ok(day.items[0].done, "ticked legacy block reads as done");
  assert.equal(day.items[1].fixed, true);
  assert.equal(day.weightKg, 70.5);

  const created = await (await call(handler, "POST", "/tasks", {
    date: "2027-01-03", title: "Call bank", atMinutes: 840, lenMinutes: 15, cat: "Personal",
    clientRequestId: "req-1",
  })).json();
  assert.equal(created.item.time, "14:00");

  // Idempotent retry returns the same task, no duplicate.
  const retry = await (await call(handler, "POST", "/tasks", {
    date: "2027-01-03", title: "Call bank", atMinutes: 840, clientRequestId: "req-1",
  })).json();
  assert.equal(retry.item.id, created.item.id);

  const after = await (await call(handler, "GET", "/day?date=2027-01-03")).json();
  assert.deepEqual(after.items.map((i) => i.title), ["Lecture", "Gym", "Call bank"]);
  const stored = db.rows.get("d-2027-01-03").data;
  assert.ok(Array.isArray(stored.plan), "timetable materialised into plan");
  assert.ok(stored.ticks.includes(after.items[0].id), "legacy done state kept in ticks");
});

test("complete, move across days, and validation", async () => {
  const db = makeDb();
  const handler = makeHandler(db);
  const created = await (await call(handler, "POST", "/tasks", {
    date: "2027-01-03", title: "Revise", atMinutes: 600,
  })).json();

  const done = await (await call(handler, "POST", "/tasks/complete", {
    date: "2027-01-03", id: created.item.id, done: true,
  })).json();
  assert.ok(done.item.done);

  const moved = await (await call(handler, "POST", "/tasks/move", {
    id: created.item.id, fromDate: "2027-01-03", toDate: "2027-01-04", atMinutes: 660,
  })).json();
  assert.equal(moved.item.date, "2027-01-04");
  assert.equal(moved.item.time, "11:00");
  const from = await (await call(handler, "GET", "/day?date=2027-01-03")).json();
  assert.equal(from.items.length, 0);

  assert.equal((await call(handler, "POST", "/tasks", { date: "2027-02-30", title: "X" })).status, 400);
  assert.equal((await call(handler, "POST", "/tasks", { date: "2027-01-03", title: "" })).status, 400);
  assert.equal((await call(handler, "GET", "/range?from=2027-01-01&to=2027-03-01")).status, 400);
  assert.equal((await call(handler, "GET", "/nope")).status, 404);
});

test("later add/list/complete and timer/sessions reads", async () => {
  const db = makeDb({
    timer: { cat: "study", title: "Study", task: null, first: 1, at: 2, acc: 0, paused: false, tgt: 25, segments: [[1, null]] },
    "s-1": { cat: "study", title: "Study", date: "2027-01-02", start: 1000, end: 2000, activeMs: 900, mins: 1 },
    "m-1": { date: "2027-01-02", caption: "private memory must not leak" },
  });
  const handler = makeHandler(db);

  const added = await (await call(handler, "POST", "/later", { title: "Renew passport", desc: "Photo first" })).json();
  assert.ok(added.item.id.startsWith("l-"));
  let later = await (await call(handler, "GET", "/later")).json();
  assert.deepEqual(later.items.map((i) => i.title), ["Renew passport"]);

  await call(handler, "POST", "/later/complete", { id: added.item.id, done: true });
  later = await (await call(handler, "GET", "/later")).json();
  assert.equal(later.items.length, 0);
  later = await (await call(handler, "GET", "/later?include_done=true")).json();
  assert.equal(later.items.length, 1);

  const timer = await (await call(handler, "GET", "/timer")).json();
  assert.equal(timer.timer.title, "Study");
  const sessions = await (await call(handler, "GET", "/sessions?from=2027-01-01&to=2027-01-07")).json();
  assert.equal(sessions.sessions.length, 1);
  assert.ok(!JSON.stringify(sessions).includes("private memory"));
});

test("OAuth Bearer token authenticates without the personal token", async () => {
  const handler = makeHandler(makeDb());
  const res = await handler(new Request(
    "https://example.supabase.co/functions/v1/daily-api/status",
    { headers: { authorization: "Bearer oauth-test-token" } },
  ));
  assert.equal(res.status, 200);
  const bad = await handler(new Request(
    "https://example.supabase.co/functions/v1/daily-api/status",
    { headers: { authorization: "Bearer nope" } },
  ));
  assert.equal(bad.status, 401);
});

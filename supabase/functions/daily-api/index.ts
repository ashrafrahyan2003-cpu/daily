// Daily API for the Muse connector.
//
// Security model:
// - Primary auth is OAuth: Muse signs in as the Daily user through Supabase
//   Auth's OAuth 2.1 server (consent page: oauth-consent.html) and sends the
//   user's access token as a Bearer token. The function validates it with
//   auth.getUser() and queries through a publishable-key client carrying
//   that token, so Row Level Security applies exactly as in the app.
// - Optional fallback: a personal token in X-Daily-Token, compared by
//   SHA-256 hash, pinned to DAILY_API_USER_ID via the secret key. Only used
//   when those secrets are configured.
// - Either way only the named actions exist: no raw document access, no
//   delete, and no memories/photos/settings access in v1.
// - Deploy with verify_jwt = false: the auth checks in this file are the auth.

type DocRow = { id: string; data: any; updated_at: string | null };

type Db = {
  get: (id: string) => Promise<DocRow | null>;
  listByPrefix: (prefix: string) => Promise<DocRow[]>;
  insert: (id: string, data: any) => Promise<boolean>;
  updateIfUnchanged: (id: string, data: any, expectedUpdatedAt: string | null) => Promise<boolean>;
};

type Auth = { db: Db; scopes: Set<string> };

type Config = {
  // Resolve the caller to a database handle + scopes, or throw ApiError(401).
  resolveAuth: (req: Request) => Promise<Auth>;
  now?: () => number;
  uuid?: () => string;
};

const VERSION = "1.0.0";
const MAX_BODY_BYTES = 65536;

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const bad = (message: string) => new ApiError(400, "invalid_request", message);
const notFound = (message: string) => new ApiError(404, "not_found", message);

function json(status: number, body: any): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const pad = (n: number) => String(n).padStart(2, "0");
const slug = (n: string) => n.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function validDate(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw bad("date must be YYYY-MM-DD");
  }
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    throw bad("date is not a real calendar date");
  }
  return value;
}

function dateRange(fromRaw: unknown, toRaw: unknown): string[] {
  const from = validDate(fromRaw);
  const to = validDate(toRaw);
  if (from > to) throw bad("from must be on or before to");
  const out: string[] = [];
  const cur = new Date(from + "T00:00:00Z");
  const end = new Date(to + "T00:00:00Z");
  while (cur <= end) {
    out.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
    if (out.length > 31) throw bad("range is limited to 31 days");
  }
  return out;
}

function cleanText(value: unknown, field: string, max: number, required = false): string {
  if (value == null) {
    if (required) throw bad(field + " is required");
    return "";
  }
  if (typeof value !== "string") throw bad(field + " must be a string");
  const text = value.trim();
  if (required && !text) throw bad(field + " is required");
  if (text.length > max) throw bad(field + " is too long (max " + max + " characters)");
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text)) throw bad(field + " contains control characters");
  return text;
}

function cleanInt(value: unknown, field: string, min: number, max: number, fallback: number | null): number | null {
  if (value == null) return fallback;
  if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) {
    throw bad(field + " must be an integer from " + min + " to " + max);
  }
  return value as number;
}

function cleanBool(value: unknown, field: string, fallback = false): boolean {
  if (value == null) return fallback;
  if (typeof value !== "boolean") throw bad(field + " must be true or false");
  return value;
}

// Mirror of index.html parseTT/dayPlan so a legacy timetable day is
// materialised exactly the way the app itself would, instead of vanishing
// the first time the API adds a task to it.
function parseTT(src: unknown): any[] {
  return String(src || "").split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
    const m = l.match(/^(\d{1,2}):(\d{2})\s+(.*)$/);
    if (!m) return null;
    let lab = m[3];
    let cat: string | null = null;
    let free = false;
    const c = lab.match(/@([a-z0-9-]+)/i);
    if (c) {
      cat = c[1].toLowerCase();
      lab = lab.replace(c[0], "").trim();
    }
    if (/~\s*$/.test(lab)) {
      free = true;
      lab = lab.replace(/~\s*$/, "").trim();
    }
    return {
      h: +m[1],
      m: +m[2],
      t: pad(+m[1]) + ":" + m[2],
      lab,
      cat,
      free,
      id: lab.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    };
  }).filter(Boolean);
}

function categoryName(cat: unknown): string {
  const text = cleanText(cat == null ? "" : String(cat), "cat", 60);
  if (!text) return "Personal";
  // Legacy timetable categories arrive as slugs (@study); the app displays
  // them capitalised. A category the caller typed keeps its own casing.
  if (/^[a-z0-9-]+$/.test(text)) {
    return text.split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
  }
  return text;
}

function atTime(date: string, hhmm: string): number {
  return Date.parse(date + "T" + hhmm + ":00Z");
}

function dayPlan(date: string, dayDoc: any, cfgDoc: any): any[] {
  if (Array.isArray(dayDoc?.plan)) return structuredClone(dayDoc.plan);
  const list = parseTT(dayDoc?.tt || cfgDoc?.tt);
  const times = list.map((x) => Math.min(x.h * 60 + x.m, 1439));
  return list.map((x, i) => {
    const at = times[i];
    const len = Math.max(1, Math.min(60, times[i + 1] > at ? times[i + 1] - at : 60, 1440 - at));
    const base = {
      date,
      at,
      len,
      title: x.lab,
      cat: categoryName(x.cat),
      fixed: x.free,
      step: i === 0 ? dayDoc?.start || "" : "",
      flag: false,
    };
    const done = !x.free && Array.isArray(dayDoc?.ticks) && dayDoc.ticks.includes(x.id)
      ? atTime(date, "12:00")
      : null;
    return {
      ...base,
      id: "tt-" + date + "-" + i + "-" + x.id,
      legacy: x.id,
      created: null,
      removed: false,
      done,
      legacyDone: !!done,
      history: [{ ...base, type: "timetable", when: null }],
    };
  });
}

function planDoc(dayDoc: any, date: string, plan: any[], cfgDoc: any): any {
  const base = dayDoc && typeof dayDoc === "object"
    ? structuredClone(dayDoc)
    : { date, w: null, ticks: [], food: [], log: "" };
  const ticks = new Set<string>(Array.isArray(base.ticks) ? base.ticks : []);
  for (const x of dayPlan(date, base, cfgDoc)) ticks.delete(x.id);
  for (const x of plan) if (x.done && !x.removed) ticks.add(x.id);
  return { ...base, date, plan, ticks: [...ticks] };
}

function publicItem(x: any): any {
  return {
    id: x.id,
    date: x.date,
    title: x.title,
    atMinutes: x.at ?? null,
    time: x.allDay ? "All day" : x.at == null ? null : pad(Math.floor(x.at / 60)) + ":" + pad(x.at % 60),
    lenMinutes: x.len ?? null,
    cat: x.cat ?? null,
    fixed: !!x.fixed,
    flag: !!x.flag,
    step: x.step || "",
    done: x.done ?? null,
    allDay: !!x.allDay,
  };
}

export function createHandler(config: Config) {
  const now = config.now || (() => Date.now());
  const uuid = config.uuid || (() => crypto.randomUUID());
  let windowStart = 0;
  let windowCount = 0;

  async function readDay(db: Db, date: string): Promise<{ row: DocRow | null; cfg: any; plan: any[] }> {
    const [row, cfgRow] = await Promise.all([db.get("d-" + date), db.get("cfg")]);
    const cfg = cfgRow?.data || {};
    return { row, cfg, plan: dayPlan(date, row?.data, cfg) };
  }

  // Read-modify-write one day document with optimistic concurrency: if the
  // app (or another API call) wrote in between, re-read and retry instead of
  // clobbering that write.
  async function mutateDay(db: Db, date: string, mutate: (plan: any[], dayDoc: any, cfg: any) => any): Promise<any> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const { row, cfg, plan } = await readDay(db, date);
      const result = mutate(plan, row?.data, cfg);
      const next = planDoc(row?.data, date, plan, cfg);
      const ok = row
        ? await db.updateIfUnchanged("d-" + date, next, row.updated_at)
        : await db.insert("d-" + date, next);
      if (ok) return result;
    }
    throw new ApiError(409, "conflict", "Daily changed while writing; please retry");
  }

  async function getDay(db: Db, date: string): Promise<any> {
    const { row, plan } = await readDay(db, date);
    const d = row?.data || {};
    return {
      date,
      items: plan.filter((x) => !x.removed)
        .sort((a, b) => (a.at ?? 1500) - (b.at ?? 1500))
        .map(publicItem),
      weightKg: typeof d.w === "number" ? d.w : null,
      food: Array.isArray(d.food) ? d.food : [],
    };
  }

  async function route(req: Request, path: string, url: URL, auth: Auth): Promise<Response> {
    const db = auth.db;
    const method = req.method.toUpperCase();
    const read = method === "GET";
    if (!auth.scopes.has(read ? "read" : "write")) {
      throw new ApiError(403, "forbidden", "token does not have the " + (read ? "read" : "write") + " scope");
    }

    let body: any = {};
    if (!read) {
      const text = await req.text();
      if (text.length > MAX_BODY_BYTES) throw new ApiError(413, "too_large", "request body is too large");
      if (text.trim()) {
        try {
          body = JSON.parse(text);
        } catch {
          throw bad("request body must be JSON");
        }
        if (!body || typeof body !== "object" || Array.isArray(body)) throw bad("request body must be a JSON object");
      }
    }

    if (read && path === "/status") {
      return json(200, { ok: true, service: "daily-api", version: VERSION, scopes: [...auth.scopes].sort() });
    }
    if (read && path === "/day") {
      return json(200, await getDay(db, validDate(url.searchParams.get("date"))));
    }
    if (read && path === "/range") {
      const dates = dateRange(url.searchParams.get("from"), url.searchParams.get("to"));
      const days = [];
      for (const date of dates) days.push(await getDay(db, date));
      return json(200, { days });
    }
    if (read && path === "/later") {
      const includeDone = url.searchParams.get("include_done") === "true";
      const rows = await db.listByPrefix("l-");
      const items = rows
        .map((r) => ({ id: r.id, ...(r.data || {}) }))
        .filter((x) => includeDone || (!x.done && !x.scheduled))
        .sort((a, b) => String(b.at || "").localeCompare(String(a.at || "")))
        .map((x) => ({
          id: x.id,
          title: x.t ?? "",
          desc: x.desc || "",
          at: x.at ?? null,
          done: !!x.done,
          scheduled: x.scheduled ?? null,
        }));
      return json(200, { items });
    }
    if (read && path === "/timer") {
      const row = await db.get("timer");
      if (!row?.data) return json(200, { timer: null });
      const t = row.data;
      return json(200, {
        timer: {
          cat: t.cat ?? null,
          title: t.title ?? null,
          task: t.task ?? null,
          first: t.first ?? null,
          at: t.at ?? null,
          accMs: t.acc ?? 0,
          paused: !!t.paused,
          targetMinutes: t.tgt ?? null,
          segments: Array.isArray(t.segments) ? t.segments : [],
        },
      });
    }
    if (read && path === "/sessions") {
      const dates = new Set(dateRange(url.searchParams.get("from"), url.searchParams.get("to")));
      const rows = await db.listByPrefix("s-");
      const sessions = rows.map((r) => {
        const s = r.data || {};
        const start = typeof s.start === "number" ? s.start : Date.parse(s.start);
        const date = typeof s.date === "string" ? s.date : Number.isFinite(start) ? new Date(start).toISOString().slice(0, 10) : null;
        return {
          id: r.id,
          title: s.title ?? null,
          cat: s.cat ?? s.category ?? null,
          date,
          start: Number.isFinite(start) ? start : null,
          end: typeof s.end === "number" ? s.end : null,
          activeMs: typeof s.activeMs === "number" ? s.activeMs : null,
          mins: typeof s.mins === "number" ? s.mins : typeof s.minutes === "number" ? s.minutes : null,
          task: s.task ?? null,
        };
      }).filter((s) => s.date && dates.has(s.date))
        .sort((a, b) => (a.start || 0) - (b.start || 0));
      return json(200, { sessions });
    }

    if (!read && path === "/tasks") {
      const date = validDate(body.date);
      const title = cleanText(body.title, "title", 200, true);
      const allDay = cleanBool(body.allDay, "allDay");
      const at = allDay ? null : cleanInt(body.atMinutes, "atMinutes", 0, 1439, null);
      const len = cleanInt(body.lenMinutes, "lenMinutes", 1, 1440, 30);
      const cat = categoryName(body.cat);
      const step = cleanText(body.step, "step", 2000);
      const fixed = cleanBool(body.fixed, "fixed");
      const requestId = cleanText(body.clientRequestId, "clientRequestId", 128);
      const created = await mutateDay(db, date, (plan) => {
        if (requestId) {
          const existing = plan.find((x) => x.apiRequestId === requestId && !x.removed);
          if (existing) return existing;
        }
        const entry = { date, at, len, title, cat, fixed, step, flag: false, allDay };
        const task = {
          ...entry,
          id: uuid(),
          created: now(),
          done: null,
          removed: false,
          ...(requestId ? { apiRequestId: requestId } : {}),
          history: [{ ...entry, type: "created", when: now(), source: "muse-connector" }],
        };
        plan.push(task);
        return task;
      });
      return json(201, { item: publicItem(created) });
    }

    if (!read && path === "/tasks/complete") {
      const date = validDate(body.date);
      const id = cleanText(body.id, "id", 200, true);
      const done = cleanBool(body.done, "done", true);
      const item = await mutateDay(db, date, (plan) => {
        const x = plan.find((p) => p.id === id && !p.removed);
        if (!x) throw notFound("task not found on " + date);
        if (x.fixed) throw bad("fixed blocks cannot be completed; they are tracked by attendance in Daily");
        const when = done ? now() : null;
        x.done = when;
        x.legacyDone = false;
        const { history, ...details } = x;
        (x.history = Array.isArray(x.history) ? x.history : []).push({
          ...details,
          type: done ? "completed" : "reopened",
          when: now(),
          source: "muse-connector",
        });
        return x;
      });
      return json(200, { item: publicItem(item) });
    }

    if (!read && path === "/tasks/move") {
      const id = cleanText(body.id, "id", 200, true);
      const fromDate = validDate(body.fromDate);
      const toDate = validDate(body.toDate);
      const hasAt = Object.prototype.hasOwnProperty.call(body, "atMinutes");
      const at = hasAt ? cleanInt(body.atMinutes, "atMinutes", 0, 1439, null) : undefined;
      if (fromDate === toDate && !hasAt) throw bad("nothing to move: same date and no new time");

      const source = await readDay(db, fromDate);
      const original = source.plan.find((x) => x.id === id && !x.removed);
      if (!original) throw notFound("task not found on " + fromDate);

      if (fromDate === toDate) {
        const item = await mutateDay(db, fromDate, (plan) => {
          const x = plan.find((p) => p.id === id && !p.removed);
          if (!x) throw notFound("task not found on " + fromDate);
          x.at = at;
          if (at != null) x.allDay = false;
          (x.history = Array.isArray(x.history) ? x.history : []).push({
            date: toDate, at: x.at, len: x.len, title: x.title, cat: x.cat,
            fixed: x.fixed, step: x.step || "", flag: !!x.flag,
            type: "rescheduled", when: now(), source: "muse-connector",
          });
          return x;
        });
        return json(200, { item: publicItem(item) });
      }

      // Add to the target day first, then mark the source removed, so a
      // failure in between duplicates rather than loses the task. Retrying
      // the same move is idempotent: the target copy is recognised by id.
      const moved = await mutateDay(db, toDate, (plan) => {
        const existing = plan.find((x) => x.id === id && !x.removed);
        if (existing) return existing;
        const copy = structuredClone(original);
        copy.date = toDate;
        if (hasAt) {
          copy.at = at;
          if (at != null) copy.allDay = false;
        }
        (copy.history = Array.isArray(copy.history) ? copy.history : []).push({
          date: toDate, at: copy.at, len: copy.len, title: copy.title, cat: copy.cat,
          fixed: copy.fixed, step: copy.step || "", flag: !!copy.flag,
          type: "moved", when: now(), source: "muse-connector",
        });
        plan.push(copy);
        return copy;
      });
      await mutateDay(db, fromDate, (plan) => {
        const x = plan.find((p) => p.id === id && !p.removed);
        if (x) {
          x.removed = true;
          (x.history = Array.isArray(x.history) ? x.history : []).push({
            date: fromDate, at: x.at, len: x.len, title: x.title, cat: x.cat,
            fixed: x.fixed, step: x.step || "", flag: !!x.flag,
            type: "moved", when: now(), source: "muse-connector",
          });
        }
        return null;
      });
      return json(200, { item: publicItem(moved) });
    }

    if (!read && path === "/later") {
      const title = cleanText(body.title, "title", 200, true);
      const desc = cleanText(body.desc, "desc", 5000);
      const requestId = cleanText(body.clientRequestId, "clientRequestId", 128);
      if (requestId) {
        const rows = await db.listByPrefix("l-");
        const existing = rows.find((r) => r.data?.apiRequestId === requestId);
        if (existing) {
          return json(201, {
            item: { id: existing.id, title: existing.data.t, desc: existing.data.desc || "", at: existing.data.at, done: !!existing.data.done },
          });
        }
      }
      const at = new Date(now()).toISOString();
      const data: any = { t: title, at, done: false };
      if (desc) data.desc = desc;
      if (requestId) data.apiRequestId = requestId;
      for (let attempt = 0; attempt < 5; attempt++) {
        const id = "l-" + (now() + attempt);
        if (await db.insert(id, data)) {
          return json(201, { item: { id, title, desc, at, done: false } });
        }
      }
      throw new ApiError(409, "conflict", "could not allocate a Later id; please retry");
    }

    if (!read && path === "/later/complete") {
      const id = cleanText(body.id, "id", 200, true);
      if (!id.startsWith("l-")) throw bad("id must be a Later item id");
      const done = cleanBool(body.done, "done", true);
      for (let attempt = 0; attempt < 3; attempt++) {
        const row = await db.get(id);
        if (!row) throw notFound("Later item not found");
        const next = { ...row.data, done };
        if (done) next.doneAt = new Date(now()).toISOString();
        else delete next.doneAt;
        if (await db.updateIfUnchanged(id, next, row.updated_at)) {
          return json(200, { item: { id, title: next.t ?? "", done } });
        }
      }
      throw new ApiError(409, "conflict", "Daily changed while writing; please retry");
    }

    throw notFound("no such action: " + method + " " + path);
  }

  return async (req: Request): Promise<Response> => {
    try {
      const url = new URL(req.url);
      let path = url.pathname;
      const marker = "/daily-api";
      const at = path.indexOf(marker);
      if (at >= 0) path = path.slice(at + marker.length) || "/";
      if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);

      if (req.method === "GET" && path === "/health") {
        return json(200, { ok: true, service: "daily-api", version: VERSION });
      }

      const minute = Math.floor(now() / 60000);
      if (minute !== windowStart) {
        windowStart = minute;
        windowCount = 0;
      }
      if (++windowCount > 120) {
        return json(429, { error: { code: "rate_limited", message: "too many requests; wait a minute" } });
      }

      const auth = await config.resolveAuth(req);
      return await route(req, path, url, auth);
    } catch (error) {
      if (error instanceof ApiError) {
        return json(error.status, { error: { code: error.code, message: error.message } });
      }
      console.error("daily-api error:", error instanceof Error ? error.message : "unknown");
      return json(500, { error: { code: "internal", message: "internal error" } });
    }
  };
}

// ---- Supabase bootstrap (skipped under Node tests) ----
const deno = (globalThis as any).Deno;
if (deno) {
  const env = (name: string) => deno.env.get(name) || "";
  const keyFromJson = (name: string) => {
    try {
      return JSON.parse(env(name) || "{}").default || "";
    } catch {
      return "";
    }
  };
  const secretKey = keyFromJson("SUPABASE_SECRET_KEYS") || env("SUPABASE_SERVICE_ROLE_KEY");
  const publishableKey = keyFromJson("SUPABASE_PUBLISHABLE_KEYS") || env("SUPABASE_ANON_KEY");
  const pinnedUserId = env("DAILY_API_USER_ID");
  const envScopes = env("DAILY_API_SCOPES")
    ? new Set(env("DAILY_API_SCOPES").split(",").map((s: string) => s.trim()).filter(Boolean))
    : null;

  const handlerPromise = (async () => {
    const tokenHashHex = (env("DAILY_API_TOKEN_SHA256") || "").toLowerCase() ||
      (env("DAILY_API_TOKEN") ? await sha256Hex(env("DAILY_API_TOKEN")) : "");
    const tokenAuthReady = !!secretKey && !!pinnedUserId && /^[0-9a-f]{64}$/.test(tokenHashHex);
    if (!env("SUPABASE_URL") || !publishableKey) {
      return async () =>
        json(500, {
          error: { code: "server_not_configured", message: "Supabase function environment is incomplete" },
        });
    }
    // @ts-ignore: resolved by the Supabase Edge Runtime, not by Node.
    const { createClient } = await import("npm:@supabase/supabase-js@2");
    const clientOptions = { auth: { persistSession: false, autoRefreshToken: false } };

    const makeDb = (supabase: any, userId: string): Db => {
      const check = (result: any) => {
        if (result.error) throw new Error("database error: " + (result.error.code || "unknown"));
        return result.data;
      };
      return {
        async get(id) {
          const data = check(
            await supabase.from("docs").select("id,data,updated_at")
              .eq("user_id", userId).eq("id", id).maybeSingle(),
          );
          return data || null;
        },
        async listByPrefix(prefix) {
          const data = check(
            await supabase.from("docs").select("id,data,updated_at")
              .eq("user_id", userId).like("id", prefix + "%").order("id").limit(1000),
          );
          return data || [];
        },
        async insert(id, data) {
          const result = await supabase.from("docs")
            .insert({ user_id: userId, id, data, updated_at: new Date().toISOString() });
          if (result.error?.code === "23505") return false;
          check(result);
          return true;
        },
        async updateIfUnchanged(id, data, expectedUpdatedAt) {
          let query = supabase.from("docs")
            .update({ data, updated_at: new Date().toISOString() })
            .eq("user_id", userId).eq("id", id);
          query = expectedUpdatedAt == null
            ? query.is("updated_at", null)
            : query.eq("updated_at", expectedUpdatedAt);
          const rows = check(await query.select("id"));
          return Array.isArray(rows) && rows.length > 0;
        },
      };
    };

    const unauthorized = (message: string) => new ApiError(401, "unauthorized", message);

    return createHandler({
      async resolveAuth(req: Request): Promise<Auth> {
        const personalToken = req.headers.get("x-daily-token") || "";
        if (personalToken) {
          if (!tokenAuthReady || !timingSafeEqualHex(await sha256Hex(personalToken), tokenHashHex)) {
            throw unauthorized("invalid X-Daily-Token");
          }
          const supabase = createClient(env("SUPABASE_URL"), secretKey, clientOptions);
          return { db: makeDb(supabase, pinnedUserId), scopes: envScopes || new Set(["read"]) };
        }

        const authorization = req.headers.get("authorization") || "";
        const bearer = authorization.match(/^Bearer\s+(.+)$/i)?.[1] || "";
        if (!bearer) throw unauthorized("sign in through Daily OAuth or send X-Daily-Token");
        const supabase = createClient(env("SUPABASE_URL"), publishableKey, {
          ...clientOptions,
          global: { headers: { Authorization: "Bearer " + bearer } },
        });
        const { data, error } = await supabase.auth.getUser(bearer);
        if (error || !data?.user?.id) throw unauthorized("invalid or expired Daily access token");
        // OAuth consent is the user's explicit grant for the connector;
        // DAILY_API_SCOPES can narrow it to read-only server-side.
        return { db: makeDb(supabase, data.user.id), scopes: envScopes || new Set(["read", "write"]) };
      },
    });
  })();

  deno.serve(async (req: Request) => (await handlerPromise)(req));
}

# Daily API + Muse connector

A small, scoped API so Muse can read and update Daily. Muse signs in as you
through Supabase Auth's OAuth 2.1 server — no shared token to copy around,
and Row Level Security applies exactly as in the app.

## What it can do (v1)

- Read: status, one day's plan (+ weight/food), a date range (max 31 days),
  open Later items, the running timer, focus sessions in a range.
- Write: add a task to a day, complete/reopen a task, move a task to another
  day/time, add a Later item, complete/reopen a Later item.
- Not included: delete anything, memories/photos, settings, journal/log,
  timer control, raw document access.

Writes use optimistic concurrency against `docs.updated_at`, so an edit made
in the app at the same moment is retried against, not clobbered. Adding a
task to a legacy timetable day materialises the timetable into `plan` the
same way the app itself does, so existing blocks don't disappear.

## Security model

- OAuth: the consent page is `oauth-consent.html` (served with the app).
  Approving grants Muse an access token for your Daily account; the Edge
  Function validates it with `auth.getUser()` and queries through a
  publishable-key client carrying it, so RLS scopes everything to you.
  Revoke the grant in Supabase to cut Muse off.
- Optional fallback: a personal token in `X-Daily-Token`, compared by
  SHA-256 hash (`DAILY_API_TOKEN_SHA256`) and pinned to `DAILY_API_USER_ID`.
  Only active when those secrets are set.
- `DAILY_API_SCOPES` can narrow either path server-side (`read` or
  `read,write`); OAuth defaults to `read,write`, the token path to `read`.

## Deploy

1. Supabase dashboard → Authentication → OAuth Server: enable the OAuth 2.1
   server and Dynamic Client Registration, and set the Authorization Path so
   Site URL + path equals the consent page
   (`https://ashrafrahyan2003-cpu.github.io/daily/oauth-consent.html`).
2. Project Settings → Integrations → GitHub: connect
   `ashrafrahyan2003-cpu/daily`, working directory `.`, enable
   **Deploy to production**. Pushes to `main` then deploy the Edge Functions
   declared in `supabase/config.toml` (currently just `daily-api`, with
   `verify_jwt = false` because the function does its own auth).
   Alternatively deploy manually: `supabase functions deploy daily-api`.
3. Check `https://<project-ref>.supabase.co/functions/v1/daily-api/health`
   returns `{"ok":true,...}`.
4. In Muse, connect the Daily connector (OAuth) and approve on the consent
   page. Muse verifies with `status`, then today's plan.

## Actions

Base: `https://<project-ref>.supabase.co/functions/v1/daily-api`
Header: `Authorization: Bearer <Daily access token>` (plus the public
publishable key as `apikey`, which the Muse helper sends automatically).

| Method | Path | Body / query |
|---|---|---|
| GET | `/health` | public, no data |
| GET | `/status` | scopes + version |
| GET | `/day?date=YYYY-MM-DD` | plan items, weight, food |
| GET | `/range?from=&to=` | up to 31 days |
| GET | `/later?include_done=true` | Later items |
| GET | `/timer` | running timer or null |
| GET | `/sessions?from=&to=` | focus sessions |
| POST | `/tasks` | `{date,title,atMinutes?,lenMinutes?,cat?,step?,fixed?,allDay?,clientRequestId?}` |
| POST | `/tasks/complete` | `{date,id,done}` |
| POST | `/tasks/move` | `{id,fromDate,toDate,atMinutes?}` |
| POST | `/later` | `{title,desc?,clientRequestId?}` |
| POST | `/later/complete` | `{id,done}` |

`clientRequestId` makes a retried create return the original item instead of
duplicating it. Errors are `{error:{code,message}}` with 400/401/403/404/409.

## Tests

`node --test tests/daily-api.test.mjs` runs the handler against an in-memory
docs table (token + OAuth auth, scopes, legacy timetable materialisation,
idempotency, complete/move, Later, timer/sessions, validation).

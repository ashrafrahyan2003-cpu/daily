# Replan today

A disruption changes the hours left and how much work feels possible. The original task, its first step and the time already spent still matter. Daily keeps those records together and asks for a fresh work limit.

## Getting back to work

1. If Focus is running, choose **Stop** to save the time you spent. Only mark a task done when you finished it.
2. Open **Today → Replan today** or choose **Replan today** in Calendar’s sidebar. You can cancel without changing the schedule.
3. Pick **10 min step**, **90 min** (default), or **3 hours**. The limit covers flexible work. Fixed commitments, travel and breaks take additional clock time. **Hours & breaks** lets you change the limit, reserve rest before starting, set a finish time, adjust breaks or optionally record what changed.
4. Review the first step, reserved times and the **Set aside & skipped** list. Expand the minutes on a row to correct a bad estimate. Supply the time *remaining*. Daily accounts for work already logged.
5. Choose **Apply plan**. From Today, tap **Start focus** on the next task. After another interruption, stop and replan again.

When a replan is the latest calendar edit, use **Replan today → Undo replan**. Calendar also offers its normal Undo and Redo controls. Undo newer calendar edits first. Daily checks affected fields before restoring the whole group.

## What stays and what can move

- Create appointments and protected meals as events. Tasks are flexible by default. In the full task editor, **More options → Replanning** offers **Keep time**, **Optional**, local time windows and a completed prerequisite for a one-time task. Important overrides Optional.
- **Auto** lets Daily try again on the next replan. **Keep time** in the preview protects that slot for this pass. A **10 min step** retains the full estimate for later.
- **Set aside** clears a slot and holds the task out until you choose Auto. **Skip today** also excludes it from the unfinished list. Both stay visible in the day's records. Neither counts as completed. Insights retains the original commitment in planned totals and records the outcome.
- **Review earlier days** opens the existing unfinished list. Bring a task back deliberately or choose another date. Replanning never fills tomorrow with missed work. An occurrence set aside from a series stays on its own date.
- If nothing fits, try a short step or leave today alone. With no workable alternative, only explicit skip or set-aside choices can be applied.

## AI planning

Existing DAILY-CALENDAR syntax still works. The last column also accepts `!keep` on a timed task, `!optional` on a task or an explicit estimate such as `!45m` on an ANYTIME task. Without a reliable estimate, a task waits for review. Replace the sample date before importing.

```text
DAILY-CALENDAR
mode: merge
date: 2026-12-30
07:00-07:45 | TASK | Harvard CS50 AI | @study !important
step: Open the lecture at the last example
10:30-11:00 | TASK | Morning routine | @personal !keep
12:00-12:45 | EVENT | Lunch | @personal
ANYTIME | TASK | Python practice | @study !optional !30m
END-CALENDAR
```

## Implementation and limits

- `recovery.js` computes a proposal without writing data. It reserves fixed, completed, all-day, legacy timetable, overnight and otherwise protected entries, including travel and adjacent-day conflicts. Marked-missed events and legacy Free placeholders do not reserve time.
- It orders work by optional status, importance, finish deadline, whether progress exists, original start and stable ID. It uses the earliest gap that fits each block, leaving breaks between flexible tasks. This is a predictable heuristic. It can miss combinations a global optimizer would find.
- Only saved sessions linked to a task ID reduce its estimate. Active milliseconds are added before rounding down to whole minutes. No activity is inferred from an elapsed calendar slot. An exhausted estimate needs review. Replanning proposes at most one block per task per pass.
- Existing calendar items carry optional `rules` and `recovery` metadata. Recovery separates total expected minutes from the length of the proposed block. A revision records the outcome and any chosen reason. Focus logs and future occurrences are separate and unchanged. No migration or additional server table is required.
- Default scheduling ends at local midnight. Overnight allows a final task starting today to finish by 06:00 tomorrow. Existing overnight blocks remain protected. Near a daylight-saving transition the planner limits the window and avoids the second occurrence of a repeated hour. Reopen after a time-zone change.
- Apply checks the date, time, timer, account, preview freshness and local state. The write and its inverse each stage only one day in the existing offline queue. Reloading discards a preview. The calendar Undo journal is local and stored separately. A device crash before the journal finishes writing could leave a saved plan without that Undo entry. Offline edits made independently on two devices still use Daily's existing whole-day sync. Let one device sync before editing on another.
- Run `node --test tests/recovery.mjs`, `node tests/daily.mjs` (Playwright and Chromium required), and `node tests/memory-cache.mjs`. Set `RECOVERY_ONLY=1` for just the browser recovery checks. Browser tests use an isolated account and intercepted network requests.

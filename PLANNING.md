# Daily 2.0 · Revise a plan with AI

Open **Today → All tasks & tools → Copy for AI**, or use **Calendar → Copy for AI**. The first copy includes today and tomorrow. The arrow beside Copy for AI lets you change what gets copied. Daily remembers your last choice on this device. Choose **Plan today** or **Plan the week** for a revision.

Paste the context in your planning chat. It contains instructions, a revision code and short references for this copy. Tell the assistant what changed and ask for a DAILY-PATCH. Then use **Paste from AI** in the same Daily app or browser on the same device. Uncheck any changes you want to leave out. Review the refreshed proposal and choose **Apply changes**. One **Undo** reverses the batch together, subject to checks for newer changes.

## Exact changes

Use the revision code, dates, active category names and references from your own copy. This fictional example moves one study session across midnight, changes the expected time remaining on another task and skips a single occurrence.

```text
DAILY-PATCH
revision: R123456789abc
MOVE | T01 | 2027-01-06 | 23:30-00:15
UPDATE | T02 | step=Work through examples | remaining=90
MOVE | T02 | 2027-01-07 | 01:15-02:45
SKIP | T03
END-PATCH
```

- MOVE also accepts two full local timestamps or a date followed by ANYTIME.
- UPDATE accepts title, step, category, priority, duration and remaining. Separate fields with pipes. Duration sets the length of the slot. Remaining describes unfinished work after time already logged. Use REMAINING or PRIORITY for a single change.
- KEEP protects the item for this revision. PROTECT and UNPROTECT change a timed task’s ongoing protection.
- WINDOW specifies a range, DEADLINE sets a finish time and DEPENDS requires another task to be complete. Use none to clear a constraint.
- DEFER sets work aside. SKIP skips this occurrence. RESTORE returns it to anytime work.
- CREATE adds a new item. Use a time range for an EVENT. A TASK can use ANYTIME with an optional estimate such as !30m. Put an optional step on the next line. Keep titles and steps on a single line without pipes.

```text
DAILY-PATCH
revision: R123456789abc
CREATE | 2027-01-06 | 15:00-15:30 | EVENT | Appointment | @personal
CREATE | 2027-01-06 | ANYTIME | TASK | Review notes | @study !30m
step: Read the first page
END-PATCH
```

## Let Daily choose the times

```text
DAILY-PATCH
revision: R123456789abc
CAPACITY | 120
BREAK | 15
START_AFTER | 14:00
FINISH_BY | 22:00
PRIORITY | T01 | important
PRIORITY | T02 | optional
WINDOW | T01 | 14:00-18:00
REPLAN | today
END-PATCH
```

[Replan today](RECOVERY.md) uses minutes of flexible work. The defaults are 90 minutes of work, 10-minute breaks, starting now and finishing by midnight. A capacity of 10 requests a short step. Breaks can be 5, 10, 15, 30 or 60 minutes. For an overnight finish use +1 02:00, up to +1 06:00. Explicit moves and timed creations stay in place for this pass. Stop a running or paused session before adaptive replanning.

## Scope and safeguards

- The last eight planning copies are available on the exporting device for the current local day. Copy again after a change of day, time zone or account, or after applying a revision. The week option includes seven days starting today and recent unfinished work for review.
- Review checks the latest records, reservations, travel, logged minutes and current time. New work, fixed events, completed items, routines and active timers stay protected. A changed task is left out. A proposed collision blocks Apply until resolved or excluded.
- Revisions never delete tasks or change past logs, food, journals or settings. Only the referenced occurrence can change. Multi-day edits enter the local sync queue together. Let devices finish syncing before editing the same dates on another device.
- Daily copies text to the clipboard. You choose where to share it. Planning copies include task titles and first steps. Nutrition is a separate choice. Review analysis exports before sharing.
- **Merge** and **Replace** still accept DAILY-CALENDAR. Use DAILY-PATCH when revising existing items. DAILY-PLAN remains available for the original timetable workflow.

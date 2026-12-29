package com.ashra.daily;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import java.util.Calendar;

/** Keep exactly one local alarm, for the next visible transition or midnight. */
public class MidnightRefresh extends BroadcastReceiver {
    static boolean installed(Context c) {
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        return m.getAppWidgetIds(new ComponentName(c, NowWidgetProvider.class)).length > 0
            || m.getAppWidgetIds(new ComponentName(c, AgendaWidgetProvider.class)).length > 0;
    }

    public static void schedule(Context c) {
        AlarmManager am = c.getSystemService(AlarmManager.class);
        PendingIntent pi = PendingIntent.getBroadcast(c, 12, new Intent(c, MidnightRefresh.class).setAction("com.ashra.daily.WIDGET_DAY"),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        boolean enabled = installed(c);
        WidgetSyncJob.configure(c, enabled && !WidgetStore.owner(c).isEmpty());
        if (!enabled) { am.cancel(pi); return; }
        Calendar at = Calendar.getInstance();
        long now = at.getTimeInMillis();
        WidgetData d = WidgetData.parse(WidgetStore.load(c), WidgetData.dayKey(now));
        int minute = WidgetData.minuteOfDay(now), next = 1440;
        if (d != null) for (WidgetData.Block b : d.blocks) {
            if (b.at < 0 || b.done || b.allDay) continue;
            if (b.at > minute) next = Math.min(next, b.at);
            else if (b.at + b.len > minute) next = Math.min(next, b.at + b.len);
        }
        at.set(Calendar.HOUR_OF_DAY, next / 60);
        at.set(Calendar.MINUTE, next % 60);
        at.set(Calendar.SECOND, 0);
        at.set(Calendar.MILLISECOND, 0);
        long when = at.getTimeInMillis();
        TimerState t = TimerStore.load(c);
        if (t != null && !t.paused && t.endAt() > now) when = Math.min(when,t.endAt());
        if (Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()) {
            try { am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, when, pi); return; }
            catch (SecurityException ignored) { /* permission changed */ }
        }
        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, when, pi);
    }
    @Override public void onReceive(Context c, Intent i) {
        String action = i.getAction();
        if (Intent.ACTION_TIME_CHANGED.equals(action) || Intent.ACTION_TIMEZONE_CHANGED.equals(action)
                || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)
                || "com.ashra.daily.WIDGET_DAY".equals(action)) WidgetActionReceiver.refresh(c);
    }
}

package com.ashra.daily;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import java.util.Calendar;

/**
 * Re-arms the widgets just after midnight so the featured day rolls over using
 * the tomorrow half of the last pushed payload, then schedules the next rollover.
 */
public class MidnightRefresh extends BroadcastReceiver {

    public static void schedule(Context c) {
        AlarmManager am = c.getSystemService(AlarmManager.class);
        PendingIntent pi = pi(c);
        am.cancel(pi);
        Calendar cal = Calendar.getInstance();
        cal.add(Calendar.DAY_OF_YEAR, 1);
        cal.set(Calendar.HOUR_OF_DAY, 0);
        cal.set(Calendar.MINUTE, 1);
        cal.set(Calendar.SECOND, 0);
        cal.set(Calendar.MILLISECOND, 0);
        if (Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()) {
            am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, cal.getTimeInMillis(), pi);
        } else {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, cal.getTimeInMillis(), pi);
        }
    }

    private static PendingIntent pi(Context c) {
        return PendingIntent.getBroadcast(c, 12,
                new Intent(c, MidnightRefresh.class).setAction("com.ashra.daily.WIDGET_DAY"),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    @Override
    public void onReceive(Context c, Intent i) {
        NowWidgetProvider.refreshAll(c);
        AgendaWidgetProvider.refreshAll(c);
        schedule(c);
    }
}

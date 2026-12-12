package com.ashra.daily;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

/** Schedules the target-reached wakeup and the 2-minute ring cutoff. */
public class AlarmScheduler {

    private static PendingIntent alarmPi(Context c) {
        return PendingIntent.getBroadcast(c, 10,
                new Intent(c, AlarmReceiver.class).setAction("com.ashra.daily.TIMER_ALARM"),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private static PendingIntent ringstopPi(Context c) {
        Intent i = new Intent(c, AlarmReceiver.class).setAction("com.ashra.daily.TIMER_ALARM").putExtra("act", "ringstop");
        return PendingIntent.getBroadcast(c, 11, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private static void setAt(AlarmManager am, long at, PendingIntent pi) {
        if (Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()) {
            am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
        } else {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
        }
    }

    public static void sync(Context c, TimerState s) {
        AlarmManager am = c.getSystemService(AlarmManager.class);
        PendingIntent pi = alarmPi(c);
        am.cancel(pi);
        if (s == null || s.paused) return;
        long end = s.endAt();
        if (end > System.currentTimeMillis()) setAt(am, end, pi);
    }

    public static void scheduleRingstop(Context c, long at) {
        setAt(c.getSystemService(AlarmManager.class), at, ringstopPi(c));
    }

    public static boolean canExact(Context c) {
        return Build.VERSION.SDK_INT < 31
                || c.getSystemService(AlarmManager.class).canScheduleExactAlarms();
    }
}

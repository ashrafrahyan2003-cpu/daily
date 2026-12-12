package com.ashra.daily;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Fires at the timer's target time: rings the alarm (unless the app is on screen,
 * where the web app's own beep is enough) and schedules the 2-minute ring cutoff.
 */
public class AlarmReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        if ("ringstop".equals(i.getStringExtra("act"))) {
            AlarmRing.stop();
            TimerStore.setRinging(c, false);
            TimerNotifier.sync(c, TimerStore.load(c), false);
            return;
        }
        TimerState s = TimerStore.load(c);
        if (s == null || s.paused) return;
        long now = System.currentTimeMillis();
        if (s.endAt() > now) { // drifted early; re-arm
            AlarmScheduler.sync(c, s);
            return;
        }
        if (MainActivity.foreground) { // web app is visibly beeping already
            TimerNotifier.sync(c, s, false);
            return;
        }
        TimerStore.setRinging(c, true);
        AlarmRing.start(c);
        TimerNotifier.sync(c, s, true);
        AlarmScheduler.scheduleRingstop(c, now + 120000);
    }
}

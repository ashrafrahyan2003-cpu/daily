package com.ashra.daily;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** Re-posts the timer notification and re-arms the alarm after a phone reboot. */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        if (i == null || !Intent.ACTION_BOOT_COMPLETED.equals(i.getAction())) return;
        TimerStore.setRinging(c, false);
        TimerState s = TimerStore.load(c);
        if (s == null) return;
        TimerNotifier.sync(c, s, false);
        AlarmScheduler.sync(c, s);
    }
}

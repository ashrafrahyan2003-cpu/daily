package com.ashra.daily;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Handles the lock-screen notification buttons. Updates the native state immediately
 * (works from the lock screen without unlocking), then forwards the action to the web
 * app, which is the source of truth. If the app is not alive, the action is queued
 * and applied the next time it opens.
 */
public class ActionReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        String act = i.getStringExtra("act");
        if (act == null) return;
        TimerState s = TimerStore.load(c);
        if (i.hasExtra("first") && (s == null || s.first != i.getLongExtra("first", -1))) return;
        if (s == null) return;
        long first = s.first;
        long now = System.currentTimeMillis();
        switch (act) {
            case "pause":
                if (s != null && !s.paused) { s.acc += now - s.at; s.paused = true; }
                break;
            case "resume":
                if (s != null && s.paused) { s.at = now; s.paused = false; }
                break;
            case "snooze5":
                if (s != null) s.tgt += 5;
                break;
            case "snooze10":
                if (s != null) s.tgt += 10;
                break;
            case "finish":
                s = null;
                break;
            default:
                break;
        }
        if (TimerStore.isRinging(c)) {
            AlarmRing.stop();
            TimerStore.setRinging(c, false);
        }
        TimerStore.save(c, s);
        TimerNotifier.sync(c, s, false);
        AlarmScheduler.sync(c, s);
        WidgetActionReceiver.refresh(c);
        MainActivity a = MainActivity.alive();
        if (a == null || !a.deliverAction(act, now, first)) TimerStore.enqueue(c, act, now, first);
    }
}

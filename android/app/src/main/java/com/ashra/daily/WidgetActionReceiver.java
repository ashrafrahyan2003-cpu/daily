package com.ashra.daily;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Handles buttons that only exist on the home-screen widgets: starting a focus
 * session for a plan block and marking a block done. Timer actions (pause,
 * resume, finish) already live in ActionReceiver. Either way the native state
 * updates immediately and the web app — the source of truth — gets the action
 * now or the next time it opens.
 */
public class WidgetActionReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        String act = i.getStringExtra("act");
        if (act == null) return;
        long now = System.currentTimeMillis();
        String day = WidgetData.dayKey(now);
        if (act.startsWith("start:")) {
            String id = act.substring(6);
            if (TimerStore.load(c) == null) {
                WidgetData d = WidgetData.parse(WidgetStore.load(c), day);
                WidgetData.Block b = d == null ? null : d.find(id);
                if (b != null && !b.fixed) {
                    TimerState s = new TimerState();
                    s.cat = WidgetData.slug(b.cat);
                    s.title = b.title;
                    s.task = b.id;
                    s.at = now;
                    s.first = now;
                    s.acc = 0;
                    s.paused = false;
                    s.tgt = b.at >= 0 && b.len > 0 ? b.len : (d.lastTgt > 0 ? d.lastTgt : 25);
                    TimerStore.save(c, s);
                    TimerNotifier.sync(c, s, false);
                    AlarmScheduler.sync(c, s);
                    forward(c, act);
                }
            }
        } else if (act.startsWith("done:")) {
            WidgetData.markDone(c, day, act.substring(5));
            forward(c, act);
        }
        refresh(c);
    }

    private static void forward(Context c, String act) {
        MainActivity a = MainActivity.alive;
        if (a == null || !a.deliverAction(act)) TimerStore.enqueue(c, act);
    }

    static void refresh(Context c) {
        NowWidgetProvider.refreshAll(c);
        AgendaWidgetProvider.refreshAll(c);
    }
}

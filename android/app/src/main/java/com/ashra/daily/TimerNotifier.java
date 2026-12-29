package com.ashra.daily;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

/**
 * Posts/updates the lock-screen timer notification.
 * The running state uses a system-drawn countdown chronometer, so the display
 * ticks once per second with zero work in this process.
 */
public class TimerNotifier {
    static final int ID = 42;
    static final String CH_TIMER = "timer";
    static final String CH_ALARM = "timer_alarm";

    private static void channels(Context c) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        NotificationChannel t = new NotificationChannel(CH_TIMER, "Focus timer", NotificationManager.IMPORTANCE_LOW);
        t.setSound(null, null);
        t.enableVibration(false);
        t.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(t);
        NotificationChannel a = new NotificationChannel(CH_ALARM, "Focus alarm", NotificationManager.IMPORTANCE_HIGH);
        a.setSound(null, null); // MediaPlayer plays the loop; the channel itself stays silent
        a.enableVibration(false);
        a.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(a);
    }

    private static PendingIntent openPi(Context c) {
        Intent i = new Intent(c, MainActivity.class).putExtra("timerAction", "open");
        return PendingIntent.getActivity(c, 0, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private static PendingIntent actPi(Context c, TimerState s, String act, int req) {
        Intent i = new Intent(c, ActionReceiver.class).setAction("com.ashra.daily.TIMER_ACTION").putExtra("act", act)
                .setData(android.net.Uri.parse("daily:notification/" + s.first + "/" + act))
                .putExtra("first", s.first);
        return PendingIntent.getBroadcast(c, req, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private static String mmss(long ms) {
        long s = Math.max(0, ms / 1000);
        return String.format(java.util.Locale.ROOT, "%02d:%02d", s / 60, s % 60);
    }

    /** ringing=true shows the high-priority alarm card; otherwise picks running/paused/done from the state. */
    public static void sync(Context c, TimerState s, boolean ringing) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (s == null) {
            nm.cancel(ID);
            return;
        }
        channels(c);
        long now = System.currentTimeMillis();
        Notification.Builder b;
        if (ringing) {
            b = new Notification.Builder(c, CH_ALARM)
                    .setContentTitle("Focus target reached")
                    .setContentText("Stop to save the session, or keep going")
                    .setCategory(Notification.CATEGORY_ALARM)
                    .addAction(new Notification.Action.Builder(null, "Stop", actPi(c, s, "finish", 3)).build())
                    .addAction(new Notification.Action.Builder(null, "+5 min", actPi(c, s, "snooze5", 4)).build())
                    .addAction(new Notification.Action.Builder(null, "+10 min", actPi(c, s, "snooze10", 5)).build());
            if (Build.VERSION.SDK_INT < 34 || nm.canUseFullScreenIntent()) {
                b.setFullScreenIntent(openPi(c), true);
            }
        } else if (s.paused) {
            b = new Notification.Builder(c, CH_TIMER)
                    .setContentTitle("Focus paused")
                    .setContentText(mmss(s.remaining(now)) + " left of " + s.tgt + " min")
                    .setShowWhen(false)
                    .setCategory(Notification.CATEGORY_PROGRESS)
                    .addAction(new Notification.Action.Builder(null, "Resume", actPi(c, s, "resume", 2)).build())
                    .addAction(new Notification.Action.Builder(null, "Finish", actPi(c, s, "finish", 3)).build());
        } else if (s.endAt() > now) {
            b = new Notification.Builder(c, CH_TIMER)
                    .setContentTitle("Focus" + (s.cat.isEmpty() ? "" : " · " + s.cat))
                    .setContentText("Time left")
                    .setWhen(s.endAt())
                    .setUsesChronometer(true)
                    .setChronometerCountDown(true)
                    .setShowWhen(true)
                    .setCategory(Notification.CATEGORY_PROGRESS)
                    .addAction(new Notification.Action.Builder(null, "Pause", actPi(c, s, "pause", 1)).build())
                    .addAction(new Notification.Action.Builder(null, "Finish", actPi(c, s, "finish", 3)).build());
            if (Build.VERSION.SDK_INT >= 36) {
                // Android 16 "Live Updates" promotion; not present in all compile SDKs, so call reflectively
                try {
                    Notification.Builder.class.getMethod("setRequestPromotedOngoing", boolean.class).invoke(b, true);
                } catch (Exception ignored) {}
            }
        } else {
            b = new Notification.Builder(c, CH_TIMER)
                    .setContentTitle("Focus target reached")
                    .setContentText("Tap to finish, or extend")
                    .setShowWhen(false)
                    .setCategory(Notification.CATEGORY_PROGRESS)
                    .addAction(new Notification.Action.Builder(null, "Stop", actPi(c, s, "finish", 3)).build())
                    .addAction(new Notification.Action.Builder(null, "+5 min", actPi(c, s, "snooze5", 4)).build());
        }
        b.setSmallIcon(R.drawable.ic_stat)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setContentIntent(openPi(c));
        nm.notify(ID, b.build());
    }

    public static void cancel(Context c) {
        c.getSystemService(NotificationManager.class).cancel(ID);
    }
}

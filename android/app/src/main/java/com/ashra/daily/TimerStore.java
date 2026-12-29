package com.ashra.daily;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;

/** Last known timer state + queued lock-screen actions, persisted across process death and reboot. */
public class TimerStore {
    private static final String P = "daily_shell";
    private static final String K_STATE = "state";
    private static final String K_QUEUE = "queue";
    private static final String K_RING = "ringing";
    private static final String K_ASKED_EXACT = "askedExact";

    private static SharedPreferences p(Context c) {
        return c.getSharedPreferences(P, Context.MODE_PRIVATE);
    }

    public static void save(Context c, TimerState s) {
        p(c).edit().putString(K_STATE, s == null ? null : s.toJson().toString()).apply();
    }

    public static TimerState load(Context c) {
        return TimerState.parse(p(c).getString(K_STATE, null));
    }

    public static boolean isRinging(Context c) {
        return p(c).getBoolean(K_RING, false);
    }

    public static void setRinging(Context c, boolean v) {
        p(c).edit().putBoolean(K_RING, v).apply();
    }

    private static String queue(Context c) {
        String uid = WidgetStore.owner(c);
        return uid.isEmpty() ? K_QUEUE : K_QUEUE + ":" + uid;
    }
    static synchronized void adoptLegacyQueue(Context c, String uid) {
        SharedPreferences prefs = p(c);
        if (prefs.contains(K_QUEUE)) prefs.edit().putString(K_QUEUE + ":" + uid,
                prefs.getString(K_QUEUE, "[]")).remove(K_QUEUE).apply();
    }
    static boolean pending(Context c) {
        return !"[]".equals(p(c).getString(queue(c), "[]"));
    }

    /** Queue entries are [actionName, timestampMillis] so the web app can apply them with the real action time. */
    public static void enqueue(Context c, String act) {
        enqueue(c, act, System.currentTimeMillis(), 0);
    }

    public static synchronized void enqueue(Context c, String act, long timestamp, long first) {
        try {
            JSONArray a = new JSONArray(p(c).getString(queue(c), "[]"));
            JSONArray e = new JSONArray();
            e.put(act);
            e.put(timestamp);
            if (first != 0) e.put(first);
            a.put(e);
            p(c).edit().putString(queue(c), a.toString()).apply();
        } catch (Exception ignored) {}
    }

    /** Returns the queued actions as a JSON array string and clears the queue. */
    public static synchronized String drain(Context c) {
        String q = p(c).getString(queue(c), "[]");
        p(c).edit().putString(queue(c), "[]").apply();
        return q;
    }

    public static boolean askedExact(Context c) {
        return p(c).getBoolean(K_ASKED_EXACT, false);
    }

    public static void setAskedExact(Context c) {
        p(c).edit().putBoolean(K_ASKED_EXACT, true).apply();
    }
}

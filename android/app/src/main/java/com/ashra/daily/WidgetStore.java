package com.ashra.daily;

import android.content.Context;
import android.content.SharedPreferences;
import org.json.JSONObject;
import java.util.UUID;

/** A disposable snapshot. Only the authenticated page can change account. */
public final class WidgetStore {
    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("daily_widget", Context.MODE_PRIVATE);
    }
    static String owner(Context c) { return prefs(c).getString("owner", ""); }
    static String epoch(Context c) { return prefs(c).getString("epoch", ""); }

    static synchronized void account(Context c, String uid) {
        SharedPreferences p = prefs(c);
        String old = owner(c);
        if (p.contains("owner") && old.equals(uid)) return;
        // An existing signed-in installation may have actions recorded by 1.5.
        if (!p.contains("owner") && !uid.isEmpty()) TimerStore.adoptLegacyQueue(c, uid);
        else {
            TimerStore.save(c, null);
            TimerStore.setRinging(c, false);
            AlarmRing.stop();
            TimerNotifier.cancel(c);
            AlarmScheduler.sync(c, null);
        }
        p.edit().remove("payload").putString("owner", uid)
                .putString("epoch", UUID.randomUUID().toString()).apply();
    }

    static boolean save(Context c, String json) {
        try {
            String uid = owner(c);
            if (uid.isEmpty() || !uid.equals(new JSONObject(json).optString("owner"))) return false;
            if (json.equals(load(c))) return false;
            prefs(c).edit().putString("payload", json).apply();
            return true;
        } catch (Exception ignored) { return false; }
    }

    static String load(Context c) {
        return owner(c).isEmpty() ? null : prefs(c).getString("payload", null);
    }
}

package com.ashra.daily;

import android.content.Context;
import android.content.SharedPreferences;

/** Last schedule payload pushed by the web app, kept for the home-screen widgets. */
public class WidgetStore {
    private static final String P = "daily_widget";
    private static final String K_PAYLOAD = "payload";

    private static SharedPreferences p(Context c) {
        return c.getSharedPreferences(P, Context.MODE_PRIVATE);
    }

    public static void save(Context c, String json) {
        p(c).edit().putString(K_PAYLOAD, json).apply();
    }

    public static String load(Context c) {
        return p(c).getString(K_PAYLOAD, null);
    }
}

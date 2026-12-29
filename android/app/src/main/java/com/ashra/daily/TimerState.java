package com.ashra.daily;

import org.json.JSONObject;

/** Mirror of the web app's `timer` document: {cat, at, first, acc, paused, tgt, title, task}. */
public class TimerState {
    public String cat = "";
    public String title = "";
    public String task = null;
    public long at, first, acc;
    public boolean paused;
    public int tgt = 25; // minutes

    public long targetMs() { return tgt * 60000L; }
    public long elapsed(long now) { return acc + (paused ? 0 : now - at); }
    /** Wall-clock moment the running timer hits its target. Only meaningful when not paused. */
    public long endAt() { return at + targetMs() - acc; }
    public long remaining(long now) { return targetMs() - elapsed(now); }

    public static TimerState parse(String json) {
        if (json == null || json.equals("null")) return null;
        try {
            JSONObject o = new JSONObject(json);
            TimerState s = new TimerState();
            s.cat = o.optString("cat", "");
            s.title = o.optString("title", "");
            s.task = o.isNull("task") ? null : o.optString("task", null);
            s.at = o.getLong("at");
            s.first = o.optLong("first", s.at);
            s.acc = o.optLong("acc", 0);
            s.paused = o.optBoolean("paused", false);
            s.tgt = o.optInt("tgt", 25);
            return s;
        } catch (Exception e) {
            return null;
        }
    }

    public JSONObject toJson() {
        JSONObject o = new JSONObject();
        try {
            o.put("cat", cat);
            o.put("title", title);
            o.put("task", task == null ? JSONObject.NULL : task);
            o.put("at", at);
            o.put("first", first);
            o.put("acc", acc);
            o.put("paused", paused);
            o.put("tgt", tgt);
        } catch (Exception ignored) {}
        return o;
    }
}

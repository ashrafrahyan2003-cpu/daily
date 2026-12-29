package com.ashra.daily;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/**
 * Parsed view of the schedule payload the web app pushes for the widgets.
 * The widget never talks to Supabase; this snapshot is all it knows.
 */
public class WidgetData {

    public static class Block {
        public String id = "", title = "", cat = "", color = "#8e8e93", step = "";
        public int at = -1;   // minutes since midnight; -1 = anytime
        public int len;       // minutes
        public boolean done, fixed;
    }

    public String date = "";
    public boolean time12;
    public int lastTgt = 25;
    public final List<Block> blocks = new ArrayList<>();

    public static String dayKey(long when) {
        return new SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).format(new Date(when));
    }

    /** Parses the stored payload for one device-local day; null when the push has no data for it. */
    public static WidgetData parse(String json, String dayKey) {
        if (json == null) return null;
        try {
            JSONObject root = new JSONObject(json);
            JSONObject days = root.optJSONObject("days");
            JSONArray arr = days == null ? null : days.optJSONArray(dayKey);
            if (arr == null) return null;
            WidgetData d = new WidgetData();
            d.date = dayKey;
            d.time12 = root.optBoolean("time12", false);
            d.lastTgt = root.optInt("lastTgt", 25);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.getJSONObject(i);
                Block b = new Block();
                b.id = o.optString("id", "");
                b.title = o.optString("title", "");
                b.cat = o.optString("cat", "");
                b.color = o.optString("color", "#8e8e93");
                b.step = o.optString("step", "");
                b.at = o.isNull("at") ? -1 : o.optInt("at", -1);
                b.len = o.optInt("len", 0);
                b.done = o.optBoolean("done", false);
                b.fixed = o.optBoolean("fixed", false);
                d.blocks.add(b);
            }
            return d;
        } catch (Exception e) {
            return null;
        }
    }

    /** Marks a block done inside the stored payload so the widget agrees before the web app confirms. */
    public static void markDone(Context c, String dayKey, String id) {
        String json = WidgetStore.load(c);
        if (json == null) return;
        try {
            JSONObject root = new JSONObject(json);
            JSONObject days = root.optJSONObject("days");
            JSONArray arr = days == null ? null : days.optJSONArray(dayKey);
            if (arr == null) return;
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.getJSONObject(i);
                if (id.equals(o.optString("id", ""))) { o.put("done", true); break; }
            }
            WidgetStore.save(c, root.toString());
        } catch (Exception ignored) {}
    }

    public Block find(String id) {
        for (Block b : blocks) if (b.id.equals(id)) return b;
        return null;
    }

    /**
     * The block to feature. Mirrors the web app's "no shame" rule: an unfinished
     * block that already started stays featured as ready, never as overdue.
     */
    public Block next(long now) {
        int minute = minuteOfDay(now);
        Block active = null, nextTimed = null, anytime = null, event = null;
        for (Block b : blocks) {
            if (b.done) continue;
            if (b.fixed) {
                if (event == null && (b.at < 0 || b.at + Math.max(b.len, 1) > minute)) event = b;
                continue;
            }
            if (b.at >= 0) {
                if (b.at <= minute) { if (active == null) active = b; }
                else if (nextTimed == null) nextTimed = b;
            } else if (anytime == null) {
                anytime = b;
            }
        }
        if (active != null) return active;
        return nextTimed != null ? nextTimed : anytime != null ? anytime : event;
    }

    public int colorFor(String slug) {
        for (Block b : blocks) {
            if (slug(b.cat).equals(slug)) return parseColor(b.color);
        }
        return 0xFFFF453A;
    }

    static int parseColor(String c) {
        try { return android.graphics.Color.parseColor(c); }
        catch (Exception e) { return 0xFF8E8E93; }
    }

    static String slug(String name) {
        return name.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]+", "-").replaceAll("^-|-$", "");
    }

    static int minuteOfDay(long now) {
        Calendar cal = Calendar.getInstance();
        cal.setTimeInMillis(now);
        return cal.get(Calendar.HOUR_OF_DAY) * 60 + cal.get(Calendar.MINUTE);
    }

    public String fmt(int at) {
        int h = (at / 60) % 24, m = at % 60;
        if (time12) {
            String ap = h >= 12 ? "PM" : "AM";
            int hh = h % 12 == 0 ? 12 : h % 12;
            return hh + ":" + String.format(Locale.ROOT, "%02d", m) + " " + ap;
        }
        return String.format(Locale.ROOT, "%02d:%02d", h, m);
    }

    public String range(Block b) {
        if (b.at < 0) return "Anytime";
        String s = fmt(b.at);
        return b.len > 0 ? s + "–" + fmt(b.at + b.len) : s;
    }

    public String whenLabel(Block b, long now) {
        if (b.at < 0) return "Anytime";
        int minute = minuteOfDay(now);
        if (b.at > minute) return "Starts " + fmt(b.at);
        if (b.len > 0 && b.at + b.len > minute) return "Until " + fmt(b.at + b.len);
        return "Ready when you are";
    }
}

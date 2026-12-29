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
        public int len, target;       // minutes
        public boolean done, fixed, allDay;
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
                b.allDay = o.optBoolean("allDay");
                b.target = o.optInt("target", d.lastTgt);
                if (b.target <= 0) b.target = 25;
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

    /** Same priority and end-exclusive boundaries as currentDay in index.html. */
    public Block next(long now) {
        int minute = minuteOfDay(now);
        Block event = null, anytime = null, future = null;
        for (Block b : blocks) {
            if (b.done && !b.fixed) continue;
            if (b.fixed && b.allDay) {
                if (event == null) event = b;
            } else if (b.at < 0) {
                if (!b.fixed && anytime == null) anytime = b;
            } else if (b.at > minute) {
                if (future == null || b.at < future.at ||
                        (b.at == future.at && !b.fixed && future.fixed)) future = b;
            } else if (minute < b.at + b.len) {
                if (!b.fixed) return b;
                if (event == null) event = b;
            }
        }
        return event != null ? event : anytime != null ? anytime : future;
    }

    // Stable sort preserves times within each group. Earlier rows remain scrollable.
    int agendaStart(long now) {
        int minute = minuteOfDay(now);
        Block priority = next(now);
        blocks.sort(java.util.Comparator.comparingInt(b -> agendaGroup(b, priority, minute)));
        return priority == null ? 0 : blocks.indexOf(priority);
    }

    private static int agendaGroup(Block b, Block current, int minute) {
        if (b == current) return 1;
        if (b.done || (!b.allDay && b.at >= 0 && b.at + b.len <= minute)) return 0;
        return 2;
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
        if (b.allDay) return "All day";
        if (b.at < 0) return "Anytime";
        String s = fmt(b.at);
        return b.len > 0 ? s + "–" + fmt(b.at + b.len) : s;
    }

}

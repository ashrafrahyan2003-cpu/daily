package com.ashra.daily;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.SystemClock;
import android.view.View;
import android.widget.RemoteViews;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * The "Now" widget (4x2): the current or next block from today's plan, or the
 * live focus timer once a session is running. Apple Calendar widget styling:
 * red weekday kicker, large title, tinted category line, pill buttons.
 */
public class NowWidgetProvider extends AppWidgetProvider {

    public static void refreshAll(Context c) {
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        int[] ids = m.getAppWidgetIds(new ComponentName(c, NowWidgetProvider.class));
        for (int id : ids) m.updateAppWidget(id, build(c));
    }

    @Override
    public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
        for (int id : ids) m.updateAppWidget(id, build(c));
    }

    @Override
    public void onEnabled(Context c) {
        MidnightRefresh.schedule(c);
    }

    static RemoteViews build(Context c) {
        TimerState t = TimerStore.load(c);
        return t != null ? timerView(c, t) : blockView(c);
    }

    static PendingIntent openPi(Context c, String tab, int req) {
        Intent i = new Intent(c, MainActivity.class);
        if (tab != null) i.putExtra("tab", tab);
        return PendingIntent.getActivity(c, req, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    static PendingIntent timerPi(Context c, String act, int req) {
        Intent i = new Intent(c, ActionReceiver.class).setAction("com.ashra.daily.TIMER_ACTION").putExtra("act", act);
        return PendingIntent.getBroadcast(c, req, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    static PendingIntent widgetPi(Context c, String act, int req) {
        Intent i = new Intent(c, WidgetActionReceiver.class).setAction("com.ashra.daily.WIDGET_ACTION").putExtra("act", act);
        return PendingIntent.getBroadcast(c, req, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private static RemoteViews timerView(Context c, TimerState t) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_now_timer);
        long now = System.currentTimeMillis();
        long elapsed = t.elapsed(now);
        WidgetData d = WidgetData.parse(WidgetStore.load(c), WidgetData.dayKey(now));
        String cat = displayCat(t.cat);
        int color = d == null ? 0xFFFF453A : d.colorFor(WidgetData.slug(t.cat));
        v.setTextColor(R.id.kicker, color);
        v.setTextViewText(R.id.kicker,
                (t.paused ? "PAUSED" : "FOCUSING") + (cat.isEmpty() ? "" : " · " + cat.toUpperCase(Locale.ROOT)));
        v.setTextViewText(R.id.title, t.title.isEmpty() ? (cat.isEmpty() ? "Focus" : cat) : t.title);
        v.setChronometer(R.id.clock, SystemClock.elapsedRealtime() - elapsed, null, !t.paused);
        boolean over = elapsed > t.targetMs();
        v.setTextViewText(R.id.sub, (over ? "Over target · " : "") + "target " + t.tgt + " min");
        v.setTextViewText(R.id.btn_pause, t.paused ? "▶ Resume" : "❚❚ Pause");
        v.setOnClickPendingIntent(R.id.btn_pause, timerPi(c, t.paused ? "resume" : "pause", 20));
        v.setOnClickPendingIntent(R.id.btn_finish, timerPi(c, "finish", 21));
        v.setOnClickPendingIntent(R.id.root, openPi(c, "focus", 22));
        return v;
    }

    private static RemoteViews blockView(Context c) {
        long now = System.currentTimeMillis();
        String day = WidgetData.dayKey(now);
        WidgetData d = WidgetData.parse(WidgetStore.load(c), day);
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_now);
        String weekday = new SimpleDateFormat("EEEE", Locale.getDefault()).format(new Date(now));
        v.setTextViewText(R.id.weekday, weekday.toUpperCase(Locale.ROOT));
        WidgetData.Block b = d == null ? null : d.next(now);
        if (b == null) {
            v.setTextViewText(R.id.kicker, "");
            v.setTextViewText(R.id.title, d == null ? "Open Daily to sync your plan" : "Nothing left today");
            v.setTextViewText(R.id.when, "");
            v.setViewVisibility(R.id.step, View.GONE);
            v.setViewVisibility(R.id.actions, View.GONE);
            v.setViewVisibility(R.id.open, View.VISIBLE);
            v.setOnClickPendingIntent(R.id.open, openPi(c, "calendar", 23));
            v.setOnClickPendingIntent(R.id.root, openPi(c, null, 24));
            return v;
        }
        v.setTextColor(R.id.kicker, WidgetData.parseColor(b.color));
        String when = d.range(b);
        v.setTextViewText(R.id.kicker,
                (b.cat.isEmpty() ? "" : b.cat.toUpperCase(Locale.ROOT) + " · ") + when);
        v.setTextViewText(R.id.title, b.title);
        v.setTextViewText(R.id.when, d.whenLabel(b, now));
        if (b.step.isEmpty()) {
            v.setViewVisibility(R.id.step, View.GONE);
        } else {
            v.setViewVisibility(R.id.step, View.VISIBLE);
            v.setTextViewText(R.id.step, b.step);
        }
        if (b.fixed) {
            v.setViewVisibility(R.id.btn_done, View.GONE);
            v.setTextViewText(R.id.btn_start, "Event details");
            v.setOnClickPendingIntent(R.id.btn_start, openPi(c, "calendar", 25));
        } else {
            v.setViewVisibility(R.id.btn_done, View.VISIBLE);
            v.setTextViewText(R.id.btn_start, "▶ Start focus");
            v.setOnClickPendingIntent(R.id.btn_start, widgetPi(c, "start:" + b.id, 26));
            v.setOnClickPendingIntent(R.id.btn_done, widgetPi(c, "done:" + b.id, 27));
        }
        v.setViewVisibility(R.id.open, View.GONE);
        v.setOnClickPendingIntent(R.id.root, openPi(c, null, 28));
        return v;
    }

    private static String displayCat(String slug) {
        if (slug == null || slug.isEmpty()) return "";
        String[] parts = slug.split("-");
        StringBuilder sb = new StringBuilder();
        for (String p : parts) {
            if (p.isEmpty()) continue;
            if (sb.length() > 0) sb.append(' ');
            sb.append(Character.toUpperCase(p.charAt(0))).append(p.substring(1));
        }
        return sb.toString();
    }
}

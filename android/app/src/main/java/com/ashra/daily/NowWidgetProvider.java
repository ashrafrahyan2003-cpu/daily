package com.ashra.daily;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.View;
import android.widget.RemoteViews;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

public class NowWidgetProvider extends AppWidgetProvider {
    public static void refreshAll(Context c) {
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        for (int id : m.getAppWidgetIds(new ComponentName(c, NowWidgetProvider.class))) update(c, m, id);
    }
    private static void update(Context c, AppWidgetManager m, int id) {
        Bundle size = m.getAppWidgetOptions(id);
        boolean portrait = c.getResources().getConfiguration().orientation != android.content.res.Configuration.ORIENTATION_LANDSCAPE;
        int height = size.getInt(portrait ? AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT : AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 160);
        boolean compact = height < 156 || c.getResources().getConfiguration().fontScale > 1.15f;
        TimerState t = TimerStore.load(c);
        m.updateAppWidget(id, t == null ? blockView(c, compact, height) : timerView(c, t, compact));
    }
    @Override public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
        for (int id : ids) update(c, m, id);
        MidnightRefresh.schedule(c);
    }
    @Override public void onAppWidgetOptionsChanged(Context c, AppWidgetManager m, int id, Bundle options) {
        update(c, m, id);
    }
    @Override public void onDisabled(Context c) { MidnightRefresh.schedule(c); }

    static PendingIntent open(Context c, String tab, String item, int req) {
        Intent i = new Intent(c, MainActivity.class).putExtra("tab", tab)
                .putExtra("epoch", WidgetStore.epoch(c)).putExtra("item", item);
        return PendingIntent.getActivity(c, req, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private static PendingIntent timerPi(Context c, String act, int req, long first) {
        Intent i = new Intent(c, ActionReceiver.class).putExtra("act", act)
                .setData(Uri.parse("daily:timer/" + first + "/" + act)).putExtra("first", first);
        return PendingIntent.getBroadcast(c, req, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private static PendingIntent widgetPi(Context c, String act, int req) {
        String epoch = WidgetStore.epoch(c);
        Intent i = new Intent(c, WidgetActionReceiver.class).putExtra("act", act)
                .putExtra("epoch", epoch).setData(Uri.parse("daily:widget/" + epoch + "/" + Uri.encode(act)));
        return PendingIntent.getBroadcast(c, req, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private static RemoteViews timerView(Context c, TimerState t, boolean compact) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_now_timer);
        long elapsed = t.elapsed(System.currentTimeMillis());
        String cat = t.cat.replace('-', ' ').toUpperCase(Locale.ROOT);
        v.setTextViewText(R.id.kicker, (t.paused ? "PAUSED" : "FOCUS") + (cat.isEmpty() ? "" : "  ·  " + cat));
        v.setViewVisibility(R.id.kicker, compact ? View.GONE : View.VISIBLE);
        v.setTextViewText(R.id.title, t.title.isEmpty() || "null".equals(t.title) ? "Focus" : t.title);
        v.setChronometer(R.id.clock, SystemClock.elapsedRealtime() - elapsed, null, !t.paused);
        v.setTextViewText(R.id.sub, (elapsed >= t.targetMs() ? "Over " : "of ") + t.tgt + " min");
        v.setTextViewText(R.id.btn_pause, t.paused ? "Resume" : "Pause");
        v.setOnClickPendingIntent(R.id.btn_pause, timerPi(c, t.paused ? "resume" : "pause", 20, t.first));
        v.setOnClickPendingIntent(R.id.btn_finish, timerPi(c, "finish", 21, t.first));
        v.setOnClickPendingIntent(R.id.root, open(c, "focus", null, 22));
        return v;
    }

    private static RemoteViews blockView(Context c, boolean compact, int height) {
        long now = System.currentTimeMillis();
        WidgetData d = WidgetData.parse(WidgetStore.load(c), WidgetData.dayKey(now));
        WidgetData.Block b = d == null ? null : d.next(now);
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_now);
        Date date = new Date(now);
        v.setTextViewText(R.id.weekday, new SimpleDateFormat("EEE", Locale.getDefault()).format(date).toUpperCase(Locale.getDefault()));
        v.setTextViewText(R.id.daynum, new SimpleDateFormat("d", Locale.getDefault()).format(date));
        v.setViewVisibility(R.id.tint, b == null ? View.GONE : View.VISIBLE);
        v.setViewVisibility(R.id.btn_done, b == null || b.fixed ? View.GONE : View.VISIBLE);
        float scale = c.getResources().getConfiguration().fontScale;
        float budget = (height - 72) / scale;
        int titleLines = budget >= 105 ? 3 : 2;
        int stepLines = Math.min(2, (int) ((budget - titleLines * 18 - 20) / 15));
        v.setInt(R.id.title, "setMaxLines", titleLines);
        v.setInt(R.id.step, "setMaxLines", Math.max(1, stepLines));
        v.setViewVisibility(R.id.step, b == null || compact || stepLines < 1 || b.step.isEmpty() ? View.GONE : View.VISIBLE);
        v.setOnClickPendingIntent(R.id.root, open(c, b == null ? "calendar" : "item", b == null ? null : b.id, 28));
        if (b == null) {
            v.setTextViewText(R.id.title, d == null ? "Open Daily to sync" : "No upcoming events");
            v.setTextViewText(R.id.when, d == null ? "Your calendar" : "The rest of today is open");
            v.setTextViewText(R.id.btn_start, d == null ? "Open Daily" : "Add task");
            v.setOnClickPendingIntent(R.id.btn_start, open(c, d == null ? "today" : "add", null, 23));
            return v;
        }
        v.setInt(R.id.tint, "setBackgroundColor", WidgetData.parseColor(b.color));
        v.setTextViewText(R.id.title, b.title);
        v.setTextViewText(R.id.when, d.range(b));
        v.setTextViewText(R.id.step, b.step);
        v.setTextViewText(R.id.btn_start, b.fixed ? "Event details" : "Start focus");
        v.setOnClickPendingIntent(R.id.btn_start, b.fixed ? open(c, "item", b.id, 25) : widgetPi(c, "start:" + b.id, 26));
        if (!b.fixed) v.setOnClickPendingIntent(R.id.btn_done, widgetPi(c, "done:" + b.id, 27));
        return v;
    }
}

package com.ashra.daily;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

public class AgendaWidgetProvider extends AppWidgetProvider {
    public static void refreshAll(Context c) {
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        render(c, m, m.getAppWidgetIds(new ComponentName(c, AgendaWidgetProvider.class)));
    }
    @Override public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
        render(c, m, ids);
        MidnightRefresh.schedule(c);
    }
    @Override public void onDisabled(Context c) { MidnightRefresh.schedule(c); }

    private static void render(Context c, AppWidgetManager m, int[] ids) {
        if (ids.length == 0) return;
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_agenda);
        Date now = new Date();
        Locale locale = Locale.getDefault();
        v.setTextViewText(R.id.weekday, new SimpleDateFormat("EEEE", locale).format(now).toUpperCase(locale));
        v.setTextViewText(R.id.daynum, new SimpleDateFormat("d", locale).format(now));
        v.setTextViewText(R.id.month, new SimpleDateFormat("MMMM", locale).format(now));
        v.setRemoteAdapter(R.id.list, new Intent(c, AgendaWidgetService.class));
        v.setEmptyView(R.id.list, R.id.empty);
        WidgetData data = WidgetData.parse(WidgetStore.load(c), WidgetData.dayKey(now.getTime()));
        v.setTextViewText(R.id.empty, data == null
                ? "Open Daily to sync your plan" : "No events today");
        // Only the explicit activity template needs fill-in extras for individual rows.
        Intent item = new Intent(c, MainActivity.class).putExtra("tab", "item").putExtra("epoch", WidgetStore.epoch(c));
        v.setPendingIntentTemplate(R.id.list, PendingIntent.getActivity(c, 30, item,
                PendingIntent.FLAG_MUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        v.setOnClickPendingIntent(R.id.add, NowWidgetProvider.open(c, "add", null, 32));
        v.setOnClickPendingIntent(R.id.root, NowWidgetProvider.open(c, "calendar", null, 31));
        m.updateAppWidget(ids, v);
        m.notifyAppWidgetViewDataChanged(ids, R.id.list);
    }

    // ListView ignores a scroll sent before the launcher has received the rows.
    // Start at the end of the list and scroll back to the current item once per change.
    static void rowsReady(Context c, WidgetData data, int start, long now) {
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        android.content.SharedPreferences prefs = c.getSharedPreferences("agenda_position", Context.MODE_PRIVATE);
        String anchor = WidgetStore.epoch(c) + ":" + WidgetData.dayKey(now) + ":" + start
                + ":" + (data == null || data.blocks.isEmpty() ? 0 : data.blocks.get(start).id.hashCode());
        for (int id : m.getAppWidgetIds(new ComponentName(c, AgendaWidgetProvider.class))) {
            String key = "widget-" + id;
            if (anchor.equals(prefs.getString(key, null))) continue;
            prefs.edit().putString(key, anchor).apply();
            if (data == null || data.blocks.isEmpty()) continue;
            new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> {
                if (!anchor.equals(prefs.getString(key, null))) return;
                RemoteViews scroll = new RemoteViews(c.getPackageName(), R.layout.widget_agenda);
                scroll.setScrollPosition(R.id.list, start);
                m.partiallyUpdateAppWidget(id, scroll);
            }, 450);
        }
    }
}

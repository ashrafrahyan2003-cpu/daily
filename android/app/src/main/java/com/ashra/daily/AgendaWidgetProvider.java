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

/**
 * The "Agenda" widget (4x4): an Apple-Calendar-style list of today's blocks
 * with category tints, struck-through completed items and an add-task shortcut.
 * Rows come from AgendaWidgetService; this provider owns the header.
 */
public class AgendaWidgetProvider extends AppWidgetProvider {

    public static void refreshAll(Context c) {
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        int[] ids = m.getAppWidgetIds(new ComponentName(c, AgendaWidgetProvider.class));
        for (int id : ids) m.updateAppWidget(id, build(c));
        m.notifyAppWidgetViewDataChanged(ids, R.id.list);
    }

    @Override
    public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
        for (int id : ids) m.updateAppWidget(id, build(c));
        m.notifyAppWidgetViewDataChanged(ids, R.id.list);
    }

    @Override
    public void onEnabled(Context c) {
        MidnightRefresh.schedule(c);
    }

    static RemoteViews build(Context c) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_agenda);
        Date now = new Date();
        v.setTextViewText(R.id.weekday,
                new SimpleDateFormat("EEEE", Locale.getDefault()).format(now).toUpperCase(Locale.ROOT));
        v.setTextViewText(R.id.daynum, new SimpleDateFormat("d", Locale.ROOT).format(now));
        v.setTextViewText(R.id.month, new SimpleDateFormat("MMMM", Locale.getDefault()).format(now));
        v.setRemoteAdapter(R.id.list, new Intent(c, AgendaWidgetService.class));
        v.setEmptyView(R.id.list, R.id.empty);
        Intent open = new Intent(c, MainActivity.class).putExtra("tab", "calendar");
        PendingIntent openCalendar = PendingIntent.getActivity(c, 30, open,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        v.setPendingIntentTemplate(R.id.list, openCalendar);
        v.setOnClickPendingIntent(R.id.add, openCalendar);
        v.setOnClickPendingIntent(R.id.root, NowWidgetProvider.openPi(c, null, 31));
        return v;
    }
}

package com.ashra.daily;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;

/** Stateless shortcut. No account data or note text is exposed to the launcher. */
public class LaterWidgetProvider extends AppWidgetProvider {
    int layout() { return R.layout.widget_later0; }

    @Override public void onUpdate(Context c, AppWidgetManager manager, int[] ids) {
        Intent capture = new Intent(c, MainActivity.class).putExtra("tab", "capture");
        PendingIntent open = PendingIntent.getActivity(c, 71, capture,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        RemoteViews v = new RemoteViews(c.getPackageName(), layout());
        v.setOnClickPendingIntent(R.id.root, open);
        manager.updateAppWidget(ids, v);
    }
}

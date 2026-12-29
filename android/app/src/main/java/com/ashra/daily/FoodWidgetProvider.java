package com.ashra.daily;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.widget.RemoteViews;

/** Stateless shortcut. No food history or nutrition data is exposed to the launcher. */
public class FoodWidgetProvider extends AppWidgetProvider {
    @Override public void onUpdate(Context c, AppWidgetManager manager, int[] ids) {
        Intent food = new Intent(c, MainActivity.class).putExtra("tab", "food");
        PendingIntent open = PendingIntent.getActivity(c, 72, food,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_food);
        v.setOnClickPendingIntent(R.id.root, open);
        manager.updateAppWidget(ids, v);
    }
}

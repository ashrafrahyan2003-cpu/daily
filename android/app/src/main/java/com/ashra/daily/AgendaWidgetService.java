package com.ashra.daily;

import android.content.Context;
import android.content.Intent;
import android.graphics.Paint;
import android.widget.RemoteViews;
import android.widget.RemoteViewsService;

import java.util.ArrayList;
import java.util.List;

/** Feeds today's blocks into the Agenda widget's ListView. */
public class AgendaWidgetService extends RemoteViewsService {
    @Override
    public RemoteViewsFactory onGetViewFactory(Intent intent) {
        return new Factory(getApplicationContext());
    }

    static class Factory implements RemoteViewsService.RemoteViewsFactory {
        private final Context c;
        private WidgetData data;
        private List<WidgetData.Block> rows = new ArrayList<>();

        Factory(Context c) {
            this.c = c;
        }

        @Override
        public void onCreate() {}

        @Override
        public void onDataSetChanged() {
            long now = System.currentTimeMillis();
            data = WidgetData.parse(WidgetStore.load(c), WidgetData.dayKey(now));
            int start = data == null ? 0 : data.agendaStart(now);
            AgendaWidgetProvider.rowsReady(c, data, start, now);
            rows = data == null ? new ArrayList<>() : new ArrayList<>(data.blocks);
        }

        @Override
        public void onDestroy() {}

        @Override
        public int getCount() {
            return rows.size();
        }

        @Override
        public RemoteViews getViewAt(int i) {
            WidgetData.Block b = rows.get(i);
            RemoteViews v = new RemoteViews(c.getPackageName(), b.done ? R.layout.widget_agenda_completed : R.layout.widget_agenda_row);
            v.setInt(R.id.tint, "setBackgroundColor", WidgetData.parseColor(b.color));
            v.setTextViewText(R.id.time, data.range(b));
            v.setTextViewText(R.id.title, b.title);
            // Keep the theme-dependent text colour in XML so the launcher can re-inflate it.
            v.setInt(R.id.title, "setPaintFlags",
                    b.done ? (Paint.STRIKE_THRU_TEXT_FLAG | Paint.ANTI_ALIAS_FLAG) : Paint.ANTI_ALIAS_FLAG);
            v.setOnClickFillInIntent(R.id.row, new Intent().putExtra("item", b.id));
            return v;
        }

        @Override
        public RemoteViews getLoadingView() {
            return null;
        }

        @Override
        public int getViewTypeCount() {
            return 2;
        }

        @Override
        public long getItemId(int i) {
            return rows.get(i).id.hashCode();
        }

        @Override
        public boolean hasStableIds() {
            return true;
        }
    }
}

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
    // SDK 36 renamed the factory hook; older devices still call the old name.
    @Override
    public RemoteViewsFactory onGetViewFactory(Intent intent) {
        return new Factory(getApplicationContext());
    }

    @SuppressWarnings("deprecation")
    public RemoteViewsFactory onGetRemoteViewsFactory(Intent intent) {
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
            data = WidgetData.parse(WidgetStore.load(c), WidgetData.dayKey(System.currentTimeMillis()));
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
            RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_agenda_row);
            v.setInt(R.id.tint, "setBackgroundColor", WidgetData.parseColor(b.color));
            v.setTextViewText(R.id.time, data.range(b));
            v.setTextViewText(R.id.title, b.title);
            int ink = c.getColor(R.color.w_ink);
            int dim = c.getColor(R.color.w_ink2);
            v.setTextColor(R.id.title, b.done ? dim : ink);
            v.setInt(R.id.title, "setPaintFlags",
                    b.done ? (Paint.STRIKE_THRU_TEXT_FLAG | Paint.ANTI_ALIAS_FLAG) : Paint.ANTI_ALIAS_FLAG);
            v.setOnClickFillInIntent(R.id.row, new Intent());
            return v;
        }

        @Override
        public RemoteViews getLoadingView() {
            return null;
        }

        @Override
        public int getViewTypeCount() {
            return 1;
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

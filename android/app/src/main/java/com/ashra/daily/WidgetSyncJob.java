package com.ashra.daily;

import android.annotation.SuppressLint;
import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/**
 * The web session remains in its own origin. Never copy refresh tokens into
 * preferences. A short-lived reader fetches only the widget's documents.
 */
public class WidgetSyncJob extends JobService {
    private static final int ID = 1608;
    private final Handler main = new Handler(Looper.getMainLooper());
    private WebView reader;
    private JobParameters running;

    static void configure(Context c, boolean enabled) {
        JobScheduler js = c.getSystemService(JobScheduler.class);
        boolean scheduled = js.getPendingJob(ID) != null;
        if (scheduled == enabled) return;
        if (!enabled) { js.cancel(ID); return; }
        js.schedule(new JobInfo.Builder(ID, new ComponentName(c, WidgetSyncJob.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPeriodic(15 * 60_000L).setPersisted(true).build());
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Override public boolean onStartJob(JobParameters params) {
        String uid = WidgetStore.owner(this);
        if (uid.isEmpty() || !MidnightRefresh.installed(this)) return false;
        MainActivity activity = MainActivity.alive();
        if (activity != null) {
            if (activity.jsReady) activity.web.evaluateJavascript("window.dailyWidgetRefresh?.()", null);
            return false;
        }
        if (TimerStore.pending(this)) return false;
        running = params;
        String token = WidgetStore.epoch(this);
        reader = new WebView(getApplicationContext());
        reader.getSettings().setJavaScriptEnabled(true);
        reader.getSettings().setDomStorageEnabled(true);
        reader.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return true; }
        });
        reader.addJavascriptInterface(new Object() {
            @JavascriptInterface public String account() { return uid; }
            @JavascriptInterface public void publish(String data, String timer) {
                main.post(() -> {
                    if (running != params || MainActivity.alive() != null || TimerStore.pending(WidgetSyncJob.this)
                            || !token.equals(WidgetStore.epoch(WidgetSyncJob.this))) return;
                    WidgetStore.save(WidgetSyncJob.this, data);
                    TimerState t = TimerState.parse(timer);
                    if (!TimerStore.isRinging(WidgetSyncJob.this)) {
                        TimerStore.save(WidgetSyncJob.this, t);
                        TimerNotifier.sync(WidgetSyncJob.this, t, false);
                        AlarmScheduler.sync(WidgetSyncJob.this, t);
                    }
                    WidgetActionReceiver.refresh(WidgetSyncJob.this);
                });
            }
            @JavascriptInterface public void finish() { main.post(() -> complete(params)); }
        }, "DailyWidgetReader");
        main.postDelayed(() -> complete(params), 25000);
        reader.loadUrl(MainActivity.BASE);
        return true;
    }

    private void complete(JobParameters p) {
        if (running == p) { closeReader(); jobFinished(p, false); }
    }
    private void closeReader() {
        running = null;
        main.removeCallbacksAndMessages(null);
        if (reader != null) { reader.stopLoading(); reader.destroy(); reader = null; }
    }
    @Override public boolean onStopJob(JobParameters p) { closeReader(); return false; }
    @Override public void onDestroy() { closeReader(); super.onDestroy(); }
}

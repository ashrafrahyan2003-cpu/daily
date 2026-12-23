package com.ashra.daily;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlarmManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Message;
import android.provider.Settings;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.File;
import java.io.FileOutputStream;

/**
 * Thin shell: a WebView showing the live Daily site, plus the "DailyNative"
 * JavascriptInterface the page uses to mirror timer state into the lock-screen
 * notification. All timer logic and data stay in the web app.
 */
public class MainActivity extends Activity {
    static final String BASE = "https://ashrafrahyan2003-cpu.github.io/daily/";
    static MainActivity alive;
    static volatile boolean foreground;

    WebView web;
    volatile boolean jsReady;

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        alive = this;
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
        web = new WebView(this);
        web.setBackgroundColor(0xFF1C1D20);
        WebSettings ws = web.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setMediaPlaybackRequiresUserGesture(false);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if ("ashrafrahyan2003-cpu.github.io".equals(u.getHost())) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) {}
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onCreateWindow(WebView view, boolean dialog, boolean userGesture, Message resultMsg) {
                // window.open (e.g. Drive originals) goes to the real browser
                WebView tmp = new WebView(view.getContext());
                tmp.setWebViewClient(new WebViewClient() {
                    @Override
                    public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                        try { startActivity(new Intent(Intent.ACTION_VIEW, r.getUrl())); } catch (Exception ignored) {}
                        return true;
                    }
                });
                ((WebView.WebViewTransport) resultMsg.obj).setWebView(tmp);
                resultMsg.sendToTarget();
                return true;
            }
        });
        web.addJavascriptInterface(new Bridge(), "DailyNative");
        setContentView(web);
        web.loadUrl(urlFor(getIntent()));
    }

    private String urlFor(Intent i) {
        if (BuildConfig.DEBUG && i != null && i.getStringExtra("url") != null) return i.getStringExtra("url");
        String act = i == null ? null : i.getStringExtra("timerAction");
        if (act == null) return BASE;
        if (act.equals("open")) return BASE + "?tab=focus";
        return BASE + "?tab=focus&timerAction=" + Uri.encode(act);
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        String act = i == null ? null : i.getStringExtra("timerAction");
        if (act == null) return;
        if (!deliverAction(act)) TimerStore.enqueue(this, act);
    }

    /** Delivers a lock-screen action to the live page. Returns false when the page is not ready. */
    boolean deliverAction(String act) {
        if (web == null || !jsReady) return false;
        web.evaluateJavascript("window.dailyNativeAction&&window.dailyNativeAction('" + act + "')", null);
        return true;
    }

    void applyTimerJson(String json) {
        jsReady = true;
        TimerState s = TimerState.parse(json);
        if (TimerStore.isRinging(this)) {
            AlarmRing.stop();
            TimerStore.setRinging(this, false);
        }
        TimerStore.save(this, s);
        TimerNotifier.sync(this, s, false);
        AlarmScheduler.sync(this, s);
        if (s != null) requestNeededPermissions();
    }

    private void requestNeededPermissions() {
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 1);
        }
        if (!AlarmScheduler.canExact(this) && !TimerStore.askedExact(this)) {
            TimerStore.setAskedExact(this);
            try {
                startActivity(new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM));
            } catch (Exception ignored) {}
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        foreground = true;
    }

    @Override
    protected void onPause() {
        foreground = false;
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        if (alive == this) alive = null;
        if (web != null) web.destroy();
        super.onDestroy();
    }

    public class Bridge {
        @JavascriptInterface
        public void onTimer(String json) {
            runOnUiThread(() -> applyTimerJson(json));
        }

        /** Queued lock-screen actions collected while the app was dead; drained on startup. */
        @JavascriptInterface
        public String drainActions() {
            return TimerStore.drain(MainActivity.this);
        }

        /** Writes an export to cache and opens the system share sheet. Returns false on failure. */
        @JavascriptInterface
        public boolean shareFile(String name, String base64, String mime) {
            try {
                String safe = name == null || name.isEmpty() ? "daily-export"
                        : name.replaceAll("[^A-Za-z0-9._-]", "_");
                byte[] data = Base64.decode(base64, Base64.DEFAULT);
                File dir = ShareProvider.dir(MainActivity.this);
                if (!dir.exists() && !dir.mkdirs()) return false;
                File f = new File(dir, safe);
                FileOutputStream out = new FileOutputStream(f);
                out.write(data);
                out.close();
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType(mime == null || mime.isEmpty() ? "application/octet-stream" : mime);
                send.putExtra(Intent.EXTRA_STREAM, ShareProvider.uriFor(safe));
                send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                Intent chooser = Intent.createChooser(send, safe);
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                runOnUiThread(() -> startActivity(chooser));
                return true;
            } catch (Exception e) {
                return false;
            }
        }
    }
}

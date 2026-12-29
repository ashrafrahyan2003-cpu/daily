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
import android.widget.Toast;
import android.widget.FrameLayout;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.graphics.Insets;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/**
 * Thin shell: a WebView showing the live Daily site, plus the "DailyNative"
 * JavascriptInterface the page uses to mirror timer state into the lock-screen
 * notification. All timer logic and data stay in the web app.
 */
public class MainActivity extends Activity {
    static final String BASE = "https://ashrafrahyan2003-cpu.github.io/daily/";
    private static java.lang.ref.WeakReference<MainActivity> current = new java.lang.ref.WeakReference<>(null);
    static MainActivity alive() { return current.get(); }
    private volatile Intent pendingNavigation;
    private boolean pageReady;
    static volatile boolean foreground;

    WebView web;
    private final MemoryPicker picker = new MemoryPicker(this);
    private final DriveAccess drive = new DriveAccess(this);
    volatile boolean jsReady;

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        current = new java.lang.ref.WeakReference<>(this);
        pendingNavigation = getIntent();
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
        web = new WebView(this);
        web.setBackgroundColor(0xFF000000);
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
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                             FileChooserParams params) {
                return picker.show(view, callback, params);
            }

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
        drive.attach(web);
        // Keep the entire web surface, including dialogs and fixed toolbars,
        // within the usable area in edge-to-edge mode.
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(0xFF000000);
        root.addView(web);
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            Insets safe = insets.getInsets(WindowInsetsCompat.Type.systemBars()
                    | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
            v.setPadding(safe.left, safe.top, safe.right, safe.bottom);
            return WindowInsetsCompat.CONSUMED;
        });
        setContentView(root);
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::handleBack);
        }
        ViewCompat.requestApplyInsets(root);
        web.loadUrl(urlFor(getIntent()));
    }

    private String urlFor(Intent i) {
        String act = i == null ? null : i.getStringExtra("timerAction");
        return "open".equals(act) ? BASE + "?tab=focus" : BASE;
    }

    // Legacy devices use this path. Android 13+ routes gestures to the callback registered above.
    @SuppressLint("GestureBackNavigation")
    @Override public void onBackPressed() { handleBack(); }

    private void handleBack() {
        if (!pageReady) { moveTaskToBack(true); return; }
        web.evaluateJavascript("window.dailyBack?.() === true", result -> {
            if (!"true".equals(result)) moveTaskToBack(true);
        });
    }

    private void navigate() {
        if (!pageReady || pendingNavigation == null) return;
        Intent i = pendingNavigation;
        pendingNavigation = null;
        String tab = i.getStringExtra("tab");
        if (tab == null) return;
        String token = i.getStringExtra("epoch");
        if (token != null && !token.equals(WidgetStore.epoch(this))) return;
        web.evaluateJavascript("window.dailyWidgetOpen?.(" + org.json.JSONObject.quote(tab)
                + "," + org.json.JSONObject.quote(i.getStringExtra("item")) + ")", null);
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        String act = i == null ? null : i.getStringExtra("timerAction");
        if ("open".equals(act)) {
            if (!deliverAction(act)) TimerStore.enqueue(this, act);
        } else {
            pendingNavigation = i;
            navigate();
        }
    }

    /** Delivers a lock-screen action to the live page. Returns false when the page is not ready. */
    boolean deliverAction(String act) {
        return deliverAction(act, System.currentTimeMillis(), 0);
    }

    boolean deliverAction(String act, long timestamp, long first) {
        if (web == null || !jsReady) return false;
        web.evaluateJavascript("window.dailyNativeAction&&window.dailyNativeAction("
                + org.json.JSONObject.quote(act) + "," + timestamp + "," + first + ")", null);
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
        WidgetActionReceiver.refresh(this);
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
        if (alive() == this) current.clear();
        picker.cancel();
        if (web != null) web.destroy();
        super.onDestroy();
    }

    private static final int EXPORT_DOCUMENT = 42;
    private String pendingExport;

    // Use the system picker so backups can go directly to Files or Drive.
    // The exported text never needs to live in a publicly accessible cache.
    private void chooseDestination(String name, String content, String type) {
        if (pendingExport != null) {
            Toast.makeText(this, "Finish the current export first.", Toast.LENGTH_SHORT).show();
            return;
        }
        try {
            pendingExport = content;
            Intent save = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(type)
                    .putExtra(Intent.EXTRA_TITLE, name);
            startActivityForResult(save, EXPORT_DOCUMENT);
        } catch (RuntimeException e) {
            pendingExport = null;
            Toast.makeText(this, "Cannot open the file picker. Try exporting in your browser.", Toast.LENGTH_LONG).show();
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent result) {
        super.onActivityResult(requestCode, resultCode, result);
        if (picker.result(requestCode, resultCode, result)) return;
        if (drive.result(requestCode, resultCode, result)) return;
        if (requestCode != EXPORT_DOCUMENT) return;
        String text = pendingExport;
        pendingExport = null;
        if (resultCode == RESULT_CANCELED) return;
        Uri uri = result == null ? null : result.getData();
        if (resultCode != RESULT_OK || uri == null || text == null) {
            Toast.makeText(this, "Export interrupted. Please export again.", Toast.LENGTH_LONG).show();
            return;
        }
        new Thread(() -> {
            try (OutputStream out = getContentResolver().openOutputStream(uri, "wt")) {
                if (out == null) throw new java.io.IOException();
                out.write(text.getBytes(StandardCharsets.UTF_8));
            } catch (Exception e) {
                runOnUiThread(() -> Toast.makeText(this,
                        "Could not write the file. Check storage or try another folder.", Toast.LENGTH_LONG).show());
                return;
            }
            runOnUiThread(() -> Toast.makeText(this, "Export complete", Toast.LENGTH_SHORT).show());
        }, "DailyExport").start();
    }

    public class Bridge {
        @JavascriptInterface
        public void showNoteKeyboard() {
            runOnUiThread(() -> {
                web.requestFocus();
                web.postDelayed(() -> {
                    if (web.hasWindowFocus()) getSystemService(android.view.inputmethod.InputMethodManager.class)
                            .showSoftInput(web, 0);
                }, 120);
            });
        }

        @JavascriptInterface
        public void leaveWidget() {
            runOnUiThread(() -> {
                getSystemService(android.view.inputmethod.InputMethodManager.class)
                        .hideSoftInputFromWindow(web.getWindowToken(), 0);
                moveTaskToBack(true);
            });
        }

        @JavascriptInterface
        public boolean handlesInsets() { return true; }

        @JavascriptInterface
        public void tick() {
            runOnUiThread(() -> web.performHapticFeedback(android.view.HapticFeedbackConstants.CLOCK_TICK));
        }

        @JavascriptInterface
        public void onTimer(String json) {
            runOnUiThread(() -> applyTimerJson(json));
        }

        /** Queued lock-screen actions collected while the app was dead; drained on startup. */
        @JavascriptInterface
        public String drainActions() {
            return TimerStore.drain(MainActivity.this);
        }

        @JavascriptInterface
        public void setWidgetAccount(String uid) {
            if (uid == null) return;
            WidgetStore.account(MainActivity.this, uid);
            runOnUiThread(() -> {
                if (uid.isEmpty()) { jsReady = false; pageReady = false; pendingNavigation = null; }
                WidgetActionReceiver.refresh(MainActivity.this);
            });
        }

        @JavascriptInterface
        public boolean hasPendingWidgets() {
            Intent nav = pendingNavigation;
            String tab = nav == null ? null : nav.getStringExtra("tab");
            // Stateless shortcuts can open the cached UI while account sync runs.
            return TimerStore.pending(MainActivity.this) ||
                    (tab != null && !"capture".equals(tab) && !"food".equals(tab));
        }

        @JavascriptInterface
        public void pageReady() {
            runOnUiThread(() -> { pageReady = true; navigate(); });
        }

        /** Schedule snapshot for the home-screen widgets; pushed by the web app whenever its data changes. */
        @JavascriptInterface
        public void pushWidgetData(String json) {
            if (json != null) runOnUiThread(() -> {
                if (WidgetStore.save(MainActivity.this, json)) WidgetActionReceiver.refresh(MainActivity.this);
            });
        }

        @JavascriptInterface
        public void saveFile(String name, String text, String type) {
            if (text == null || name == null || !name.matches("daily-[0-9a-z-]+[.](json|txt)")) return;
            String mime = name.endsWith(".json") ? "application/json" : "text/plain";
            runOnUiThread(() -> chooseDestination(name, text, mime));
        }
    }
}

package com.ashra.daily;

import android.app.Activity;
import android.content.Intent;
import android.webkit.WebView;

import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.Scope;

import org.json.JSONObject;
import java.util.Collections;

/** Google authorization stays in Play services. Reply only to the requesting Daily page. */
final class DriveAccess {
    private static final int REQUEST = 53;
    private static final String SCOPE = "https://www.googleapis.com/auth/drive.file";
    private final Activity host;
    private JavaScriptReplyProxy pending;

    DriveAccess(Activity host) { this.host = host; }

    void attach(WebView web) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return;
        WebViewCompat.addWebMessageListener(web, "DailyDrive",
                Collections.singleton("https://ashrafrahyan2003-cpu.github.io"),
                (view, message, origin, mainFrame, reply) -> {
                    if (!mainFrame || view.getUrl() == null || !view.getUrl().startsWith(MainActivity.BASE)
                            || !"authorize".equals(message.getData()) || pending != null) return;
                    pending = reply;
                    AuthorizationRequest request = AuthorizationRequest.builder()
                            .setRequestedScopes(Collections.singletonList(new Scope(SCOPE))).build();
                    Identity.getAuthorizationClient(host).authorize(request)
                            .addOnSuccessListener(this::handle)
                            .addOnFailureListener(error -> finish(null));
                });
    }

    private void handle(AuthorizationResult result) {
        if (host.isDestroyed() || host.isFinishing()) return;
        if (result.hasResolution()) {
            try {
                host.startIntentSenderForResult(result.getPendingIntent().getIntentSender(),
                        REQUEST, null, 0, 0, 0);
            } catch (Exception e) { finish(null); }
        } else {
            finish(result.getGrantedScopes().contains(SCOPE) ? result.getAccessToken() : null);
        }
    }

    boolean result(int code, int status, Intent intent) {
        if (code != REQUEST) return false;
        if (status != Activity.RESULT_OK || intent == null) { finish(null); return true; }
        try {
            handle(Identity.getAuthorizationClient(host).getAuthorizationResultFromIntent(intent));
        } catch (Exception e) { finish(null); }
        return true;
    }

    private void finish(String token) {
        JavaScriptReplyProxy reply = pending;
        pending = null;
        if (reply == null || host.isDestroyed()) return;
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            reply.postMessage(token == null ? "{}" : "{\"token\":" + JSONObject.quote(token) + "}");
        }
    }
}

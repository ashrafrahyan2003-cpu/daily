package com.ashra.daily;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient.FileChooserParams;
import android.webkit.WebView;
import android.widget.Toast;

import androidx.core.content.FileProvider;

import java.io.File;
import java.io.IOException;
import java.util.Arrays;

/** Single photo requests from Memories. Only the chosen image is shared with Daily. */
final class MemoryPicker {
    private static final int PICK = 51, CAMERA = 52;
    private final Activity host;
    private ValueCallback<Uri[]> callback;
    private File capture;
    private Uri output;

    MemoryPicker(Activity host) { this.host = host; }

    boolean show(WebView web, ValueCallback<Uri[]> next, FileChooserParams params) {
        if (web.getUrl() == null || !web.getUrl().startsWith(MainActivity.BASE)
                || params.getMode() != FileChooserParams.MODE_OPEN
                || !Arrays.asList(params.getAcceptTypes()).contains("image/*")) return false;
        if (callback != null) { next.onReceiveValue(null); return true; }
        callback = next;
        new AlertDialog.Builder(host)
                .setTitle("Add a photo")
                .setItems(new String[]{"Choose from gallery", "Take a photo", "Browse files"},
                        (dialog, index) -> launch(index))
                .setOnCancelListener(dialog -> cancel())
                .setNegativeButton("Cancel", (dialog, which) -> cancel()).show();
        return true;
    }

    private void launch(int index) {
        try {
            if (index == 1) {
                File dir = new File(host.getCacheDir(), "memory-camera");
                if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException();
                // Only discard previous temporary camera files, never gallery items.
                File[] old = dir.listFiles();
                if (old != null) for (File f : old) {
                    if (f.lastModified() < System.currentTimeMillis() - 86400000L) f.delete();
                }
                capture = File.createTempFile("photo-", ".jpg", dir);
                output = FileProvider.getUriForFile(host, host.getPackageName()+".camera", capture);
                Intent intent = new Intent(MediaStore.ACTION_IMAGE_CAPTURE)
                        .putExtra(MediaStore.EXTRA_OUTPUT, output)
                        .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                intent.setClipData(ClipData.newRawUri("photo", output));
                host.startActivityForResult(intent, CAMERA);
            } else if (index == 0 && Build.VERSION.SDK_INT >= 33) {
                host.startActivityForResult(new Intent(MediaStore.ACTION_PICK_IMAGES).setType("image/*"), PICK);
            } else {
                host.startActivityForResult(new Intent(index == 0 ? Intent.ACTION_GET_CONTENT : Intent.ACTION_OPEN_DOCUMENT)
                        .addCategory(Intent.CATEGORY_OPENABLE).setType("image/*"), PICK);
            }
        } catch (Exception e) {
            fail("Could not open that option. Try Browse files.");
        }
    }

    boolean result(int code, int result, Intent data) {
        if (code != PICK && code != CAMERA) return false;
        if (callback == null) return true;
        if (result != Activity.RESULT_OK) { cancel(); return true; }
        try {
            Uri uri = code == CAMERA ? output : data == null ? null : data.getData();
            if (uri == null || !"content".equals(uri.getScheme())
                    || (code == CAMERA && (capture == null || capture.length() == 0))
                    || (code == PICK && (host.getPackageName()+".camera").equals(uri.getAuthority()))) {
                fail("No photo received. Choose another image.");
                return true;
            }
            String mime = host.getContentResolver().getType(uri);
            if (mime == null || !mime.startsWith("image/")) {
                fail("Select a photo from your gallery.");
                return true;
            }
            finish(uri);
        } catch (RuntimeException e) { fail("Daily could not read this photo. Try another image."); }
        return true;
    }

    void cancel() { finish(null); }
    private void fail(String message) {
        cancel();
        Toast.makeText(host, message, Toast.LENGTH_LONG).show();
    }
    private void finish(Uri uri) {
        ValueCallback<Uri[]> current = callback;
        callback = null;
        if (output != null) host.revokeUriPermission(output,
                Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        if (uri == null && capture != null) capture.delete();
        capture = null;
        output = null;
        if (current != null) current.onReceiveValue(uri == null ? null : new Uri[]{uri});
    }
}

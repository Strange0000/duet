package in.sumitjaiswal.duet;

import android.Manifest;
import android.app.NotificationManager;
import android.content.Context;
import android.net.Uri;
import android.provider.Settings;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.os.Build;
import android.view.HapticFeedbackConstants;
import android.webkit.JavascriptInterface;
import androidx.core.content.ContextCompat;
import androidx.core.content.pm.PackageInfoCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONObject;

/**
 * Lightweight JavaScript bridge exposed to the Duet WebView as window.DuetNative.
 * Avoids extra Capacitor plugin overhead while exposing key Android capabilities:
 * dynamic system bar colors, foreground media service, haptics, native share,
 * runtime BT/notification permissions, and installed APK version metadata.
 */
public class DuetNativeBridge {
    private final MainActivity activity;

    public DuetNativeBridge(MainActivity activity) {
        this.activity = activity;
    }

    @JavascriptInterface
    public void setSystemBarAppearance(boolean isLight) {
        activity.runOnUiThread(() -> {
            WindowInsetsControllerCompat controller = new WindowInsetsControllerCompat(
                    activity.getWindow(),
                    activity.getWindow().getDecorView()
            );
            controller.setAppearanceLightStatusBars(isLight);
            controller.setAppearanceLightNavigationBars(isLight);
        });
    }

    @JavascriptInterface
    public void startMediaSession(String title, String artist, boolean isPlaying, boolean hasMic, boolean canControl, boolean canStep, boolean hasVideo) {
        activity.setPipState(isPlaying, canControl, canStep, hasVideo);
        Intent intent = new Intent(activity, DuetMediaService.class);
        intent.setAction(DuetMediaService.ACTION_UPDATE);
        intent.putExtra(DuetMediaService.EXTRA_TITLE, title != null ? title : "Duet");
        intent.putExtra(DuetMediaService.EXTRA_ARTIST, artist != null ? artist : "Listening together");
        intent.putExtra(DuetMediaService.EXTRA_PLAYING, isPlaying);
        intent.putExtra(DuetMediaService.EXTRA_HAS_MIC, hasMic);
        intent.putExtra(DuetMediaService.EXTRA_CAN_CONTROL, canControl);
        intent.putExtra(DuetMediaService.EXTRA_CAN_STEP, canStep);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                ContextCompat.startForegroundService(activity, intent);
            } else {
                activity.startService(intent);
            }
        } catch (Exception ignored) {
            // Android 12+ may restrict starting a foreground service from background.
        }
    }


    /** Rich media notification: artwork, room/host, progress, control rules. */
    @JavascriptInterface
    public void startMediaSessionRich(String json) {
        try {
            JSONObject data = new JSONObject(json != null ? json : "{}");
            boolean isPlaying = data.optBoolean("isPlaying", false);
            boolean canControl = data.optBoolean("canControl", false);
            boolean canStep = data.optBoolean("canStep", false);
            activity.setPipState(isPlaying, canControl, canStep, data.optBoolean("hasVideo", false));
            Intent intent = new Intent(activity, DuetMediaService.class);
            intent.setAction(DuetMediaService.ACTION_UPDATE);
            intent.putExtra(DuetMediaService.EXTRA_TITLE, data.optString("title", "Duet"));
            intent.putExtra(DuetMediaService.EXTRA_ARTIST, data.optString("artist", "Listening together"));
            intent.putExtra(DuetMediaService.EXTRA_PLAYING, isPlaying);
            intent.putExtra(DuetMediaService.EXTRA_HAS_MIC, data.optBoolean("hasMic", false));
            intent.putExtra(DuetMediaService.EXTRA_ARTWORK, data.optString("artwork", ""));
            intent.putExtra(DuetMediaService.EXTRA_ROOM, data.optString("roomCode", ""));
            intent.putExtra(DuetMediaService.EXTRA_HOST, data.optString("hostName", ""));
            intent.putExtra(DuetMediaService.EXTRA_POSITION_MS, data.optLong("positionMs", 0));
            intent.putExtra(DuetMediaService.EXTRA_DURATION_MS, data.optLong("durationMs", 0));
            intent.putExtra(DuetMediaService.EXTRA_CAN_CONTROL, canControl);
            intent.putExtra(DuetMediaService.EXTRA_CAN_STEP, canStep);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                ContextCompat.startForegroundService(activity, intent);
            } else {
                activity.startService(intent);
            }
        } catch (Exception ignored) {
            // Background FGS restrictions / malformed payload.
        }
    }

    @JavascriptInterface
    public void showNotification(String payloadJson) {
        DuetNotifications.show(activity, payloadJson);
    }

    /** Update alert in the Android notification bar; tap opens APK install. */
    @JavascriptInterface
    public void showUpdateNotification(String version, String downloadUrl) {
        DuetNotifications.showUpdate(activity, version, downloadUrl);
    }

    /** Test trigger: run the background update check right now. */
    @JavascriptInterface
    public void checkUpdateNow() {
        DuetUpdateWorker.checkNow(activity);
    }

    @JavascriptInterface
    public void cancelNotification(int id) {
        DuetNotifications.cancel(activity, id);
    }

    /** Play the signature Duet chime (Notification Settings test). */
    @JavascriptInterface
    public void playNotificationSound() {
        activity.runOnUiThread(() -> {
            try {
                android.media.MediaPlayer player = android.media.MediaPlayer.create(
                        activity, R.raw.duet_chime);
                if (player == null) return;
                player.setOnCompletionListener(android.media.MediaPlayer::release);
                player.setOnErrorListener((mp, what, extra) -> {
                    mp.release();
                    return true;
                });
                player.start();
            } catch (Exception ignored) {
                // Test sound is best-effort.
            }
        });
    }

    /** Mirror JS notification toggles natively for killed-app FCM pushes. */
    @JavascriptInterface
    public void setNotificationPrefs(String prefsJson) {
        DuetNotifications.setNotificationPrefs(activity, prefsJson);
    }

    /**
     * Current FCM registration identifier (Firebase Installation ID), or ""
     * before Firebase is configured. Also nudges FCM to (re)register; the
     * fresh ID arrives via the duet:native-push-token JS event.
     */
    @JavascriptInterface
    public String getPushToken() {
        DuetPush.requestRegistration(activity);
        return DuetPush.getFid(activity);
    }

    @JavascriptInterface
    public void requestPushRegistration() {
        DuetPush.requestRegistration(activity);
    }

    /** Queued lock-screen/bar actions for JS; clears the queue. */
    @JavascriptInterface
    public String drainPendingNotificationActions() {
        return DuetNotifications.drainActions(activity);
    }

    @JavascriptInterface
    public String notificationPermissionState() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return "granted";
        boolean granted = ContextCompat.checkSelfPermission(
                activity, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
        return granted ? "granted" : "denied";
    }

    @JavascriptInterface
    public void openNotificationSettings() {
        activity.runOnUiThread(() -> {
            try {
                Intent intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                intent.putExtra(Settings.EXTRA_APP_PACKAGE, activity.getPackageName());
                activity.startActivity(intent);
            } catch (Exception ignored) {
                try {
                    Intent fallback = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            Uri.parse("package:" + activity.getPackageName()));
                    activity.startActivity(fallback);
                } catch (Exception ignoredAgain) {}
            }
        });
    }

    @JavascriptInterface
    public void requestNotificationPermission() {
        activity.runOnUiThread(() -> {
            DuetNotifications.ensureChannels(activity);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                    && ContextCompat.checkSelfPermission(activity, Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED) {
                activity.requestPermissions(
                        new String[]{Manifest.permission.POST_NOTIFICATIONS},
                        MainActivity.REQ_MEDIA_PERMISSIONS);
            }
        });
    }

    @JavascriptInterface
    public void stopMediaSession() {
        activity.setPipEligible(false);
        Intent intent = new Intent(activity, DuetMediaService.class);
        intent.setAction(DuetMediaService.ACTION_STOP);
        try {
            activity.startService(intent);
        } catch (Exception ignored) {
            // Service may already be stopped.
        }
    }

    @JavascriptInterface
    public void hapticTap() {
        activity.runOnUiThread(() ->
                activity.getWindow().getDecorView().performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
        );
    }

    @JavascriptInterface
    public void shareText(String title, String text, String url) {
        activity.runOnUiThread(() -> {
            StringBuilder body = new StringBuilder();
            if (text != null && !text.isEmpty()) body.append(text);
            if (url != null && !url.isEmpty()) {
                if (body.length() > 0) body.append("\n");
                body.append(url);
            }
            Intent sendIntent = new Intent(Intent.ACTION_SEND);
            sendIntent.setType("text/plain");
            if (title != null && !title.isEmpty()) {
                sendIntent.putExtra(Intent.EXTRA_SUBJECT, title);
            }
            sendIntent.putExtra(Intent.EXTRA_TEXT, body.toString());
            Intent chooser = Intent.createChooser(sendIntent, title != null ? title : "Share");
            try {
                activity.startActivity(chooser);
            } catch (Exception ignored) {
                // No activity available to receive text share intents.
            }
        });
    }

    /** Share a base64 PNG data URL (e.g. invite QR) via FileProvider + Android share sheet. */
    @JavascriptInterface
    public boolean shareImageDataUrl(String dataUrl, String filename, String title, String text) {
        if (dataUrl == null || !dataUrl.startsWith("data:image/png;base64,")) return false;
        String base64 = dataUrl.substring("data:image/png;base64,".length());
        if (base64.isEmpty() || base64.length() > 2_000_000) return false;
        String safeName = (filename == null ? "duet-qr.png" : filename)
                .replaceAll("[^A-Za-z0-9._-]", "_");
        if (!safeName.endsWith(".png")) safeName = safeName + ".png";
        final String finalName = safeName;
        try {
            byte[] bytes = android.util.Base64.decode(base64, android.util.Base64.DEFAULT);
            java.io.File dir = new java.io.File(activity.getCacheDir(), "shared_qr");
            if (!dir.exists() && !dir.mkdirs()) return false;
            java.io.File[] existing = dir.listFiles();
            if (existing != null) {
                for (java.io.File old : existing) {
                    if (old.isFile()) old.delete();
                }
            }
            java.io.File out = new java.io.File(dir, finalName);
            try (java.io.FileOutputStream fos = new java.io.FileOutputStream(out)) {
                fos.write(bytes);
                fos.flush();
            }
            Uri uri = androidx.core.content.FileProvider.getUriForFile(
                    activity, activity.getPackageName() + ".fileprovider", out);
            activity.runOnUiThread(() -> {
                Intent sendIntent = new Intent(Intent.ACTION_SEND);
                sendIntent.setType("image/png");
                sendIntent.putExtra(Intent.EXTRA_STREAM, uri);
                if (title != null && !title.isEmpty()) {
                    sendIntent.putExtra(Intent.EXTRA_SUBJECT, title);
                }
                if (text != null && !text.isEmpty()) {
                    sendIntent.putExtra(Intent.EXTRA_TEXT, text);
                }
                sendIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                sendIntent.setClipData(android.content.ClipData.newRawUri("QR invite", uri));
                Intent chooser = Intent.createChooser(sendIntent, title != null ? title : "Share QR code");
                try {
                    activity.startActivity(chooser);
                } catch (Exception ignored) {
                    // No app available to receive PNG share intents.
                }
            });
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    @JavascriptInterface
    public void requestNotificationAndBluetoothPermissions() {
        activity.runOnUiThread(() -> {
            List<String> needed = new ArrayList<>();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                    && ContextCompat.checkSelfPermission(activity, Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.POST_NOTIFICATIONS);
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                    && ContextCompat.checkSelfPermission(activity, Manifest.permission.BLUETOOTH_CONNECT)
                    != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.BLUETOOTH_CONNECT);
            }
            if (!needed.isEmpty()) {
                activity.requestPermissions(needed.toArray(new String[0]), MainActivity.REQ_MEDIA_PERMISSIONS);
            }
        });
    }

    /** Real Android screen share: system consent dialog, then capture. */
    @JavascriptInterface
    public boolean isScreenShareSupported() {
        return true;
    }

    @JavascriptInterface
    public void startScreenShare(boolean dataSaver) {
        activity.requestScreenShare(dataSaver);
    }

    @JavascriptInterface
    public void stopScreenShare() {
        activity.stopScreenShare();
    }

    /** Immersive landscape video stage (no element fullscreen in WebView). */
    @JavascriptInterface
    public void setImmersiveFullscreen(boolean enabled) {
        activity.setImmersiveFullscreen(enabled);
    }

    @JavascriptInterface
    public boolean isPipSupported() {
        return activity.isPipSupported();
    }

    @JavascriptInterface
    public void setPipSourceRect(int left, int top, int right, int bottom) {
        activity.setPipSourceRect(left, top, right, bottom);
    }

    @JavascriptInterface
    public void enterPip() {
        activity.runOnUiThread(activity::enterPipMode);
    }

    // ---- Storage (1.0.31): cache + app data + temp, no downloads/uploads ----

    private static long dirSize(java.io.File dir, java.util.Set<String> skipNames) {
        if (dir == null || !dir.exists()) return 0;
        if (dir.isFile()) return dir.length();
        long total = 0;
        java.io.File[] children = dir.listFiles();
        if (children == null) return 0;
        for (java.io.File child : children) {
            if (skipNames != null && skipNames.contains(child.getName())) continue;
            total += dirSize(child, null);
        }
        return total;
    }

    private java.io.File[] tempDirs() {
        return new java.io.File[]{
                new java.io.File(activity.getCacheDir(), "shared_qr"),
                new java.io.File(activity.getFilesDir(), "temp"),
        };
    }

    /** Real storage bytes for Settings → Storage. Never deletes anything. */
    @JavascriptInterface
    public String getStorageInfo() {
        try {
            java.util.Set<String> tempNames = new java.util.HashSet<>();
            tempNames.add("shared_qr");
            long cache = dirSize(activity.getCacheDir(), tempNames)
                    + dirSize(activity.getExternalCacheDir(), null);
            long temp = 0;
            for (java.io.File dir : tempDirs()) temp += dirSize(dir, null);
            java.util.Set<String> filesSkip = new java.util.HashSet<>();
            filesSkip.add("temp");
            long appData = dirSize(activity.getFilesDir(), filesSkip)
                    + dirSize(new java.io.File(activity.getFilesDir().getParentFile(), "shared_prefs"), null)
                    + dirSize(new java.io.File(activity.getFilesDir().getParentFile(), "databases"), null)
                    + dirSize(new java.io.File(activity.getFilesDir().getParentFile(), "app_webview"), null)
                    + dirSize(activity.getNoBackupFilesDir(), null);
            android.os.StatFs stat = new android.os.StatFs(activity.getFilesDir().getAbsolutePath());
            JSONObject obj = new JSONObject();
            obj.put("cacheBytes", cache);
            obj.put("appDataBytes", appData);
            obj.put("tempBytes", temp);
            obj.put("phoneFreeBytes", stat.getAvailableBytes());
            obj.put("phoneTotalBytes", stat.getTotalBytes());
            return obj.toString();
        } catch (Throwable e) {
            return "{}";
        }
    }

    private static long deleteContents(java.io.File dir, java.util.Set<String> keepNames) {
        if (dir == null || !dir.exists() || !dir.isDirectory()) return 0;
        long freed = 0;
        java.io.File[] children = dir.listFiles();
        if (children == null) return 0;
        for (java.io.File child : children) {
            if (keepNames != null && keepNames.contains(child.getName())) continue;
            freed += deleteRecursive(child);
        }
        return freed;
    }

    private static long deleteRecursive(java.io.File file) {
        if (file == null || !file.exists()) return 0;
        if (file.isDirectory()) {
            long freed = 0;
            java.io.File[] children = file.listFiles();
            if (children != null) {
                for (java.io.File child : children) freed += deleteRecursive(child);
            }
            file.delete();
            return freed;
        }
        long size = file.length();
        return file.delete() ? size : 0;
    }

    /** User-tapped Clear cache: cache dirs only, login/app data untouched. */
    @JavascriptInterface
    public String clearAppCache() {
        try {
            java.util.Set<String> keep = new java.util.HashSet<>();
            keep.add("shared_qr"); // temp has its own Clear button
            long freed = deleteContents(activity.getCacheDir(), keep)
                    + deleteContents(activity.getExternalCacheDir(), null);
            activity.runOnUiThread(() -> {
                try {
                    android.webkit.WebView webView = activity.getBridge() != null
                            ? activity.getBridge().getWebView() : null;
                    if (webView != null) webView.clearCache(true);
                } catch (Throwable ignored) {}
            });
            JSONObject obj = new JSONObject();
            obj.put("freedBytes", freed);
            return obj.toString();
        } catch (Throwable e) {
            return "{}";
        }
    }

    /** User-tapped Clear temp: only the known temp dirs. */
    @JavascriptInterface
    public String clearTempFiles() {
        try {
            long freed = 0;
            for (java.io.File dir : tempDirs()) freed += deleteContents(dir, null);
            JSONObject obj = new JSONObject();
            obj.put("freedBytes", freed);
            return obj.toString();
        } catch (Throwable e) {
            return "{}";
        }
    }

    @JavascriptInterface
    public String getAppInfo() {
        try {
            PackageInfo info = activity.getPackageManager().getPackageInfo(activity.getPackageName(), 0);
            JSONObject obj = new JSONObject();
            obj.put("platform", "android");
            obj.put("versionName", info.versionName != null ? info.versionName : "0.4.0");
            obj.put("versionCode", PackageInfoCompat.getLongVersionCode(info));
            obj.put("sdkInt", Build.VERSION.SDK_INT);
            return obj.toString();
        } catch (Exception e) {
            return "{\"platform\":\"android\"}";
        }
    }
}

package in.sumitjaiswal.duet;

import android.Manifest;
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
            activity.startActivity(chooser);
        });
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

package in.sumitjaiswal.duet;

import android.app.PendingIntent;
import android.app.PictureInPictureParams;
import android.app.RemoteAction;
import android.graphics.Rect;
import android.graphics.drawable.Icon;
import android.util.Log;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.content.res.Configuration;
import android.media.AudioManager;
import android.media.projection.MediaProjectionConfig;
import android.net.Uri;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Bundle;
import android.util.Rational;
import android.view.View;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import java.lang.ref.WeakReference;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends BridgeActivity {
    public static final int REQ_MEDIA_PERMISSIONS = 4202;
    public static final int REQ_SCREEN_SHARE = 4203;
    public static final int REQ_NOTIFICATION_PERMISSION = 4204;
    private boolean pendingScreenShareDataSaver = false;
    // Batch B: JS cancelled (room leave/unmount) while the system
    // consent dialog was open — a late Allow must not start capture
    // nobody owns (orphaned MediaProjection + notification).
    private volatile boolean screenShareCancelled = false;

    private static WeakReference<MainActivity> activeInstance = new WeakReference<>(null);
    private boolean noisyReceiverRegistered = false;
    private volatile boolean pipEligible = false;
    private volatile boolean pipPlaying = false;
    private boolean pipCanControl = false;
    private boolean pipCanStep = false;
    private boolean pipHasVideo = false;
    private Rect pipSourceRect = null;
    private boolean pipReceiverRegistered = false;
    private boolean screenShareActive = false;
    static final String ACTION_PIP_CONTROL = "in.sumitjaiswal.duet.PIP_CONTROL";
    static final String EXTRA_PIP_ACTION = "pip_action";

    // NOTE (1.0.6): MainActivity deliberately does NOT request audio
    // focus. The audible stream lives in the Chromium WebView (YouTube
    // iframe / <audio>), and Chromium requests focus for itself when
    // playback starts. A second native AUDIOFOCUS_GAIN request held
    // from onCreate made Android deliver AUDIOFOCUS_LOSS to this
    // activity the moment the song started — the app stole focus from
    // itself, JS muted the player ("Audio interrupted" toast) and the
    // phone went silent. Requesting after play starts would be worse:
    // it would steal from Chromium and pause the video. Chromium owns
    // focus for calls/other apps; the noisy receiver below still
    // covers headphone disconnect, and JS keeps a self-steal guard.
    private final BroadcastReceiver becomingNoisyReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(intent.getAction())) {
                emitJsEvent("duet:native-audio-focus", "{\"state\":\"noisy\"}");
            }
        }
    };

    /** Tell JS queued notification actions are waiting to be drained. */
    public static void pingNotificationActions() {
        MainActivity activity = activeInstance.get();
        if (activity != null) {
            activity.emitJsEvent("duet:native-notification", "{}");
        }
    }

    /** Tell JS the FCM registration id (FID) so it can register it. */
    public static void pingPushToken(String fid) {
        MainActivity activity = activeInstance.get();
        if (activity != null && fid != null) {
            activity.emitJsEvent("duet:native-push-token",
                    "{\"token\":" + org.json.JSONObject.quote(fid) + "}");
        }
    }

    public static void dispatchMediaAction(String action) {
        MainActivity activity = activeInstance.get();
        if (activity != null && action != null) {
            activity.emitJsEvent("duet:native-media-action", "{\"action\":\"" + action + "\"}");
        }
    }

    /** Screen-share state for JS: started / denied / stopped / error. */
    public static void dispatchScreenShareEvent(String state, String extraJson) {
        MainActivity activity = activeInstance.get();
        if (activity != null && state != null) {
            if ("stopped".equals(state) || "error".equals(state) || "denied".equals(state)) {
                activity.runOnUiThread(() -> {
                    activity.screenShareActive = false;
                    activity.refreshPipParams();
                });
            }
            String detail = "{\"state\":\"" + state + "\""
                    + (extraJson != null && !extraJson.isEmpty() ? "," + extraJson : "") + "}";
            activity.emitJsEvent("duet:native-screen-share", detail);
        }
    }

    /** One captured JPEG frame (base64) for the JS canvas track. */
    public static void emitScreenFrame(String base64Jpeg) {
        MainActivity activity = activeInstance.get();
        if (activity == null || base64Jpeg == null) return;
        activity.runOnUiThread(() -> {
            if (activity.getBridge() == null || activity.getBridge().getWebView() == null) return;
            // Base64 alphabet has no quote/backslash, safe to inline.
            activity.getBridge().getWebView().evaluateJavascript(
                    "window.__duetScreenFrame&&window.__duetScreenFrame('" + base64Jpeg + "');",
                    null);
        });
    }

    /**
     * Show the system screen-capture consent dialog (every session).
     * The result starts DuetScreenShareService, which owns capture.
     */
    public void requestScreenShare(boolean dataSaver) {
        runOnUiThread(() -> {
            try {
                screenShareCancelled = false;
                pendingScreenShareDataSaver = dataSaver;
                MediaProjectionManager manager =
                        (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);
                Intent consent;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                    // Android 14+: let the user choose whole screen or
                    // a single app; default config would force one app.
                    consent = manager.createScreenCaptureIntent(
                            MediaProjectionConfig.createConfigForUserChoice());
                } else {
                    consent = manager.createScreenCaptureIntent();
                }
                startActivityForResult(consent, REQ_SCREEN_SHARE);
            } catch (Exception e) {
                dispatchScreenShareEvent("error",
                        "\"message\":\"Screen share is not available on this phone.\"");
            }
        });
    }

    public void stopScreenShare() {
        screenShareCancelled = true;
        screenShareActive = false;
        refreshPipParams();
        Intent intent = new Intent(this, DuetScreenShareService.class);
        intent.setAction(DuetScreenShareService.ACTION_STOP);
        try {
            startService(intent);
        } catch (Exception ignored) {
            // Service may already be stopped.
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != REQ_SCREEN_SHARE) return;
        if (resultCode != RESULT_OK || data == null) {
            dispatchScreenShareEvent("denied", "");
            return;
        }
        if (screenShareCancelled) {
            dispatchScreenShareEvent("stopped", "\"reason\":\"cancelled\"");
            return;
        }
        Intent intent = new Intent(this, DuetScreenShareService.class);
        intent.setAction(DuetScreenShareService.ACTION_START);
        intent.putExtra(DuetScreenShareService.EXTRA_RESULT_CODE, resultCode);
        intent.putExtra(DuetScreenShareService.EXTRA_RESULT_DATA, data);
        intent.putExtra(DuetScreenShareService.EXTRA_DATA_SAVER, pendingScreenShareDataSaver);
        try {
            ContextCompat.startForegroundService(this, intent);
            // While sharing, auto-PiP must not shrink the captured
            // activity into a PiP window (breaks the shared view).
            screenShareActive = true;
            refreshPipParams();
        } catch (Exception e) {
            screenShareActive = false;
            dispatchScreenShareEvent("error",
                    "\"message\":\"Screen share could not start on this phone.\"");
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions,
                                           int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != REQ_NOTIFICATION_PERMISSION
                && requestCode != REQ_MEDIA_PERMISSIONS) return;
        for (int i = 0; i < permissions.length; i++) {
            if (android.Manifest.permission.POST_NOTIFICATIONS.equals(permissions[i])
                    && i < grantResults.length
                    && grantResults[i] == PackageManager.PERMISSION_GRANTED) {
                // Permission just granted: re-run the update check now
                // instead of waiting for the 6-hour worker, so an update
                // found while permission was missing still alerts.
                try {
                    DuetUpdateWorker.checkNow(this);
                } catch (Throwable ignored) {
                }
                return;
            }
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        activeInstance = new WeakReference<>(this);
        // 1.0.30 startup hardening: everything below super.onCreate is
        // non-essential decoration/wiring. Each step is Throwable-guarded
        // so no single failure can close the app on launch (the 1.0.24+
        // instant-close). The WebView from super.onCreate is the app.
        try {
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
        } catch (Throwable ignored) {
        }
        try {
            EdgeToEdge.enable(this);
        } catch (Throwable ignored) {
        }

        try {
            if (getBridge() != null && getBridge().getWebView() != null) {
                WebView webView = getBridge().getWebView();
                webView.addJavascriptInterface(new DuetNativeBridge(this), "DuetNative");
                // Plum, not black, behind the WebView during PiP/fullscreen
                // transitions (PiP-return showed a black screen in 1.0.5).
                webView.setBackgroundColor(Color.parseColor("#17101f"));
            }
            getWindow().getDecorView().setBackgroundColor(Color.parseColor("#0f0d13"));
            WindowInsetsControllerCompat barController = new WindowInsetsControllerCompat(
                    getWindow(),
                    getWindow().getDecorView()
            );
            barController.setAppearanceLightStatusBars(false);
            barController.setAppearanceLightNavigationBars(false);
        } catch (Throwable ignored) {
        }

        // Apply safe-area system bar insets only. Do NOT pad for the IME:
        // windowSoftInputMode=adjustResize already shrinks the WebView when
        // the keyboard opens, so adding ime.bottom again double-counted the
        // keyboard height and exposed a black band above the keyboard.
        View content = null;
        try {
            content = findViewById(android.R.id.content);
        } catch (Throwable ignored) {
        }
        if (content != null) {
          try {
            ViewCompat.setOnApplyWindowInsetsListener(content, (view, windowInsets) -> {
                Insets bars = windowInsets.getInsets(
                        WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                if (isInPictureInPictureMode()) {
                    view.setPadding(0, 0, 0, 0);
                } else {
                    view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                }
                return new WindowInsetsCompat.Builder(windowInsets)
                        .setInsets(
                                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout(),
                                Insets.NONE)
                        .build();
            });
          } catch (Throwable ignored) {
          }
        }

        try {
            registerNoisyReceiver();
        } catch (Throwable ignored) {
        }
        try {
            registerPipReceiver();
        } catch (Throwable ignored) {
        }
        // Cold start from a long-press shortcut: JS is not listening
        // yet, so routing happens via Capacitor getLaunchUrl +
        // parseAppDeepLink. Nothing to emit here.
        // Create the _v2 chime channels (and delete legacy ids) at
        // launch so Android settings + first notification are correct.
        // 1.0.30: work-runtime removed entirely (its AndroidX Startup
        // auto-init ran before onCreate and closed the app instantly
        // from 1.0.24; activity guards could never catch it). The
        // update check is now AlarmManager + plain thread, still
        // deferred past first frame and Throwable-guarded.
        try {
            DuetNotifications.ensureChannels(this);
        } catch (Throwable ignored) {
        }
        getWindow().getDecorView().postDelayed(() -> {
            try {
                DuetUpdateWorker.schedule(this);
            } catch (Throwable ignored) {
            }
            try {
                if (isFinishing() || isDestroyed()) return;
                if (Build.VERSION.SDK_INT >= 33
                        && ContextCompat.checkSelfPermission(this,
                                android.Manifest.permission.POST_NOTIFICATIONS)
                                != PackageManager.PERMISSION_GRANTED) {
                    // Ask first; the update check runs from
                    // onRequestPermissionsResult if granted, so a
                    // not-yet-granted check can never consume the
                    // one-per-version update notification.
                    requestPermissions(new String[]{
                            android.Manifest.permission.POST_NOTIFICATIONS},
                            REQ_NOTIFICATION_PERMISSION);
                } else {
                    DuetUpdateWorker.checkNow(this);
                }
            } catch (Throwable ignored) {
            }
        }, 1500);
        try {
            handleNotificationIntent(getIntent());
        } catch (Throwable ignored) {
        }
    }

    /**
     * Long-press app-icon shortcut tapped while Duet is already
     * running (singleTask): forward the action to JS, which routes
     * create/join/karaoke (services/nativePlatform.js). super handles
     * Capacitor's appUrlOpen for the same intent; the JS side guards
     * against navigating to the route it is already on, so the two
     * paths cannot double-navigate.
     */
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleNotificationIntent(intent);
        String action = shortcutAction(intent);
        if (action != null) {
            emitJsEvent("duet:native-shortcut",
                    "{\"action\":" + org.json.JSONObject.quote(action) + "}");
        }
    }

    /**
     * Handle notification tap / action button launches delivered directly to
     * MainActivity (avoiding Android 12+ notification trampoline blocks).
     */
    private void handleNotificationIntent(Intent intent) {
        if (intent == null || !intent.hasExtra(DuetNotifications.EXTRA_ACTION_JSON)) return;
        String raw = intent.getStringExtra(DuetNotifications.EXTRA_ACTION_JSON);
        int notifId = intent.getIntExtra("notificationId", -1);
        intent.removeExtra(DuetNotifications.EXTRA_ACTION_JSON);
        intent.removeExtra("notificationId");
        if (notifId >= 0) {
            DuetNotifications.cancel(this, notifId);
        }
        if (raw == null || raw.isEmpty()) return;
        try {
            org.json.JSONObject action = new org.json.JSONObject(raw);
            action.put("at", System.currentTimeMillis());
            DuetNotifications.queueAction(this, action);
        } catch (Exception ignored) {
            // Ignore malformed notification intent payloads.
        }
    }

    /** "create" | "join" | "karaoke" for shortcut intents, else null. */
    static String shortcutAction(Intent intent) {
        if (intent == null) return null;
        Uri data = intent.getData();
        if (data == null
                || !"in.sumitjaiswal.duet".equals(data.getScheme())
                || !"shortcut".equals(data.getHost())) {
            return null;
        }
        String action = data.getLastPathSegment();
        if ("create".equals(action) || "join".equals(action) || "karaoke".equals(action)) {
            return action;
        }
        return null;
    }

    private void registerNoisyReceiver() {
        if (noisyReceiverRegistered) return;
        registerReceiver(becomingNoisyReceiver, new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY));
        noisyReceiverRegistered = true;
    }

    private void emitJsEvent(String eventName, String detailJson) {
        runOnUiThread(() -> {
            if (getBridge() == null || getBridge().getWebView() == null) return;
            String js = "window.dispatchEvent(new CustomEvent('" + eventName + "',{detail:" + detailJson + "}));";
            getBridge().getWebView().evaluateJavascript(js, null);
        });
    }

    /**
     * Native immersive landscape for the video stage (Android WebView
     * has no element fullscreen). The app is portrait-locked (Sumit,
     * 1.0.6), so fullscreen fills the portrait screen: JS pins the
     * stage full-screen in CSS, native hides the system bars and
     * landscape so rotating the phone fills the screen. Exit restores portrait + bars.
     */
    public void setImmersiveFullscreen(boolean enabled) {
        runOnUiThread(() -> {
            try {
                setRequestedOrientation(enabled ? ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE : ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
                WindowInsetsControllerCompat controller = new WindowInsetsControllerCompat(
                        getWindow(), getWindow().getDecorView());
                if (enabled) {
                    controller.setSystemBarsBehavior(
                            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                    controller.hide(WindowInsetsCompat.Type.systemBars());
                } else {
                    controller.show(WindowInsetsCompat.Type.systemBars());
                }
                if (getBridge() != null && getBridge().getWebView() != null) {
                    getBridge().getWebView().requestLayout();
                    getBridge().getWebView().invalidate();
                }
            } catch (Exception ignored) {
                // Rotation/bars are best-effort; CSS stage still fills.
            }
        });
    }

    /**
     * Rotation must never pause/mute/leave: configChanges in the
     * manifest already prevents activity recreation (WebView + player
     * survive), and here we only force a repaint at the new size so
     * the room does not show a stretched/ghosted frame.
     */
    @Override
    public void onConfigurationChanged(android.content.res.Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        if (getBridge() != null && getBridge().getWebView() != null) {
            WebView webView = getBridge().getWebView();
            webView.requestLayout();
            webView.invalidate();
            webView.evaluateJavascript(
                    "requestAnimationFrame(function(){window.dispatchEvent(new Event('resize'));});",
                    null);
        }
    }

    public boolean isPipSupported() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                && getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE);
    }

    public void setPipEligible(boolean eligible) {
        // Bridge calls arrive on the JS bridge thread; PiP params must be
        // set on the UI thread or they can silently fail / go stale.
        runOnUiThread(() -> {
            this.pipEligible = eligible && !screenShareActive;
            if (!eligible) this.pipPlaying = false;
            refreshPipParams();
        });
    }

    /** Sync playback state from JS so PiP shows the right controls/aspect. */
    public void setPipState(boolean playing, boolean canControl, boolean canStep, boolean hasVideo) {
        // Synchronous: Home/app-switch can fire onUserLeaveHint before a
        // posted UI runnable runs, which left auto-PiP disarmed (1.0.12).
        this.pipPlaying = playing;
        this.pipCanControl = canControl;
        this.pipCanStep = canStep;
        this.pipHasVideo = hasVideo;
        this.pipEligible = playing && !screenShareActive;
        runOnUiThread(this::refreshPipParams);
    }

    /** Video/artwork rect (device px) so PiP morphs from the stage. */
    public void setPipSourceRect(int left, int top, int right, int bottom) {
        runOnUiThread(() -> {
            this.pipSourceRect = (right - left >= 40 && bottom - top >= 40)
                    ? new Rect(left, top, right, bottom) : null;
            refreshPipParams();
        });
    }

    private final BroadcastReceiver pipControlReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            String action = intent.getStringExtra(EXTRA_PIP_ACTION);
            if (action != null) {
                emitJsEvent("duet:native-media-action", "{\"action\":\"" + action + "\"}");
            }
        }
    };

    private void registerPipReceiver() {
        if (pipReceiverRegistered) return;
        ContextCompat.registerReceiver(
                this,
                pipControlReceiver,
                new IntentFilter(ACTION_PIP_CONTROL),
                ContextCompat.RECEIVER_NOT_EXPORTED
        );
        pipReceiverRegistered = true;
    }

    private RemoteAction pipAction(int iconRes, String title, String action, int requestCode, boolean enabled) {
        Intent intent = new Intent(ACTION_PIP_CONTROL).setPackage(getPackageName());
        intent.putExtra(EXTRA_PIP_ACTION, action);
        PendingIntent pending = PendingIntent.getBroadcast(
                this, requestCode, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        RemoteAction remote = new RemoteAction(
                Icon.createWithResource(this, iconRes), title, title, pending
        );
        remote.setEnabled(enabled);
        return remote;
    }

    private PictureInPictureParams buildPipParams() {
        PictureInPictureParams.Builder builder = new PictureInPictureParams.Builder()
                // Video/shared screen is 16:9; audio artwork is square.
                .setAspectRatio(pipHasVideo ? new Rational(16, 9) : new Rational(1, 1));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            List<RemoteAction> actions = new ArrayList<>();
            actions.add(pipAction(R.drawable.ic_pip_previous, "Previous", "previous", 1, pipCanStep));
            actions.add(pipPlaying
                    ? pipAction(R.drawable.ic_pip_pause, "Pause", "pause", 2, pipCanControl)
                    : pipAction(R.drawable.ic_pip_play, "Play", "play", 2, pipCanControl));
            actions.add(pipAction(R.drawable.ic_pip_next, "Next", "next", 3, pipCanStep));
            builder.setActions(actions);
        }
        if (pipSourceRect != null) {
            builder.setSourceRectHint(pipSourceRect);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setAutoEnterEnabled(pipEligible && pipPlaying && !screenShareActive);
            builder.setSeamlessResizeEnabled(pipSourceRect != null);
        }
        return builder.build();
    }

    private void refreshPipParams() {
        if (!isPipSupported()) return;
        try {
            setPictureInPictureParams(buildPipParams());
        } catch (Exception e) {
            Log.w("DuetPip", "refreshPipParams failed", e);
        }
    }

    public void enterPipMode() {
        if (!isPipSupported() || isFinishing() || isChangingConfigurations() || isInPictureInPictureMode()) return;
        try {
            enterPictureInPictureMode(buildPipParams());
        } catch (Exception ignored) {
            // Device policy or multi-window state may disallow PiP.
        }
    }

    // Batch B: no PiP from onPause/onTopResumedActivityChanged — those
    // fire for permission/consent dialogs and multi-window focus loss,
    // shrinking the app mid-dialog. Auto-PiP stays on onUserLeaveHint
    // (Home/recents) + setAutoEnterEnabled (Android 12+).

    @Override
    public void onResume() {
        super.onResume();
        refreshPipParams();
    }


    @Override
    protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (pipEligible && pipPlaying && !screenShareActive && isPipSupported() && !isInPictureInPictureMode()) {
            enterPipMode();
        }
    }

    @Override
    public void onPictureInPictureModeChanged(boolean isInPictureInPictureMode, Configuration newConfig) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig);
        // Set the CSS gate directly too: if the event delivery is missed,
        // the full room would render cropped inside the PiP window.
        runOnUiThread(() -> {
            if (getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().evaluateJavascript(
                        "document.documentElement.dataset.androidPip='"
                                + (isInPictureInPictureMode ? "true" : "false") + "';", null);
            }
            if (isInPictureInPictureMode) {
                refreshPipParams();
            } else if (getBridge() != null && getBridge().getWebView() != null) {
                // PiP-return black screen (1.0.5 video): the WebView
                // surface came back unpainted. Force layout + repaint
                // natively and a resize/repaint pass in JS.
                WebView webView = getBridge().getWebView();
                webView.setBackgroundColor(Color.parseColor("#17101f"));
                webView.requestLayout();
                webView.invalidate();
                webView.evaluateJavascript(
                        "requestAnimationFrame(function(){window.dispatchEvent(new Event('resize'));});",
                        null);
            }
        });
        emitJsEvent(
                "duet:native-pip-change",
                "{\"active\":" + (isInPictureInPictureMode ? "true" : "false") + "}"
        );
    }

    @Override
    public void onDestroy() {
        if (noisyReceiverRegistered) {
            try {
                unregisterReceiver(becomingNoisyReceiver);
            } catch (IllegalArgumentException ignored) {
                // Already unregistered.
            }
            noisyReceiverRegistered = false;
        }
        if (pipReceiverRegistered) {
            try {
                unregisterReceiver(pipControlReceiver);
            } catch (IllegalArgumentException ignored) {
                // Already unregistered.
            }
            pipReceiverRegistered = false;
        }
        if (screenShareActive) {
            stopScreenShare();
        }
        if (activeInstance.get() == this) {
            activeInstance.clear();
        }
        super.onDestroy();
    }
}

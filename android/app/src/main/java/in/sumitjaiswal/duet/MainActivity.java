package in.sumitjaiswal.duet;

import android.app.PendingIntent;
import android.app.PictureInPictureParams;
import android.app.RemoteAction;
import android.graphics.drawable.Icon;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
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
import com.getcapacitor.BridgeActivity;
import java.lang.ref.WeakReference;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends BridgeActivity {
    public static final int REQ_MEDIA_PERMISSIONS = 4202;

    private static WeakReference<MainActivity> activeInstance = new WeakReference<>(null);
    private AudioManager audioManager;
    private AudioFocusRequest audioFocusRequest;
    private boolean noisyReceiverRegistered = false;
    private boolean pipEligible = false;
    private boolean pipPlaying = false;
    private boolean pipCanControl = false;
    private boolean pipHasVideo = false;
    private boolean pipReceiverRegistered = false;
    static final String ACTION_PIP_CONTROL = "in.sumitjaiswal.duet.PIP_CONTROL";
    static final String EXTRA_PIP_ACTION = "pip_action";

    private final AudioManager.OnAudioFocusChangeListener focusChangeListener = focusChange -> {
        if (focusChange == AudioManager.AUDIOFOCUS_LOSS
                || focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
            emitJsEvent("duet:native-audio-focus", "{\"state\":\"pause\"}");
        } else if (focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK) {
            emitJsEvent("duet:native-audio-focus", "{\"state\":\"duck\"}");
        } else if (focusChange == AudioManager.AUDIOFOCUS_GAIN) {
            emitJsEvent("duet:native-audio-focus", "{\"state\":\"resume\"}");
        }
    };

    private final BroadcastReceiver becomingNoisyReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(intent.getAction())) {
                emitJsEvent("duet:native-audio-focus", "{\"state\":\"noisy\"}");
            }
        }
    };

    public static void dispatchMediaAction(String action) {
        MainActivity activity = activeInstance.get();
        if (activity != null && action != null) {
            activity.emitJsEvent("duet:native-media-action", "{\"action\":\"" + action + "\"}");
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        activeInstance = new WeakReference<>(this);

        if (getBridge() != null && getBridge().getWebView() != null) {
            WebView webView = getBridge().getWebView();
            webView.addJavascriptInterface(new DuetNativeBridge(this), "DuetNative");
        }

        // Apply safe-area system bar insets only. Do NOT pad for the IME:
        // windowSoftInputMode=adjustResize already shrinks the WebView when
        // the keyboard opens, so adding ime.bottom again double-counted the
        // keyboard height and exposed a black band above the keyboard.
        View content = findViewById(android.R.id.content);
        if (content != null) {
            ViewCompat.setOnApplyWindowInsetsListener(content, (view, windowInsets) -> {
                Insets bars = windowInsets.getInsets(
                        WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsetsCompat.CONSUMED;
            });
        }

        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        requestAudioFocus();
        registerNoisyReceiver();
        registerPipReceiver();
    }

    private void requestAudioFocus() {
        if (audioManager == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            AudioAttributes attrs = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                    .build();
            audioFocusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                    .setAudioAttributes(attrs)
                    .setWillPauseWhenDucked(false)
                    .setOnAudioFocusChangeListener(focusChangeListener)
                    .build();
            audioManager.requestAudioFocus(audioFocusRequest);
        } else {
            audioManager.requestAudioFocus(
                    focusChangeListener,
                    AudioManager.STREAM_MUSIC,
                    AudioManager.AUDIOFOCUS_GAIN
            );
        }
    }

    private void abandonAudioFocus() {
        if (audioManager == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && audioFocusRequest != null) {
            audioManager.abandonAudioFocusRequest(audioFocusRequest);
        } else {
            audioManager.abandonAudioFocus(focusChangeListener);
        }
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

    public boolean isPipSupported() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                && getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE);
    }

    public void setPipEligible(boolean eligible) {
        this.pipEligible = eligible;
        refreshPipParams();
    }

    /** Sync playback state from JS so PiP shows the right controls/aspect. */
    public void setPipState(boolean playing, boolean canControl, boolean hasVideo) {
        this.pipPlaying = playing;
        this.pipCanControl = canControl;
        this.pipHasVideo = hasVideo;
        this.pipEligible = playing;
        refreshPipParams();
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

    private RemoteAction pipAction(int iconRes, String title, String action, int requestCode) {
        Intent intent = new Intent(ACTION_PIP_CONTROL).setPackage(getPackageName());
        intent.putExtra(EXTRA_PIP_ACTION, action);
        PendingIntent pending = PendingIntent.getBroadcast(
                this, requestCode, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        RemoteAction remote = new RemoteAction(
                Icon.createWithResource(this, iconRes), title, title, pending
        );
        remote.setEnabled(pipCanControl);
        return remote;
    }

    private PictureInPictureParams buildPipParams() {
        PictureInPictureParams.Builder builder = new PictureInPictureParams.Builder()
                // Video/shared screen is 16:9; audio artwork is square.
                .setAspectRatio(pipHasVideo ? new Rational(16, 9) : new Rational(1, 1));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            List<RemoteAction> actions = new ArrayList<>();
            actions.add(pipAction(R.drawable.ic_pip_previous, "Previous", "previous", 1));
            actions.add(pipPlaying
                    ? pipAction(R.drawable.ic_pip_pause, "Pause", "pause", 2)
                    : pipAction(R.drawable.ic_pip_play, "Play", "play", 2));
            actions.add(pipAction(R.drawable.ic_pip_next, "Next", "next", 3));
            builder.setActions(actions);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setAutoEnterEnabled(pipEligible);
            builder.setSeamlessResizeEnabled(true);
        }
        return builder.build();
    }

    private void refreshPipParams() {
        if (!isPipSupported()) return;
        try {
            setPictureInPictureParams(buildPipParams());
        } catch (Exception ignored) {
            // Not in a state that accepts PiP params yet.
        }
    }

    public void enterPipMode() {
        if (!isPipSupported()) return;
        try {
            enterPictureInPictureMode(buildPipParams());
        } catch (Exception ignored) {
            // Device policy or multi-window state may disallow PiP.
        }
    }

    @Override
    protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (pipEligible && isPipSupported() && !isInPictureInPictureMode()) {
            enterPipMode();
        }
    }

    @Override
    public void onPictureInPictureModeChanged(boolean isInPictureInPictureMode, Configuration newConfig) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig);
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
        abandonAudioFocus();
        if (activeInstance.get() == this) {
            activeInstance.clear();
        }
        super.onDestroy();
    }
}

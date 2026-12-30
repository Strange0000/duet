package in.sumitjaiswal.duet;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import androidx.core.app.NotificationCompat;

/**
 * Foreground service that keeps synced music playback and LiveKit voice active
 * while the screen is locked or Duet is in the background, with lock-screen
 * Play/Pause and Next notification controls.
 */
public class DuetMediaService extends Service {
    public static final String CHANNEL_ID = "duet_playback";
    public static final int NOTIFICATION_ID = 4201;

    public static final String ACTION_UPDATE = "in.sumitjaiswal.duet.MEDIA_UPDATE";
    public static final String ACTION_STOP = "in.sumitjaiswal.duet.MEDIA_STOP";
    public static final String ACTION_TOGGLE = "in.sumitjaiswal.duet.MEDIA_TOGGLE";
    public static final String ACTION_NEXT = "in.sumitjaiswal.duet.MEDIA_NEXT";
    public static final String ACTION_PREVIOUS = "in.sumitjaiswal.duet.MEDIA_PREVIOUS";

    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_ARTIST = "artist";
    public static final String EXTRA_PLAYING = "playing";
    public static final String EXTRA_HAS_MIC = "hasMic";

    private PowerManager.WakeLock wakeLock;
    private String currentTitle = "Duet";
    private String currentArtist = "Listening together";
    private boolean isPlaying = false;
    private boolean hasMic = false;

    @Override
    public void onCreate() {
        super.onCreate();
        createNotificationChannel();
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        if (pm != null) {
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "duet:playback");
            wakeLock.setReferenceCounted(false);
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) {
            return START_NOT_STICKY;
        }
        String action = intent.getAction();
        if (ACTION_STOP.equals(action)) {
            releaseWakeLock();
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
            return START_NOT_STICKY;
        }
        if (ACTION_TOGGLE.equals(action)) {
            MainActivity.dispatchMediaAction(isPlaying ? "pause" : "play");
            return START_STICKY;
        }
        if (ACTION_PREVIOUS.equals(action)) {
            MainActivity.dispatchMediaAction("previous");
            return START_STICKY;
        }
        if (ACTION_NEXT.equals(action)) {
            MainActivity.dispatchMediaAction("next");
            return START_STICKY;
        }

        if (intent.hasExtra(EXTRA_TITLE)) {
            String t = intent.getStringExtra(EXTRA_TITLE);
            currentTitle = (t != null && !t.isEmpty()) ? t : "Duet";
        }
        if (intent.hasExtra(EXTRA_ARTIST)) {
            String a = intent.getStringExtra(EXTRA_ARTIST);
            currentArtist = (a != null && !a.isEmpty()) ? a : "Listening together";
        }
        isPlaying = intent.getBooleanExtra(EXTRA_PLAYING, isPlaying);
        hasMic = intent.getBooleanExtra(EXTRA_HAS_MIC, hasMic);

        Notification notification = buildNotification();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            int fgsType = ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK;
            if (hasMic && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                fgsType |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
            }
            startForeground(NOTIFICATION_ID, notification, fgsType);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }

        if (isPlaying || hasMic) {
            acquireWakeLock();
        } else {
            releaseWakeLock();
        }
        return START_STICKY;
    }

    private void acquireWakeLock() {
        try {
            if (wakeLock != null && !wakeLock.isHeld()) {
                // Safety ceiling of 6 hours per session segment.
                wakeLock.acquire(6 * 60 * 60 * 1000L);
            }
        } catch (Exception ignored) {
            // Wake lock acquisition is best-effort on restricted OEM ROMs.
        }
    }

    private void releaseWakeLock() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) {
                wakeLock.release();
            }
        } catch (Exception ignored) {
            // Ignore double-release.
        }
    }

    private Notification buildNotification() {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentPending = PendingIntent.getActivity(
                this,
                0,
                openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent toggleIntent = new Intent(this, DuetMediaService.class).setAction(ACTION_TOGGLE);
        PendingIntent togglePending = PendingIntent.getService(
                this,
                1,
                toggleIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent nextIntent = new Intent(this, DuetMediaService.class).setAction(ACTION_NEXT);
        PendingIntent nextPending = PendingIntent.getService(
                this,
                2,
                nextIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent prevIntent = new Intent(this, DuetMediaService.class).setAction(ACTION_PREVIOUS);
        PendingIntent prevPending = PendingIntent.getService(
                this, 3, prevIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        String subtitle = hasMic ? currentArtist + " · Mic on" : currentArtist;

        return new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_notification)
                .setContentTitle(currentTitle)
                .setContentText(subtitle)
                .setContentIntent(contentPending)
                .setOngoing(isPlaying || hasMic)
                .setOnlyAlertOnce(true)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setCategory(NotificationCompat.CATEGORY_TRANSPORT)
                .addAction(0, "Previous", prevPending)
                .addAction(0, isPlaying ? "Pause" : "Play", togglePending)
                .addAction(0, "Next", nextPending)
                .build();
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "Duet playback & voice",
                    NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Keeps synced music playback and voice chat running in the background.");
            channel.setShowBadge(false);
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) {
                manager.createNotificationChannel(channel);
            }
        }
    }

    @Override
    public void onDestroy() {
        releaseWakeLock();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}

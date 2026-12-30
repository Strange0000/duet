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
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.PowerManager;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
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
    public static final String EXTRA_ARTWORK = "artwork";
    public static final String EXTRA_ROOM = "roomCode";
    public static final String EXTRA_HOST = "hostName";
    public static final String EXTRA_POSITION_MS = "positionMs";
    public static final String EXTRA_DURATION_MS = "durationMs";
    public static final String EXTRA_CAN_CONTROL = "canControl";
    public static final String EXTRA_CAN_STEP = "canStep";

    private PowerManager.WakeLock wakeLock;
    private String currentTitle = "Duet";
    private String currentArtist = "Listening together";
    private boolean isPlaying = false;
    private boolean hasMic = false;
    private String artworkUrl = "";
    private Bitmap artworkBitmap = null;
    private String roomCode = "";
    private String hostName = "";
    private long positionMs = 0;
    private long durationMs = 0;
    // Bug #8: notification transport must respect host/DJ control rules.
    private boolean canControl = false;
    private boolean canStep = false;
    private volatile boolean stopped = false;
    private final android.os.Handler mainHandler = new android.os.Handler(android.os.Looper.getMainLooper());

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
            stopped = true;
            releaseWakeLock();
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
            return START_NOT_STICKY;
        }
        // Guard against taps on a stale notification posted before the
        // latest canControl/canStep update (e.g. guest, single-song queue).
        if (ACTION_TOGGLE.equals(action)) {
            if (canControl) MainActivity.dispatchMediaAction(isPlaying ? "pause" : "play");
            return START_STICKY;
        }
        if (ACTION_PREVIOUS.equals(action)) {
            if (canStep) MainActivity.dispatchMediaAction("previous");
            return START_STICKY;
        }
        if (ACTION_NEXT.equals(action)) {
            if (canStep) MainActivity.dispatchMediaAction("next");
            return START_STICKY;
        }

        stopped = false;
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
        if (intent.hasExtra(EXTRA_ARTWORK)) {
            String next = intent.getStringExtra(EXTRA_ARTWORK);
            if (next != null && !next.equals(artworkUrl)) {
                artworkUrl = next;
                artworkBitmap = null;
                loadArtworkAsync(next);
            }
        }
        if (intent.hasExtra(EXTRA_ROOM)) roomCode = intent.getStringExtra(EXTRA_ROOM);
        if (intent.hasExtra(EXTRA_HOST)) hostName = intent.getStringExtra(EXTRA_HOST);
        positionMs = intent.getLongExtra(EXTRA_POSITION_MS, positionMs);
        durationMs = intent.getLongExtra(EXTRA_DURATION_MS, durationMs);
        canControl = intent.getBooleanExtra(EXTRA_CAN_CONTROL, canControl);
        canStep = intent.getBooleanExtra(EXTRA_CAN_STEP, canStep);

        Notification notification = buildNotification();
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                int fgsType = ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK;
                boolean micGranted = androidx.core.content.ContextCompat.checkSelfPermission(
                        this, android.Manifest.permission.RECORD_AUDIO)
                        == android.content.pm.PackageManager.PERMISSION_GRANTED;
                if (hasMic && micGranted && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    fgsType |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
                }
                startForeground(NOTIFICATION_ID, notification, fgsType);
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
        } catch (Exception e) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                try {
                    startForeground(NOTIFICATION_ID, notification,
                            ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
                } catch (Exception ignored) {
                    stopSelf();
                    return START_NOT_STICKY;
                }
            } else {
                stopSelf();
                return START_NOT_STICKY;
            }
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
        String roomLine = "";
        if (roomCode != null && !roomCode.isEmpty()) {
            roomLine = "Room " + roomCode;
            if (hostName != null && !hostName.isEmpty()) roomLine += " · Host " + hostName;
        }

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_notification)
                .setColor(getColor(R.color.duetNotifAccent))
                .setContentTitle(currentTitle)
                .setContentText(subtitle)
                .setSubText(roomLine.isEmpty() ? "Duet · Now playing" : roomLine)
                .setLargeIcon(DuetNotificationArtwork.roundedArtworkTile(artworkBitmap, DuetNotificationArtwork.MEDIA_SIZE_PX))
                .setContentIntent(contentPending)
                .setOngoing(isPlaying || hasMic)
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                // Lock screen visible; Android privacy setting controls detail.
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setPublicVersion(new NotificationCompat.Builder(this, CHANNEL_ID)
                        .setSmallIcon(R.drawable.ic_notification)
                        .setColor(getColor(R.color.duetNotifAccent))
                        .setContentTitle("Duet")
                        .setContentText(isPlaying ? "Music playing" : "Music paused")
                        .build())
                .setCategory(NotificationCompat.CATEGORY_TRANSPORT);
        if (durationMs > 0) {
            builder.setProgress((int) Math.min(durationMs, Integer.MAX_VALUE),
                    (int) Math.max(0, Math.min(positionMs, durationMs)), false);
        }
        // Null PendingIntent renders the action disabled, matching PiP's
        // setEnabled(false): guests / single-song queues see greyed controls
        // instead of taps that silently do nothing (bug #8).
        builder.addAction(R.drawable.ic_pip_previous, "Previous", canStep ? prevPending : null);
        builder.addAction(isPlaying ? R.drawable.ic_pip_pause : R.drawable.ic_pip_play,
                isPlaying ? "Pause" : "Play", canControl ? togglePending : null);
        builder.addAction(R.drawable.ic_pip_next, "Next", canStep ? nextPending : null);
        return builder.build();
    }

    private void loadArtworkAsync(String url) {
        if (url == null || !url.startsWith("http")) return;
        new Thread(() -> {
            Bitmap bitmap = DuetNotificationArtwork.fetchBitmap(url, DuetNotificationArtwork.MEDIA_SIZE_PX);
            if (bitmap == null || stopped) return;
            mainHandler.post(() -> {
                if (stopped || !url.equals(artworkUrl)) return;
                artworkBitmap = bitmap;
                NotificationManager manager = getSystemService(NotificationManager.class);
                if (manager != null) manager.notify(NOTIFICATION_ID, buildNotification());
            });
        }).start();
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
        stopped = true;
        releaseWakeLock();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}

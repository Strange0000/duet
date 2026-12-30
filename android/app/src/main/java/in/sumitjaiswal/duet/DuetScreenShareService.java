package in.sumitjaiswal.duet;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.PixelFormat;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.util.Base64;
import android.util.DisplayMetrics;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;

/**
 * Real Android screen capture for Duet rooms (1.0.6).
 *
 * Flow: MainActivity shows the system MediaProjection consent dialog
 * (every session, never cached). On approval it starts this service
 * with the consent result. Android 14+ rules honoured here:
 *  - the mediaProjection foreground service is started (startForeground
 *    with FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION) BEFORE
 *    getMediaProjection() is called;
 *  - MediaProjection.Callback is registered before createVirtualDisplay;
 *  - one consent token is used for exactly one projection session.
 *
 * Frames: VirtualDisplay -> ImageReader (RGBA) at a downscaled portrait
 * size -> JPEG -> base64 -> JS canvas (window.__duetScreenFrame) ->
 * canvas.captureStream() -> published on the existing LiveKit JS
 * connection as source "screen_share". That keeps one participant
 * identity (a native LiveKit SDK would need a second identity/token
 * and would fight the JS participant) and reuses the existing viewer
 * tiles on web/Windows/Android unchanged.
 *
 * Privacy: capture only after the system dialog, an ongoing
 * notification with a Stop action is always visible while sharing,
 * and stop works from the notification, from the app, on room leave
 * (JS calls stop) and on system revoke (projection onStop).
 */
public class DuetScreenShareService extends Service {
    private static final String TAG = "DuetScreenShare";
    public static final String CHANNEL_ID = "duet_screen_share";
    public static final int NOTIFICATION_ID = 4207;

    public static final String ACTION_START = "in.sumitjaiswal.duet.SCREEN_SHARE_START";
    public static final String ACTION_STOP = "in.sumitjaiswal.duet.SCREEN_SHARE_STOP";
    public static final String EXTRA_RESULT_CODE = "resultCode";
    public static final String EXTRA_RESULT_DATA = "resultData";
    public static final String EXTRA_DATA_SAVER = "dataSaver";

    // Portrait phone screen, downscaled for the free LiveKit tier.
    // 540 wide keeps text readable; data-saver drops to 360 wide.
    private static final int WIDTH_NORMAL = 540;
    private static final int WIDTH_SAVER = 360;
    private static final int FPS_NORMAL = 15;
    private static final int FPS_SAVER = 8;
    private static final int JPEG_NORMAL = 60;
    private static final int JPEG_SAVER = 45;

    private MediaProjection projection;
    private VirtualDisplay virtualDisplay;
    private ImageReader imageReader;
    private HandlerThread captureThread;
    private Handler captureHandler;
    private volatile boolean stopping = false;
    private long lastFrameAtMs = 0;
    private int frameIntervalMs = 1000 / FPS_NORMAL;
    private int jpegQuality = JPEG_NORMAL;
    private int captureWidth = WIDTH_NORMAL;
    private int captureHeight = 1170;

    private final MediaProjection.Callback projectionCallback = new MediaProjection.Callback() {
        @Override
        public void onStop() {
            // System revoked capture (user stopped from system UI,
            // another capture started, policy). Tell JS so it
            // unpublishes the LiveKit track, then clean up.
            if (!stopping) {
                MainActivity.dispatchScreenShareEvent("stopped", "\"reason\":\"revoked\"");
            }
            cleanupAndStopSelf();
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        createNotificationChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) {
            stopSelf();
            return START_NOT_STICKY;
        }
        String action = intent.getAction();
        if (ACTION_STOP.equals(action)) {
            // Stop from notification or from JS (app stop / room leave).
            boolean wasSharing = projection != null;
            cleanupAndStopSelf();
            if (wasSharing) {
                MainActivity.dispatchScreenShareEvent("stopped", "\"reason\":\"user\"");
            }
            return START_NOT_STICKY;
        }
        if (!ACTION_START.equals(action)) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (projection != null) {
            // Already sharing; a second consent must not stack captures.
            return START_NOT_STICKY;
        }

        boolean dataSaver = intent.getBooleanExtra(EXTRA_DATA_SAVER, false);
        int resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, 0);
        Intent resultData = intent.getParcelableExtra(EXTRA_RESULT_DATA);
        if (resultData == null) {
            MainActivity.dispatchScreenShareEvent("error", "\"message\":\"Screen share permission was lost. Try again.\"");
            stopSelf();
            return START_NOT_STICKY;
        }

        // Android 14+: mediaProjection FGS must be running BEFORE
        // getMediaProjection(), otherwise SecurityException.
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, buildNotification(),
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION);
            } else {
                startForeground(NOTIFICATION_ID, buildNotification());
            }
        } catch (Exception e) {
            Log.w(TAG, "startForeground failed", e);
            MainActivity.dispatchScreenShareEvent("error", "\"message\":\"Screen share could not start on this phone.\"");
            stopSelf();
            return START_NOT_STICKY;
        }

        try {
            MediaProjectionManager manager =
                    (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);
            projection = manager.getMediaProjection(resultCode, resultData);
            if (projection == null) throw new IllegalStateException("No projection");
            // Callback must be registered before createVirtualDisplay (API 34+).
            captureThread = new HandlerThread("duet-screen-capture");
            captureThread.start();
            captureHandler = new Handler(captureThread.getLooper());
            projection.registerCallback(projectionCallback, captureHandler);

            DisplayMetrics metrics = getResources().getDisplayMetrics();
            int targetWidth = dataSaver ? WIDTH_SAVER : WIDTH_NORMAL;
            float scale = Math.min(1f, (float) targetWidth / Math.max(1, metrics.widthPixels));
            captureWidth = Math.max(2, Math.round(metrics.widthPixels * scale) & ~1);
            captureHeight = Math.max(2, Math.round(metrics.heightPixels * scale) & ~1);
            int densityDpi = Math.max(72, Math.round(metrics.densityDpi * scale));
            frameIntervalMs = 1000 / (dataSaver ? FPS_SAVER : FPS_NORMAL);
            jpegQuality = dataSaver ? JPEG_SAVER : JPEG_NORMAL;

            imageReader = ImageReader.newInstance(
                    captureWidth, captureHeight, PixelFormat.RGBA_8888, 2);
            imageReader.setOnImageAvailableListener(this::onImageAvailable, captureHandler);
            virtualDisplay = projection.createVirtualDisplay(
                    "Duet screen share",
                    captureWidth,
                    captureHeight,
                    densityDpi,
                    DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                    imageReader.getSurface(),
                    null,
                    captureHandler);
            if (virtualDisplay == null) throw new IllegalStateException("No virtual display");
            stopping = false;
            MainActivity.dispatchScreenShareEvent("started",
                    "\"width\":" + captureWidth + ",\"height\":" + captureHeight
                            + ",\"fps\":" + (1000 / frameIntervalMs));
        } catch (Exception e) {
            Log.w(TAG, "screen capture start failed", e);
            MainActivity.dispatchScreenShareEvent("error",
                    "\"message\":\"Screen share could not start. Check the permission dialog and try again.\"");
            cleanupAndStopSelf();
        }
        return START_NOT_STICKY;
    }

    private void onImageAvailable(ImageReader reader) {
        Image image = null;
        try {
            image = reader.acquireLatestImage();
            if (image == null || stopping) return;
            long now = System.currentTimeMillis();
            if (now - lastFrameAtMs < frameIntervalMs) return;
            lastFrameAtMs = now;

            Image.Plane plane = image.getPlanes()[0];
            ByteBuffer buffer = plane.getBuffer();
            int pixelStride = plane.getPixelStride();
            int rowStride = plane.getRowStride();
            int rowPadding = Math.max(0, rowStride - pixelStride * captureWidth);
            int bitmapWidth = captureWidth + (pixelStride > 0 ? rowPadding / pixelStride : 0);
            Bitmap bitmap = Bitmap.createBitmap(bitmapWidth, captureHeight, Bitmap.Config.ARGB_8888);
            bitmap.copyPixelsFromBuffer(buffer);
            Bitmap frame = bitmap;
            if (bitmapWidth != captureWidth) {
                frame = Bitmap.createBitmap(bitmap, 0, 0, captureWidth, captureHeight);
                bitmap.recycle();
            }
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            frame.compress(Bitmap.CompressFormat.JPEG, jpegQuality, out);
            frame.recycle();
            String base64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
            MainActivity.emitScreenFrame(base64);
        } catch (Exception e) {
            Log.w(TAG, "frame capture failed", e);
        } finally {
            if (image != null) image.close();
        }
    }

    private void cleanupAndStopSelf() {
        if (stopping && projection == null) {
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
            return;
        }
        stopping = true;
        try {
            if (virtualDisplay != null) virtualDisplay.release();
        } catch (Exception ignored) {}
        virtualDisplay = null;
        try {
            if (imageReader != null) imageReader.close();
        } catch (Exception ignored) {}
        imageReader = null;
        if (projection != null) {
            MediaProjection current = projection;
            projection = null;
            try {
                current.unregisterCallback(projectionCallback);
            } catch (Exception ignored) {}
            try {
                current.stop();
            } catch (Exception ignored) {}
        }
        if (captureThread != null) {
            captureThread.quitSafely();
            captureThread = null;
            captureHandler = null;
        }
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    @Override
    public void onDestroy() {
        cleanupAndStopSelf();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private Notification buildNotification() {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentPending = PendingIntent.getActivity(
                this, 10, openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Intent stopIntent = new Intent(this, DuetScreenShareService.class).setAction(ACTION_STOP);
        PendingIntent stopPending = PendingIntent.getService(
                this, 11, stopIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_notification)
                .setColor(getColor(R.color.duetNotifAccent))
                .setLargeIcon(DuetNotificationArtwork.duetLogoTile(DuetNotificationArtwork.AVATAR_SIZE_PX))
                .setContentTitle("Sharing your screen in Duet")
                .setContentText("Everyone in the room can see your screen.")
                .setSubText("Live screen share")
                .setContentIntent(contentPending)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setCategory(NotificationCompat.CATEGORY_SERVICE)
                .addAction(R.drawable.ic_notif_close, "Stop sharing", stopPending)
                .build();
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "Duet screen sharing",
                    NotificationManager.IMPORTANCE_LOW);
            channel.setDescription("Shown while your screen is being shared in a Duet room.");
            channel.setShowBadge(false);
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) manager.createNotificationChannel(channel);
        }
    }
}

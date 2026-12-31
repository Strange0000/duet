package in.sumitjaiswal.duet;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.os.SystemClock;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

/**
 * Background update check (1.0.30 rewrite).
 *
 * 1.0.24 added androidx.work:work-runtime for this. From 1.0.24 the app
 * closed instantly on launch (no splash) on Sumit's phone, and the
 * 1.0.25 try/catch guards did not help: WorkManager auto-initializes
 * through the AndroidX Startup InitializationProvider, which runs at
 * process start BEFORE Application.onCreate / MainActivity.onCreate, so
 * no activity-level guard can catch a failure there. The only native
 * change between the last phone-proven build (1.0.21) and 1.0.24 was
 * work-runtime + this class.
 *
 * So 1.0.30 removes work-runtime entirely (restoring the 1.0.21 native
 * footprint) and does the same job with platform APIs only:
 *  - checkNow(): plain background thread fetch of the manifest.
 *  - schedule(): inexact repeating AlarmManager alarm (6h, no wakeup)
 *    delivered to the existing DuetNotificationActionReceiver, which
 *    runs checkNow() off the main thread. Alarms survive app close;
 *    they are cleared on force-stop/reboot and re-armed on next launch.
 * Every entry point swallows Throwable: an update check must never
 * crash Duet, at startup or ever.
 */
public final class DuetUpdateWorker {
    private static final String MANIFEST_URL =
            "https://duet-music-app.pages.dev/downloads/manifest.json";
    public static final String ACTION_UPDATE_CHECK =
            "in.sumitjaiswal.duet.UPDATE_CHECK";
    private static final int ALARM_REQUEST_CODE = 4301;
    private static final long INTERVAL_MS = 6L * 60L * 60L * 1000L;

    private DuetUpdateWorker() {
    }

    /** Arm the 6-hourly background check (idempotent, best-effort). */
    public static void schedule(Context context) {
        try {
            Context appContext = context.getApplicationContext();
            AlarmManager alarms =
                    (AlarmManager) appContext.getSystemService(Context.ALARM_SERVICE);
            if (alarms == null) return;
            Intent intent = new Intent(appContext, DuetNotificationActionReceiver.class);
            intent.setAction(ACTION_UPDATE_CHECK);
            PendingIntent pending = PendingIntent.getBroadcast(
                    appContext, ALARM_REQUEST_CODE, intent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            alarms.setInexactRepeating(
                    AlarmManager.ELAPSED_REALTIME,
                    SystemClock.elapsedRealtime() + INTERVAL_MS,
                    INTERVAL_MS,
                    pending);
        } catch (Throwable ignored) {
            // Alarm unavailable: open/foreground + Settings checks remain.
        }
    }

    /** Check right now on a background thread (launch / Settings). */
    public static void checkNow(Context context) {
        try {
            Context appContext = context.getApplicationContext();
            Thread thread = new Thread(() -> runCheck(appContext), "duet-update-check");
            thread.setDaemon(true);
            thread.start();
        } catch (Throwable ignored) {
        }
    }

    /** Synchronous check; call only off the main thread. Never throws. */
    static void runCheck(Context context) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(MANIFEST_URL).openConnection();
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(10000);
            conn.setRequestProperty("Cache-Control", "no-cache");
            if (conn.getResponseCode() != 200) return;
            StringBuilder body = new StringBuilder();
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(
                    conn.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null && body.length() < 65536) {
                    body.append(line);
                }
            }
            JSONObject manifest = new JSONObject(body.toString());
            if (!manifest.optBoolean("android", false)) return;
            String latest = manifest.optString("androidVersion", "");
            String url = manifest.optString("androidUrl", "/downloads/Duet.apk");
            if (url.startsWith("/")) url = "https://duet-music-app.pages.dev" + url;
            PackageInfo info = context.getPackageManager()
                    .getPackageInfo(context.getPackageName(), 0);
            String installed = info.versionName != null ? info.versionName : "";
            if (!latest.isEmpty() && compareVersions(latest, installed) > 0) {
                DuetNotifications.showUpdate(context, latest, url);
            }
        } catch (Throwable ignored) {
            // Never crash the process for an update check.
        } finally {
            if (conn != null) {
                try {
                    conn.disconnect();
                } catch (Throwable ignored) {
                }
            }
        }
    }

    static int compareVersions(String a, String b) {
        String[] pa = a.split("\\.");
        String[] pb = b.split("\\.");
        int len = Math.max(pa.length, pb.length);
        for (int i = 0; i < len; i++) {
            int na = i < pa.length ? parsePart(pa[i]) : 0;
            int nb = i < pb.length ? parsePart(pb[i]) : 0;
            if (na != nb) return Integer.compare(na, nb);
        }
        return 0;
    }

    private static int parsePart(String part) {
        try {
            return Integer.parseInt(part.replaceAll("[^0-9].*$", ""));
        } catch (Exception e) {
            return 0;
        }
    }
}

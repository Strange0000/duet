package in.sumitjaiswal.duet;

import android.content.Context;
import android.content.pm.PackageInfo;
import androidx.annotation.NonNull;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

/**
 * Background update check (1.0.24): WorkManager runs this even when
 * Duet is fully closed/killed, so a new version posts a notification-
 * bar alert by itself. The JS check only ran while the app was open,
 * which is why no notification ever arrived for 1.0.22/1.0.23.
 * FCM topic push would also work but needs a server publish step per
 * release; polling the public manifest needs no server change and
 * cannot be missed if a release forgets the push.
 */
public class DuetUpdateWorker extends Worker {
    private static final String MANIFEST_URL =
            "https://duet-music-app.pages.dev/downloads/manifest.json";
    private static final String PERIODIC_NAME = "duet-update-check";
    private static final String ONCE_NAME = "duet-update-check-now";

    public DuetUpdateWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    /** Schedule the 6-hourly background check (idempotent). */
    public static void schedule(Context context) {
        try {
            Constraints constraints = new Constraints.Builder()
                    .setRequiredNetworkType(NetworkType.CONNECTED)
                    .build();
            PeriodicWorkRequest request = new PeriodicWorkRequest.Builder(
                    DuetUpdateWorker.class, 6, TimeUnit.HOURS)
                    .setConstraints(constraints)
                    .setInitialDelay(15, TimeUnit.MINUTES)
                    .build();
            WorkManager.getInstance(context.getApplicationContext())
                    .enqueueUniquePeriodicWork(
                            PERIODIC_NAME, ExistingPeriodicWorkPolicy.KEEP, request);
        } catch (Throwable ignored) {
            // WorkManager unavailable: JS open/foreground check remains.
        }
    }

    /** Test trigger / check right now (Settings "Check for updates"). */
    public static void checkNow(Context context) {
        try {
            OneTimeWorkRequest request = new OneTimeWorkRequest.Builder(
                    DuetUpdateWorker.class)
                    .setConstraints(new Constraints.Builder()
                            .setRequiredNetworkType(NetworkType.CONNECTED).build())
                    .build();
            WorkManager.getInstance(context.getApplicationContext())
                    .enqueueUniqueWork(ONCE_NAME, ExistingWorkPolicy.REPLACE, request);
        } catch (Throwable ignored) {
        }
    }

    @NonNull
    @Override
    public Result doWork() {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(MANIFEST_URL).openConnection();
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(10000);
            conn.setRequestProperty("Cache-Control", "no-cache");
            if (conn.getResponseCode() != 200) return Result.retry();
            StringBuilder body = new StringBuilder();
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(
                    conn.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null && body.length() < 65536) body.append(line);
            }
            JSONObject manifest = new JSONObject(body.toString());
            if (!manifest.optBoolean("android", false)) return Result.success();
            String latest = manifest.optString("androidVersion", "");
            String url = manifest.optString("androidUrl", "/downloads/Duet.apk");
            if (url.startsWith("/")) url = "https://duet-music-app.pages.dev" + url;
            Context context = getApplicationContext();
            PackageInfo info = context.getPackageManager()
                    .getPackageInfo(context.getPackageName(), 0);
            String installed = info.versionName != null ? info.versionName : "";
            if (!latest.isEmpty() && compareVersions(latest, installed) > 0) {
                DuetNotifications.showUpdate(context, latest, url);
            }
            return Result.success();
        } catch (Throwable e) {
            // Never crash the process for an update check.
            return Result.failure();
        } finally {
            if (conn != null) conn.disconnect();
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

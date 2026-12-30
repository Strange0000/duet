package in.sumitjaiswal.duet;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Log;
import com.google.firebase.messaging.FirebaseMessaging;

/**
 * FCM registration state (Android 1.0.5).
 *
 * Google deprecated classic FCM registration tokens
 * (getToken()/onNewToken()) in favour of the Firebase Installation ID
 * (FID): new apps cannot onboard the token APIs after 2027-01-01 and they
 * stop working 2027-09-29. Duet therefore registers in FID mode
 * (firebase_messaging_installation_id_enabled=true in the manifest) and
 * the backend targets the FID via the HTTP v1 `fid` field.
 *
 * Everything here is guarded: until Sumit adds google-services.json the
 * default FirebaseApp does not exist, FirebaseMessaging.getInstance()
 * throws, and push must be a silent no-op — never a crash.
 */
public final class DuetPush {
    private static final String TAG = "DuetPush";
    private static final String PREFS = "duet_push";
    private static final String KEY_FID = "fid";

    private DuetPush() {}

    /** Store the current FID and tell JS so it can register with the backend. */
    public static void storeFid(Context context, String fid) {
        if (fid == null || fid.isEmpty()) return;
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .edit().putString(KEY_FID, fid).apply();
        MainActivity.pingPushToken(fid);
    }

    public static String getFid(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String fid = prefs.getString(KEY_FID, "");
        return fid != null ? fid : "";
    }

    /**
     * Ask FCM to (re)register this install. The FID arrives asynchronously
     * via DuetMessagingService.onRegistered(). Safe before
     * google-services.json exists: missing config is a no-op.
     */
    public static void requestRegistration(Context context) {
        try {
            FirebaseMessaging.getInstance().register()
                    .addOnFailureListener(error ->
                            Log.w(TAG, "FCM registration failed: " + error.getMessage()));
        } catch (Throwable ignored) {
            // No google-services.json yet (or no Play services): push stays
            // off, the app must keep working exactly as before.
            Log.i(TAG, "FCM not configured yet; push registration skipped.");
        }
    }
}

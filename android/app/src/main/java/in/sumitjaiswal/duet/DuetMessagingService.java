package in.sumitjaiswal.duet;

import androidx.annotation.NonNull;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

/**
 * FCM entry point (Android 1.0.5): this is what makes notifications arrive
 * even when Duet is fully killed. The backend sends data-only,
 * high-priority messages; display goes through DuetNotifications so the
 * channels, design, per-type toggles, lock-screen privacy and tap routing
 * are exactly the ones already built for in-app notifications.
 */
public class DuetMessagingService extends FirebaseMessagingService {

    @Override
    public void onMessageReceived(@NonNull RemoteMessage message) {
        Map<String, String> data = message.getData();
        if (data == null || data.isEmpty()) return;
        DuetNotifications.showPush(getApplicationContext(), data);
    }

    /**
     * FID registration callback (replaces deprecated onNewToken). Fires on
     * manual register(), on FID rotation, and on routine sync — always
     * forward it so the backend never targets a stale install.
     */
    @Override
    public void onRegistered(@NonNull String installationId) {
        DuetPush.storeFid(getApplicationContext(), installationId);
    }

    @Override
    public void onUnregistered(@NonNull String installationId) {
        // Backend prunes on FCM UNREGISTERED; nothing to do natively.
    }
}

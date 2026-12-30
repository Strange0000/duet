package in.sumitjaiswal.duet;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.RemoteInput;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Android notification design (1.0.5): separate channels per type so each
 * can be controlled in Android settings, heads-up + lock-screen visibility,
 * photo + name + detail, and actions (Reply / Approve / Decline / Sing now /
 * Pass / Follow back / View) that come back to JS as pending actions.
 * Playback stays in DuetMediaService (low importance, ongoing).
 */
public final class DuetNotifications {
    public static final String EXTRA_ACTION_JSON = "duet_notification_action";
    private static final String PREFS = "duet_pending_notification_actions";
    private static final String KEY_QUEUE = "queue";

    private DuetNotifications() {}

    public static void ensureChannels(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;
        createChannel(manager, "duet_chat", "Room chat",
                "Messages in your listening room", NotificationManager.IMPORTANCE_HIGH);
        createChannel(manager, "duet_join_requests", "Join requests",
                "People asking to join your room", NotificationManager.IMPORTANCE_HIGH);
        createChannel(manager, "duet_karaoke", "Karaoke turns",
                "When the mic passes to you", NotificationManager.IMPORTANCE_HIGH);
        createChannel(manager, "duet_messages", "Messages",
                "Direct messages from listeners", NotificationManager.IMPORTANCE_HIGH);
        createChannel(manager, "duet_social", "Social",
                "New followers, likes and comments", NotificationManager.IMPORTANCE_DEFAULT);
        createChannel(manager, "duet_events", "Events",
                "Scheduled party invites and reminders", NotificationManager.IMPORTANCE_DEFAULT);
    }

    private static void createChannel(NotificationManager manager, String id, String name,
                                      String description, int importance) {
        NotificationChannel channel = new NotificationChannel(id, name, importance);
        channel.setDescription(description);
        channel.setShowBadge(true);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        manager.createNotificationChannel(channel);
    }

    /** Show one notification from the JS payload (see androidNotifications.js). */
    public static void show(Context context, String payloadJson) {
        try {
            JSONObject payload = new JSONObject(payloadJson);
            ensureChannels(context);
            int id = payload.optInt("id", 10001);
            String channel = payload.optString("channel", "duet_social");
            String title = payload.optString("title", "Duet");
            String body = payload.optString("body", "");
            String subText = payload.optString("subText", "Duet");
            String route = payload.optString("route", "/notifications");
            String avatar = payload.optString("avatar", "");

            NotificationCompat.Builder builder = new NotificationCompat.Builder(context, channel)
                    .setSmallIcon(R.drawable.ic_notification)
                    .setContentTitle(title)
                    .setContentText(body)
                    .setSubText(subText)
                    .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                    .setAutoCancel(true)
                    .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                    .setPriority(NotificationCompat.PRIORITY_HIGH)
                    // Lock screen: Android privacy setting decides whether the
                    // body shows; public version never leaks message text.
                    .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                    .setPublicVersion(new NotificationCompat.Builder(context, channel)
                            .setSmallIcon(R.drawable.ic_notification)
                            .setContentTitle("Duet")
                            .setContentText(subText)
                            .build())
                    .setContentIntent(openIntent(context, id, route, payload));

            JSONArray actions = payload.optJSONArray("actions");
            if (actions != null) {
                for (int i = 0; i < actions.length() && i < 3; i++) {
                    JSONObject action = actions.optJSONObject(i);
                    if (action == null) continue;
                    builder.addAction(buildAction(context, id, i, action));
                }
            }

            NotificationManagerCompat manager = NotificationManagerCompat.from(context);
            try {
                manager.notify(id, builder.build());
            } catch (SecurityException ignored) {
                // POST_NOTIFICATIONS denied; in-app bell still shows it.
                return;
            }
            if (avatar.startsWith("http")) {
                loadAvatarAsync(context, id, builder, avatar);
            }
        } catch (Exception ignored) {
            // Malformed payload must never crash the app.
        }
    }

    private static NotificationCompat.Action buildAction(Context context, int notifId,
                                                         int index, JSONObject action) {
        String label = action.optString("label", "Open");
        Intent intent = new Intent(context, DuetNotificationActionReceiver.class);
        intent.setAction("in.sumitjaiswal.duet.NOTIFICATION_ACTION");
        intent.putExtra("notificationId", notifId);
        intent.putExtra(EXTRA_ACTION_JSON, action.toString());
        PendingIntent pending = PendingIntent.getBroadcast(
                context, notifId * 10 + index, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE);
        NotificationCompat.Action.Builder actionBuilder =
                new NotificationCompat.Action.Builder(0, label, pending);
        if (action.optBoolean("reply", false)) {
            RemoteInput remoteInput = new RemoteInput.Builder(
                    DuetNotificationActionReceiver.KEY_REPLY_TEXT)
                    .setLabel(label)
                    .build();
            actionBuilder.addRemoteInput(remoteInput);
            actionBuilder.setAllowGeneratedReplies(false);
        }
        return actionBuilder.build();
    }

    private static PendingIntent openIntent(Context context, int notifId, String route,
                                            JSONObject payload) {
        JSONObject open = new JSONObject();
        try {
            open.put("id", "open");
            JSONObject data = new JSONObject();
            data.put("route", route);
            if (payload.has("markRead") && !payload.isNull("markRead")) {
                data.put("markRead", payload.optJSONObject("markRead"));
            }
            open.put("data", data);
        } catch (Exception ignored) {}
        Intent intent = new Intent(context, DuetNotificationActionReceiver.class);
        intent.setAction("in.sumitjaiswal.duet.NOTIFICATION_ACTION");
        intent.putExtra("notificationId", notifId);
        intent.putExtra(EXTRA_ACTION_JSON, open.toString());
        return PendingIntent.getBroadcast(
                context, notifId * 10 + 9, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static void loadAvatarAsync(Context context, int id,
                                        NotificationCompat.Builder builder, String avatarUrl) {
        new Thread(() -> {
            try {
                HttpURLConnection connection = (HttpURLConnection) new URL(avatarUrl).openConnection();
                connection.setConnectTimeout(4000);
                connection.setReadTimeout(4000);
                try (InputStream stream = connection.getInputStream()) {
                    Bitmap bitmap = BitmapFactory.decodeStream(stream);
                    if (bitmap != null) {
                        builder.setLargeIcon(bitmap);
                        NotificationManagerCompat.from(context).notify(id, builder.build());
                    }
                }
            } catch (Exception ignored) {
                // Initial-letter/small icon version already posted.
            }
        }).start();
    }

    public static void cancel(Context context, int id) {
        NotificationManagerCompat.from(context).cancel(id);
    }

    /** Queue an action for JS (survives app being killed) and ping if alive. */
    public static synchronized void queueAction(Context context, JSONObject action) {
        try {
            SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            JSONArray queue = new JSONArray(prefs.getString(KEY_QUEUE, "[]"));
            queue.put(action);
            // Keep the queue bounded; oldest actions expire first.
            while (queue.length() > 20) queue.remove(0);
            prefs.edit().putString(KEY_QUEUE, queue.toString()).apply();
        } catch (Exception ignored) {}
        MainActivity.pingNotificationActions();
    }

    /** Return queued actions as a JSON array string and clear the queue. */
    public static synchronized String drainActions(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String queue = prefs.getString(KEY_QUEUE, "[]");
        prefs.edit().remove(KEY_QUEUE).apply();
        return queue != null ? queue : "[]";
    }
}

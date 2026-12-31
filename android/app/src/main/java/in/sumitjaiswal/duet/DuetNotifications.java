package in.sumitjaiswal.duet;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.RemoteInput;
import java.util.Map;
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

    // _v2 ids (1.0.6): Android freezes a channel's sound at creation,
    // so adding the signature Duet chime (res/raw/duet_chime — the
    // A4->C#5->E5 plum arpeggio from Windows/web, soft pluck duet
    // harmony) required fresh channels. Old ids are deleted below;
    // per-channel user tweaks on the old ids do not carry over, which
    // is an Android platform limit. Playback/media channel unchanged.
    private static final String[] LEGACY_CHANNELS = {
            "duet_chat", "duet_join_requests", "duet_karaoke",
            "duet_messages", "duet_social", "duet_events"
    };

    /** Map any legacy/unknown channel id onto its _v2 chime channel. */
    static String normalizeChannel(String channel) {
        if (channel == null) return "duet_social_v2";
        switch (channel) {
            case "duet_chat":
            case "duet_chat_v2":
                return "duet_chat_v2";
            case "duet_join_requests":
            case "duet_join_requests_v2":
                return "duet_join_requests_v2";
            case "duet_karaoke":
            case "duet_karaoke_v2":
                return "duet_karaoke_v2";
            case "duet_messages":
            case "duet_messages_v2":
                return "duet_messages_v2";
            case "duet_events":
            case "duet_events_v2":
                return "duet_events_v2";
            case "duet_social":
            case "duet_social_v2":
            default:
                return "duet_social_v2";
        }
    }

    /**
     * Channel-id suffix for the user's sound/vibration choices.
     * Android freezes sound+vibration at channel creation and ignores
     * per-notification overrides on O+, so each combination gets its
     * own channel set; only the active set exists (others deleted in
     * ensureChannels), keeping Android settings tidy.
     */
    static String channelSuffix(Context context) {
        boolean sound = toggleEnabled(context, "sound");
        boolean vibration = toggleEnabled(context, "vibration");
        if (sound && vibration) return "";
        if (!sound && vibration) return "_silent";
        if (sound) return "_novib";
        return "_quiet";
    }

    private static final String[] BASE_CHANNELS = {
            "duet_chat_v2", "duet_join_requests_v2", "duet_karaoke_v2",
            "duet_messages_v2", "duet_social_v2", "duet_events_v2"
    };
    private static final String[] CHANNEL_SUFFIXES = {"", "_silent", "_novib", "_quiet"};

    public static void ensureChannels(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null) return;
        boolean sound = toggleEnabled(context, "sound");
        boolean vibration = toggleEnabled(context, "vibration");
        String suffix = channelSuffix(context);
        Uri chime = sound
                ? Uri.parse("android.resource://" + context.getPackageName()
                        + "/" + R.raw.duet_chime)
                : null;
        createChannel(manager, "duet_chat_v2" + suffix, "Room chat",
                "Messages in your listening room", NotificationManager.IMPORTANCE_HIGH, chime, vibration);
        createChannel(manager, "duet_join_requests_v2" + suffix, "Join requests",
                "People asking to join your room", NotificationManager.IMPORTANCE_HIGH, chime, vibration);
        createChannel(manager, "duet_karaoke_v2" + suffix, "Karaoke turns",
                "When the mic passes to you", NotificationManager.IMPORTANCE_HIGH, chime, vibration);
        createChannel(manager, "duet_messages_v2" + suffix, "Messages",
                "Direct messages from listeners", NotificationManager.IMPORTANCE_HIGH, chime, vibration);
        createChannel(manager, "duet_social_v2" + suffix, "Social",
                "New followers, likes and comments", NotificationManager.IMPORTANCE_DEFAULT, chime, vibration);
        createChannel(manager, "duet_updates", "App updates",
                "New Duet version available to install", NotificationManager.IMPORTANCE_DEFAULT, chime, vibration);
        createChannel(manager, "duet_events_v2" + suffix, "Events",
                "Scheduled party invites and reminders", NotificationManager.IMPORTANCE_DEFAULT, chime, vibration);
        for (String legacy : LEGACY_CHANNELS) {
            manager.deleteNotificationChannel(legacy);
        }
        // Remove inactive sound/vibration variants.
        for (String base : BASE_CHANNELS) {
            for (String other : CHANNEL_SUFFIXES) {
                if (!other.equals(suffix)) manager.deleteNotificationChannel(base + other);
            }
        }
    }

    private static void createChannel(NotificationManager manager, String id, String name,
                                      String description, int importance, Uri sound,
                                      boolean vibration) {
        NotificationChannel channel = new NotificationChannel(id, name, importance);
        channel.setDescription(description);
        channel.setShowBadge(true);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        // Signature Duet chime (or silence); DND / channel settings
        // still respected. Vibration pattern matches the chime length.
        channel.setSound(sound, new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build());
        channel.enableVibration(vibration);
        if (vibration) channel.setVibrationPattern(new long[]{0, 60, 40, 60});
        manager.createNotificationChannel(channel);
    }

    /** Per-type accent color so each notification kind is scannable at a glance. */
    private static int accentColorFor(Context context, String kind, String channel) {
        String key = kind != null ? kind : "";
        int res;
        switch (key) {
            case "chat":
                res = R.color.duetNotifChat;
                break;
            case "join":
                res = R.color.duetNotifJoin;
                break;
            case "karaoke":
                res = R.color.duetNotifKaraoke;
                break;
            case "message":
                res = R.color.duetNotifMessage;
                break;
            case "event":
            case "roomInvite":
                res = R.color.duetNotifEvent;
                break;
            case "follow":
            case "like":
            case "comment":
            case "dedication":
                res = R.color.duetNotifSocial;
                break;
            default:
                if (channel.startsWith("duet_chat")) res = R.color.duetNotifChat;
                else if (channel.startsWith("duet_join")) res = R.color.duetNotifJoin;
                else if (channel.startsWith("duet_karaoke")) res = R.color.duetNotifKaraoke;
                else if (channel.startsWith("duet_messages")) res = R.color.duetNotifMessage;
                else if (channel.startsWith("duet_events")) res = R.color.duetNotifEvent;
                else res = R.color.duetNotifAccent;
        }
        return androidx.core.content.ContextCompat.getColor(context, res);
    }

    /** Small circular badge icon representing the notification type. */
    private static int badgeIconFor(String kind, String channel) {
        String key = kind != null ? kind : "";
        switch (key) {
            case "chat":
            case "message":
            case "comment":
                return R.drawable.ic_notif_chat;
            case "join":
            case "follow":
                return R.drawable.ic_notif_person_add;
            case "karaoke":
                return R.drawable.ic_notif_mic;
            case "like":
                return R.drawable.ic_notif_heart;
            case "event":
            case "roomInvite":
                return R.drawable.ic_notif_event;
            case "dedication":
                return R.drawable.ic_notif_music;
            default:
                if (channel.startsWith("duet_chat") || channel.startsWith("duet_messages")) return R.drawable.ic_notif_chat;
                if (channel.startsWith("duet_join")) return R.drawable.ic_notif_person_add;
                if (channel.startsWith("duet_karaoke")) return R.drawable.ic_notif_mic;
                if (channel.startsWith("duet_events")) return R.drawable.ic_notif_event;
                return 0;
        }
    }

    /** Vector icon for each notification action button. */
    private static int actionIconFor(String actionId) {
        if (actionId == null) return 0;
        switch (actionId) {
            case "reply-room-chat":
            case "reply-dm":
                return R.drawable.ic_notif_reply;
            case "join-approve":
                return R.drawable.ic_notif_check;
            case "join-decline":
            case "karaoke-pass":
                return R.drawable.ic_notif_close;
            case "karaoke-sing":
                return R.drawable.ic_notif_mic;
            case "follow-back":
                return R.drawable.ic_notif_person_add;
            case "open":
                return R.drawable.ic_notif_open;
            default:
                return 0;
        }
    }

    private static boolean useMessagingStyle(String kind, String channel) {
        return "chat".equals(kind) || "message".equals(kind)
                || channel.startsWith("duet_chat") || channel.startsWith("duet_messages");
    }

    private static boolean isSystemLogoKind(String kind, String avatarUrl) {
        return (avatarUrl == null || !avatarUrl.startsWith("http"))
                && ("event".equals(kind) || "announcement".equals(kind));
    }

    private static String groupKeyFor(String channel) {
        if (channel.startsWith("duet_chat")) return "duet_group_chat";
        if (channel.startsWith("duet_messages")) return "duet_group_messages";
        if (channel.startsWith("duet_join")) return "duet_group_join";
        if (channel.startsWith("duet_karaoke")) return "duet_group_karaoke";
        if (channel.startsWith("duet_events")) return "duet_group_events";
        return "duet_group_social";
    }

    /** Show one notification from the JS payload (see androidNotifications.js). */
    public static void show(Context context, String payloadJson) {
        try {
            Context appContext = context.getApplicationContext();
            JSONObject payload = new JSONObject(payloadJson);
            ensureChannels(appContext);
            int id = payload.optInt("id", 10001);
            String baseChannel = normalizeChannel(payload.optString("channel", "duet_social_v2"));
            String channel = baseChannel + channelSuffix(appContext);
            String kind = payload.optString("kind", "");
            String title = payload.optString("title", "Duet");
            String body = payload.optString("body", "");
            String subText = payload.optString("subText", "Duet");
            String route = payload.optString("route", "/notifications");
            String avatar = payload.optString("avatar", "");

            int accentColor = accentColorFor(appContext, kind, baseChannel);
            int badgeIcon = badgeIconFor(kind, baseChannel);
            boolean messaging = useMessagingStyle(kind, baseChannel);
            boolean groupConversation = "chat".equals(kind) || baseChannel.startsWith("duet_chat");
            long postedAtMs = System.currentTimeMillis();
            Bitmap initialLargeIcon = isSystemLogoKind(kind, avatar)
                    ? DuetNotificationArtwork.duetLogoTile(DuetNotificationArtwork.AVATAR_SIZE_PX)
                    : DuetNotificationArtwork.circleInitialAvatar(
                            appContext, title, accentColor, badgeIcon, DuetNotificationArtwork.AVATAR_SIZE_PX);

            NotificationCompat.Builder builder = new NotificationCompat.Builder(appContext, channel)
                    .setSmallIcon(R.drawable.ic_notification)
                    .setColor(accentColor)
                    .setContentTitle(title)
                    .setContentText(body)
                    .setSubText(subText)
                    .setWhen(postedAtMs)
                    .setLargeIcon(initialLargeIcon)
                    .setGroup(groupKeyFor(baseChannel))
                    .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_ALL)
                    .setAutoCancel(true)
                    .setCategory(messaging
                            ? NotificationCompat.CATEGORY_MESSAGE
                            : "event".equals(kind)
                                    ? NotificationCompat.CATEGORY_EVENT
                                    : NotificationCompat.CATEGORY_SOCIAL)
                    .setPriority(NotificationCompat.PRIORITY_HIGH)
                    // Lock screen: Android privacy setting decides whether the
                    // body shows; public version never leaks message text.
                    .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                    .setPublicVersion(new NotificationCompat.Builder(appContext, channel)
                            .setSmallIcon(R.drawable.ic_notification)
                            .setColor(accentColor)
                            .setContentTitle("Duet")
                            .setContentText(subText)
                            .build())
                    .setContentIntent(openIntent(appContext, id, route, payload));

            if (messaging) {
                applyMessagingStyle(builder, title, body, subText, initialLargeIcon,
                        groupConversation, postedAtMs);
            } else {
                builder.setStyle(new NotificationCompat.BigTextStyle()
                        .bigText(body)
                        .setBigContentTitle(title)
                        .setSummaryText(subText));
            }

            JSONArray actions = payload.optJSONArray("actions");
            if (actions != null) {
                for (int i = 0; i < actions.length() && i < 3; i++) {
                    JSONObject action = actions.optJSONObject(i);
                    if (action == null) continue;
                    builder.addAction(buildAction(appContext, id, i, action));
                }
            }

            NotificationManagerCompat manager = NotificationManagerCompat.from(appContext);
            try {
                cancelledTokens.remove(id);
                int token = notificationTokens.merge(id, 1, Integer::sum);
                manager.notify(id, builder.build());
                if (avatar.startsWith("http")) {
                    loadAvatarAsync(appContext, id, token, builder, avatar, title, body, subText,
                            accentColor, badgeIcon, messaging, groupConversation, postedAtMs);
                }
            } catch (SecurityException ignored) {
                // POST_NOTIFICATIONS denied; in-app bell still shows it.
            }
        } catch (Exception ignored) {
            // Malformed payload must never crash the app.
        }
    }

    private static final java.util.concurrent.ConcurrentHashMap<Integer, Integer> notificationTokens =
            new java.util.concurrent.ConcurrentHashMap<>();
    private static final java.util.Set<Integer> cancelledTokens =
            java.util.concurrent.ConcurrentHashMap.newKeySet();

    private static void applyMessagingStyle(NotificationCompat.Builder builder,
                                            String senderName, String body, String subText,
                                            Bitmap senderAvatar, boolean groupConversation,
                                            long postedAtMs) {
        androidx.core.app.Person self = new androidx.core.app.Person.Builder()
                .setName("You").build();
        androidx.core.app.Person sender = new androidx.core.app.Person.Builder()
                .setName(senderName != null && !senderName.isEmpty() ? senderName : "Listener")
                .setIcon(senderAvatar != null
                        ? androidx.core.graphics.drawable.IconCompat.createWithBitmap(senderAvatar)
                        : null)
                .build();
        NotificationCompat.MessagingStyle style = new NotificationCompat.MessagingStyle(self)
                .setGroupConversation(groupConversation)
                .addMessage(body, postedAtMs, sender);
        if (groupConversation && subText != null && !subText.isEmpty()) {
            style.setConversationTitle(subText);
        }
        builder.setStyle(style);
    }

    private static NotificationCompat.Action buildAction(Context context, int notifId,
                                                         int index, JSONObject action) {
        String id = action.optString("id", "");
        String label = action.optString("label", "Open");
        boolean isReply = action.optBoolean("reply", false);
        PendingIntent pending;
        if (isReply) {
            // Inline RemoteInput reply runs in BroadcastReceiver without trampoline.
            Intent intent = new Intent(context, DuetNotificationActionReceiver.class);
            intent.setAction("in.sumitjaiswal.duet.NOTIFICATION_ACTION");
            intent.putExtra("notificationId", notifId);
            intent.putExtra(EXTRA_ACTION_JSON, action.toString());
            pending = PendingIntent.getBroadcast(
                    context, notifId * 10 + index, intent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE);
        } else {
            // Launch MainActivity directly to avoid Android 12+ notification trampoline block.
            Intent intent = new Intent(context, MainActivity.class);
            intent.setAction("in.sumitjaiswal.duet.NOTIFICATION_ACTION");
            intent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            intent.putExtra("notificationId", notifId);
            intent.putExtra(EXTRA_ACTION_JSON, action.toString());
            pending = PendingIntent.getActivity(
                    context, notifId * 10 + index, intent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        }
        NotificationCompat.Action.Builder actionBuilder =
                new NotificationCompat.Action.Builder(actionIconFor(id), label, pending);
        if (isReply) {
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
        Intent intent = new Intent(context, MainActivity.class);
        intent.setAction("in.sumitjaiswal.duet.NOTIFICATION_ACTION");
        intent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        intent.putExtra("notificationId", notifId);
        intent.putExtra(EXTRA_ACTION_JSON, open.toString());
        return PendingIntent.getActivity(
                context, notifId * 10 + 9, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static void loadAvatarAsync(Context appContext, int id, int token,
                                        NotificationCompat.Builder builder, String avatarUrl,
                                        String senderName, String body, String subText,
                                        int accentColor, int badgeIcon, boolean messaging,
                                        boolean groupConversation, long postedAtMs) {
        new Thread(() -> {
            Bitmap raw = DuetNotificationArtwork.fetchBitmap(avatarUrl, DuetNotificationArtwork.AVATAR_SIZE_PX);
            if (raw == null) return;
            if (cancelledTokens.contains(id) || !Integer.valueOf(token).equals(notificationTokens.get(id))) return;
            Bitmap circle = DuetNotificationArtwork.circlePhotoAvatar(
                    appContext, raw, accentColor, badgeIcon, DuetNotificationArtwork.AVATAR_SIZE_PX);
            // Prevent a second chime/buzz/heads-up flash when swapping in the photo.
            builder.setOnlyAlertOnce(true);
            builder.setLargeIcon(circle);
            if (messaging) {
                applyMessagingStyle(builder, senderName, body, subText, circle, groupConversation, postedAtMs);
            }
            try {
                if (cancelledTokens.contains(id) || !Integer.valueOf(token).equals(notificationTokens.get(id))) return;
                NotificationManagerCompat.from(appContext).notify(id, builder.build());
            } catch (SecurityException ignored) {
                // Permission revoked mid-flight.
            }
        }).start();
    }

    private static final String PREFS_UPDATE = "duet_update_notification";
    private static final int UPDATE_NOTIFICATION_ID = 902210;

    /** Once per version (native guard too): tap opens the APK install. */
    public static void showUpdate(Context context, String version, String downloadUrl) {
        try {
            if (version == null || version.isEmpty() || downloadUrl == null) return;
            Uri uri = Uri.parse(downloadUrl);
            if (!"https".equals(uri.getScheme())
                    || !"duet-music-app.pages.dev".equals(uri.getHost())
                    || uri.getPath() == null || !uri.getPath().startsWith("/downloads/")) return;
            Context appContext = context.getApplicationContext();
            SharedPreferences prefs = appContext.getSharedPreferences(PREFS_UPDATE, Context.MODE_PRIVATE);
            if (version.equals(prefs.getString("notifiedVersion", ""))) return;
            // Do not mark notified if it cannot show: permission not
            // yet granted (1.0.24 marked it anyway, losing the alert
            // forever) or the master notifications switch is off.
            if (Build.VERSION.SDK_INT >= 33
                    && ContextCompat.checkSelfPermission(appContext,
                            android.Manifest.permission.POST_NOTIFICATIONS)
                            != PackageManager.PERMISSION_GRANTED) return;
            if (!toggleEnabled(appContext, "all")) return;
            // notify() is silently dropped when notifications are off
            // for the app or the updates channel, even with the runtime
            // permission granted. Do not mark notified then either.
            if (!NotificationManagerCompat.from(appContext).areNotificationsEnabled()) return;
            ensureChannels(appContext);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                NotificationManager manager =
                        appContext.getSystemService(NotificationManager.class);
                android.app.NotificationChannel channel = manager != null
                        ? manager.getNotificationChannel("duet_updates") : null;
                if (channel != null
                        && channel.getImportance() == NotificationManager.IMPORTANCE_NONE) return;
            }
            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            PendingIntent pending = PendingIntent.getActivity(
                    appContext, UPDATE_NOTIFICATION_ID, intent,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            NotificationCompat.Builder builder = new NotificationCompat.Builder(appContext, "duet_updates")
                    .setSmallIcon(R.drawable.ic_notification)
                    .setContentTitle("Duet update available")
                    .setContentText("Version " + version + " is ready. Tap to download and install.")
                    .setStyle(new NotificationCompat.BigTextStyle()
                            .bigText("Duet " + version + " is ready. Tap to download the new APK and install it over this one — your sign-in stays."))
                    .setSubText("App update")
                    .setCategory(NotificationCompat.CATEGORY_STATUS)
                    .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                    .setAutoCancel(true)
                    .setContentIntent(pending)
                    .addAction(R.drawable.ic_notification, "Download & install", pending);
            NotificationManagerCompat.from(appContext).notify(UPDATE_NOTIFICATION_ID, builder.build());
            prefs.edit().putString("notifiedVersion", version).apply();
        } catch (Throwable ignored) {
            // Permission denied / malformed: in-app banner still shows.
        }
    }

    public static void cancel(Context context, int id) {
        cancelledTokens.add(id);
        NotificationManagerCompat.from(context).cancel(id);
    }

    // ---- Per-type toggles, synced from JS -------------------------------
    // Toggles live in JS localStorage (duet-notification-prefs); JS mirrors
    // them here via DuetNative.setNotificationPrefs so an FCM push that
    // arrives while the app is killed still respects the user's switches.
    private static final String PREFS_TOGGLES = "duet_notification_toggles";
    private static final String[] TOGGLE_KEYS = {
            "all", "sound", "vibration", "chat", "join", "karaoke", "invites",
            "messages", "followers", "likes", "comments", "events", "social"
    };

    public static void setNotificationPrefs(Context context, String prefsJson) {
        try {
            JSONObject prefs = new JSONObject(prefsJson != null ? prefsJson : "{}");
            SharedPreferences.Editor editor =
                    context.getSharedPreferences(PREFS_TOGGLES, Context.MODE_PRIVATE).edit();
            for (String key : TOGGLE_KEYS) {
                if (prefs.has(key)) editor.putBoolean(key, prefs.optBoolean(key, true));
            }
            editor.apply();
            // Master switch off also removes an update alert already in
            // the shade; the version stays un-notified in JS/native
            // marking only if it never showed, so turning it back on
            // can alert again on the next check.
            if (prefs.has("all") && !prefs.optBoolean("all", true)) {
                NotificationManagerCompat.from(context).cancel(UPDATE_NOTIFICATION_ID);
            }
            // Sound/vibration live on the channels; switch variant set.
            ensureChannels(context);
        } catch (Exception ignored) {
            // Malformed prefs must never crash the bridge; defaults stay on.
        }
    }

    public static boolean toggleEnabled(Context context, String toggle) {
        if (toggle == null || toggle.isEmpty()) return true;
        SharedPreferences prefs =
                context.getSharedPreferences(PREFS_TOGGLES, Context.MODE_PRIVATE);
        if (prefs.contains(toggle)) return prefs.getBoolean(toggle, true);
        // Pre-split prefs: followers/likes/comments inherit the old
        // Social switch, invites inherit Events, so turning Social
        // off before the split stays off after it.
        if ("followers".equals(toggle) || "likes".equals(toggle)
                || "comments".equals(toggle)) {
            return prefs.getBoolean("social", true);
        }
        if ("invites".equals(toggle)) return prefs.getBoolean("events", true);
        return true;
    }

    /**
     * Same hash as notificationId() in androidNotifications.js, so an FCM
     * push and its socket/polling twin share one notification id and
     * replace each other in the shade instead of doubling.
     */
    public static int notificationIdForKey(String key) {
        String text = key != null && !key.isEmpty() ? key : "duet";
        int hash = 0;
        for (int i = 0; i < text.length(); i++) {
            hash = (hash << 5) - hash + text.charAt(i);
        }
        return 10000 + (int) (Math.abs((long) hash) % 900000);
    }

    /**
     * Show one FCM data payload (see pushEventData in
     * server/src/services/pushNotifications.js) through the same builder
     * the JS path uses: same channels/design/actions/tap routing.
     */
    public static void showPush(Context context, Map<String, String> data) {
        try {
            if (!toggleEnabled(context, "all")) return;
            if (!toggleEnabled(context, data.get("toggle"))) return;
            String type = value(data, "type");
            String route = value(data, "route");
            if (!route.startsWith("/") || route.startsWith("//")) route = "/notifications";
            // FCM payloads carry the _v2 id; legacy ids from an older
            // server deploy are normalised onto the chime channels.
            String channel = normalizeChannel(value(data, "channel"));

            JSONObject payload = new JSONObject();
            payload.put("id", notificationIdForKey(value(data, "notificationKey")));
            payload.put("kind", type);
            payload.put("channel", channel);
            payload.put("title", value(data, "title").isEmpty() ? "Duet" : value(data, "title"));
            payload.put("body", value(data, "body"));
            payload.put("subText", value(data, "subText").isEmpty() ? "Duet" : value(data, "subText"));
            payload.put("route", route);
            payload.put("avatar", value(data, "avatar"));

            // Tap-marks-read, same shapes the JS builders emit.
            if ("message".equals(type) && !value(data, "messageId").isEmpty()) {
                JSONObject markRead = new JSONObject();
                markRead.put("kind", "dm");
                markRead.put("handle", value(data, "handle"));
                markRead.put("through", value(data, "messageId"));
                payload.put("markRead", markRead);
            } else if (!value(data, "entryId").isEmpty() && !value(data, "createdAt").isEmpty()) {
                JSONObject markRead = new JSONObject();
                markRead.put("kind", "activity");
                markRead.put("entryId", value(data, "entryId"));
                markRead.put("createdAt", value(data, "createdAt"));
                payload.put("markRead", markRead);
            }

            JSONArray actions = new JSONArray();
            switch (type) {
                case "message": {
                    JSONObject reply = new JSONObject();
                    reply.put("id", "reply-dm");
                    reply.put("label", "Reply");
                    reply.put("reply", true);
                    reply.put("data", new JSONObject().put("handle", value(data, "handle")));
                    actions.put(reply);
                    actions.put(openAction("Open", route));
                    break;
                }
                case "follow": {
                    if (!value(data, "handle").isEmpty()) {
                        JSONObject followBack = new JSONObject();
                        followBack.put("id", "follow-back");
                        followBack.put("label", "Follow back");
                        followBack.put("data", new JSONObject().put("handle", value(data, "handle")));
                        actions.put(followBack);
                    }
                    actions.put(openAction("View profile", route));
                    break;
                }
                case "join": {
                    JSONObject approve = new JSONObject();
                    approve.put("id", "join-approve");
                    approve.put("label", "Approve");
                    approve.put("data", joinData(data));
                    actions.put(approve);
                    JSONObject decline = new JSONObject();
                    decline.put("id", "join-decline");
                    decline.put("label", "Decline");
                    decline.put("data", joinData(data));
                    actions.put(decline);
                    break;
                }
                case "event":
                case "roomInvite":
                    actions.put(openAction("View event", route));
                    break;
                default:
                    actions.put(openAction("View", route));
            }
            payload.put("actions", actions);
            show(context, payload.toString());
        } catch (Exception ignored) {
            // A malformed push must never crash the messaging service.
        }
    }

    private static String value(Map<String, String> data, String key) {
        String value = data.get(key);
        return value != null ? value : "";
    }

    private static JSONObject openAction(String label, String route) throws Exception {
        JSONObject action = new JSONObject();
        action.put("id", "open");
        action.put("label", label);
        action.put("data", new JSONObject().put("route", route));
        return action;
    }

    private static JSONObject joinData(Map<String, String> data) throws Exception {
        JSONObject join = new JSONObject();
        join.put("requestId", value(data, "requestId"));
        join.put("roomCode", value(data, "roomCode"));
        return join;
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

package in.sumitjaiswal.duet;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import androidx.core.app.RemoteInput;
import org.json.JSONObject;

/**
 * Handles notification taps and actions (Reply, Approve, Decline, Sing now,
 * Pass, Follow back, View) from the lock screen / notification bar.
 * The action is queued for JS and Duet is brought to the front, because
 * sending a reply or approving a join needs the live socket/session —
 * nothing is faked as sent from here.
 */
public class DuetNotificationActionReceiver extends BroadcastReceiver {
    public static final String KEY_REPLY_TEXT = "duet_reply_text";

    @Override
    public void onReceive(Context context, Intent intent) {
        // 1.0.30: 6-hourly update-check alarm (replaces WorkManager).
        if (intent != null
                && DuetUpdateWorker.ACTION_UPDATE_CHECK.equals(intent.getAction())) {
            try {
                DuetUpdateWorker.checkNow(context);
                // Re-arm: inexact repeating already repeats, but re-arming
                // also recovers after OEM alarm clearing.
                DuetUpdateWorker.schedule(context);
            } catch (Throwable ignored) {
            }
            return;
        }
        try {
            int notificationId = intent.getIntExtra("notificationId", 0);
            String actionJson = intent.getStringExtra(DuetNotifications.EXTRA_ACTION_JSON);
            JSONObject action = actionJson != null ? new JSONObject(actionJson) : new JSONObject();

            Bundle remoteInput = RemoteInput.getResultsFromIntent(intent);
            if (remoteInput != null) {
                CharSequence reply = remoteInput.getCharSequence(KEY_REPLY_TEXT);
                if (reply != null) action.put("replyText", reply.toString());
            }
            action.put("at", System.currentTimeMillis());

            DuetNotifications.queueAction(context, action);
            if (notificationId != 0) DuetNotifications.cancel(context, notificationId);
        } catch (Exception ignored) {
            // A broken action must not crash the receiver.
        }
    }
}

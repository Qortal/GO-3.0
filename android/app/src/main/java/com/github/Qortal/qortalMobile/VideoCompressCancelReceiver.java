package com.github.Qortal.qortalMobile;

import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Cancel on the video compression notification. Not exported: only GO's own
 * PendingIntent (explicit component) reaches it.
 */
public class VideoCompressCancelReceiver extends BroadcastReceiver {
    static final String ACTION_CANCEL = "com.github.Qortal.qortalMobile.video.CANCEL_COMPRESS";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !ACTION_CANCEL.equals(intent.getAction())) return;
        if (VideoCompressPlugin.cancelFromNotification()) return;
        // Nothing compresses any more (GO was closed by the system mid-way):
        // nothing would ever update this notification, so take it away.
        NotificationManager manager =
                (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) manager.cancel(VideoCompressPlugin.NOTIFICATION_ID);
    }
}

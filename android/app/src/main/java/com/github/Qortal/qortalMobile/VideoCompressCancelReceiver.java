package com.github.Qortal.qortalMobile;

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
        VideoCompressPlugin.cancelFromNotification();
    }
}

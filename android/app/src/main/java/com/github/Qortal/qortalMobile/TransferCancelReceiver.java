package com.github.Qortal.qortalMobile;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Cancel on the notification of a file being saved. Not exported: only GO's
 * own PendingIntent (explicit component) reaches it.
 */
public class TransferCancelReceiver extends BroadcastReceiver {
    static final String ACTION_CANCEL = "com.github.Qortal.qortalMobile.transfer.CANCEL";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !ACTION_CANCEL.equals(intent.getAction())) return;
        String transferId = intent.getStringExtra(QortalForegroundService.EXTRA_TRANSFER_ID);
        if (transferId == null || transferId.isEmpty()) return;
        DocumentDownloads.get(context).cancel(transferId);
        // The node may still be gathering the file: that is the page's to end.
        FileWriter.onTransferCancelled(context, transferId);
        // Unless it came too late, and the entry tells of the saved file by now.
        QortalForegroundService.removeOngoingTransfer(context, transferId);
    }
}

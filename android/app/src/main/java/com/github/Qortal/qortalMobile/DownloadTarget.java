package com.github.Qortal.qortalMobile;

import java.io.IOException;

/**
 * Where a download is written. It is not under its own name before every byte
 * is in, and nothing half done is left when the download ends without its
 * file. An earlier file of that name stays: the new one gets a number.
 */
interface DownloadTarget extends ResumableDownload.Target {
    /** What to delete if GO's process ends first: a path, or a content:// address. */
    String unfinished();

    /** Gives the complete file its name. Returns its path, or its content:// address. */
    String publish() throws IOException;

    /** Removes what was written. Does nothing once the file is published. */
    void discard();
}

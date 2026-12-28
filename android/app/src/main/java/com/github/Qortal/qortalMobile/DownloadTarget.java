package com.github.Qortal.qortalMobile;

import java.io.IOException;

/**
 * Where a download is written. It is not under its own name before every byte
 * is in, and nothing half done is left when the download ends without its
 * file. An earlier file of that name stays: the new one gets a number.
 */
interface DownloadTarget extends ResumableDownload.Target {
    /**
     * What to delete if GO's process ends first: a path, or a content:// address.
     * Null for one that stays, for a later download to go on from.
     */
    String unfinished();

    /** Lets {@code download} go on from what an earlier one left here. */
    default void handOver(ResumableDownload download) throws IOException {}

    /** Gives the complete file its name. Returns its path, or its content:// address. */
    String publish() throws IOException;

    /**
     * Removes what was written, unless it is kept for later (see
     * {@link #unfinished}). Does nothing once the file is published.
     */
    void discard();
}

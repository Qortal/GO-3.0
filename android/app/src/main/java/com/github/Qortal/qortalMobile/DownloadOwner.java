package com.github.Qortal.qortalMobile;

import java.util.function.Consumer;

/**
 * Who follows a download ({@link DocumentDownloads}), and until when it can be
 * cancelled: rules without Android types, so the JVM unit tests can check them.
 *
 * <p>Pages come and go, and a person cancels, on other threads than the one
 * that ends the download. Whatever comes first counts: a file is either saved
 * or cancelled, and its end is drawn in the notification tray once, by the
 * page or without it.
 *
 * @param <P> the page that asked for the download
 */
final class DownloadOwner<P> {
    private volatile P page;
    private boolean cancelled;
    private boolean complete;
    private boolean ended;
    /** Draws the end, while the page that was told of it has not. */
    private Runnable untold;
    private boolean toldWithoutPage;

    DownloadOwner(P page) {
        this.page = page;
    }

    /** Null once it is gone. */
    P page() {
        return page;
    }

    /** Returns false when the file is complete: too late. */
    synchronized boolean cancel() {
        if (complete) return false;
        cancelled = true;
        return true;
    }

    /** The whole file is here. Returns false when it was cancelled before. */
    synchronized boolean complete() {
        if (cancelled) return false;
        complete = true;
        return true;
    }

    /** The page is gone; {@code follow} draws the download in the tray instead. */
    synchronized void leave(Runnable follow) {
        if (page == null || cancelled) return;
        page = null;
        if (ended) tellEnd();
        else follow.run();
    }

    /** As the {@code follow} of {@link #leave}, for a download that has no page already. */
    synchronized void drawAgain(Runnable follow) {
        if (page == null && !cancelled && !ended) follow.run();
    }

    /** A new page follows the download that goes on without one. */
    synchronized boolean takeUp(P next, Consumer<P> greet) {
        if (page != null || cancelled || ended) return false;
        page = next;
        greet.accept(next);
        return true;
    }

    /**
     * Nothing follows from here on.
     *
     * @param tell draws the end in the tray: now when no page is there to do
     *     it, else when the page goes first or takes too long ({@link #tellEnd})
     * @return the page to answer, or null
     */
    synchronized P end(Runnable tell) {
        ended = true;
        if (!cancelled) untold = tell;
        if (page == null) tellEnd();
        return page;
    }

    /** Draws the end, unless the page has done it. */
    synchronized void tellEnd() {
        if (untold == null) return;
        Runnable tell = untold;
        untold = null;
        toldWithoutPage = true;
        tell.run();
    }

    /**
     * A page draws this download in the tray.
     *
     * @param last it draws its end, or takes the entry away
     * @return false when it is not the page's to draw: nobody there follows it,
     *     or its end was drawn without the page
     */
    synchronized boolean pageDraws(boolean last) {
        if (cancelled) return true;
        if (page == null || toldWithoutPage) return false;
        if (last) untold = null;
        return true;
    }
}

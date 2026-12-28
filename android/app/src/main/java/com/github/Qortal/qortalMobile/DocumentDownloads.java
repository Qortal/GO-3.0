package com.github.Qortal.qortalMobile;

import android.content.ContentResolver;
import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;

import java.io.File;
import java.io.IOException;
import java.util.Collections;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Files GO itself downloads from the node: into Documents
 * ({@link FileWriter#downloadToDocuments}), and its own update
 * ({@link AppUpdatePlugin}).
 *
 * <p>A download belongs to the app, not to the page that asked for it. It goes
 * on after a broken connection ({@link ResumableDownload}), with the screen
 * off, and when Android has ended the page's process: from then on its entry
 * in the notification tray is drawn here. While bytes are asked for or come in
 * it keeps the phone and the page awake, in a long wait it does not; a new
 * network or the person opening GO wakes it.
 *
 * <p>Nothing half done stays in Documents: a download that ends without its
 * file removes what it wrote, and what a killed process left is removed at the
 * next start. The half of an update stays in GO's cache ({@link UpdateFile}).
 * Nor does an entry in the tray that says "going on" when nothing is.
 */
final class DocumentDownloads {
    private static final String TAG = "DocumentDownloads";
    /** The unfinished files, by a key of their download. */
    private static final String PREFS = "go_unfinished_downloads";
    /** More wait their turn ({@link Turns}). */
    private static final int AT_ONCE = 3;
    /** A node out of reach this long, with a network there, lets another download try. */
    private static final long LEND_TURN_AFTER_MS = 60_000L;
    /** Waiting takes a thread too. */
    private static final int THREADS = 12;
    private static final long IDLE_THREAD_SECONDS = 30L;
    /** The hold on the phone is renewed once it can be this much longer. */
    private static final long HOLD_STEP_MS = 15_000L;
    /** For the page to take in what it is told, and answer the Q-App. */
    static final long PAGE_ANSWER_MS = 15_000L;
    /** A page that has not drawn the end of a download by then may never: less than the above. */
    private static final long PAGE_DRAWS_WITHIN_MS = 10_000L;
    /** What a page that is gone asked for last is drawn by then. */
    private static final long LATE_NEWS_MS = 2_000L;
    /** Holds the phone awake for the page; each download has a hold of its own. */
    static final Object FOR_PAGE = "page";
    /** {@link Object#wait} does not count while the phone sleeps: look at the clock this often. */
    private static final long WAIT_STEP_MS = 5_000L;

    /** What to download, and what to call it. */
    static final class Order {
        String url;
        String apiKey;
        String name;
        /** Folder in Documents, or "". */
        String folder;
        String mimeType;
        /** Null for Documents. */
        Place place;
        /** The file is an HTML page itself (see {@link NodeFileSource}). */
        boolean webPage;
        /** See {@link ResumableDownload.Terms}. */
        boolean nodeHasFile;
        long atLeastBytes;
        /** Null for a file saved without a word. */
        Tray tray;
    }

    /** A place other than Documents, with rules of its own; for an order with a {@link Tray}. */
    interface Place extends RedirectPolicy.AddressCheck {
        /** The file, which may hold a part from an earlier download. */
        DownloadTarget open() throws IOException;
    }

    /** A download's entry in the notification tray, with its words in GO's language. */
    static final class Tray {
        String transferId;
        String savingTitle;
        String savedTitle;
        String failedTitle;
        String cancelLabel;
    }

    /** The page that asked for a download. Called on the download's thread. */
    interface Page {
        void onProgress(long written, long total);

        void onWaiting(boolean waiting, long written, long total);

        /** @param target path or content:// address of the file */
        void onSaved(String target, long bytes);

        void onFailed(ResumableDownload.Failure failure);
    }

    private static DocumentDownloads instance;

    static synchronized DocumentDownloads get(Context context) {
        if (instance == null) instance = new DocumentDownloads(context.getApplicationContext());
        return instance;
    }

    private final Context appContext;
    private final SharedPreferences unfinished;
    private final Set<Job> jobs = ConcurrentHashMap.newKeySet();
    /** Ended, and the page was told, whose turn it is to draw that. By their transfer id. */
    private final Map<String, Job> ended = new ConcurrentHashMap<>();
    private final AtomicInteger places = new AtomicInteger();
    private final Turns turns = new Turns(AT_ONCE);
    private final AtomicInteger nudges = new AtomicInteger();
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ThreadPoolExecutor downloads = pool(THREADS);
    /** Closing a connection may not run on the main thread. */
    private final ThreadPoolExecutor signals = pool(1);

    private DocumentDownloads(Context appContext) {
        this.appContext = appContext;
        this.unfinished = appContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static ThreadPoolExecutor pool(int threads) {
        ThreadPoolExecutor pool = new ThreadPoolExecutor(
            threads, threads, IDLE_THREAD_SECONDS, TimeUnit.SECONDS, new LinkedBlockingQueue<>()
        );
        pool.allowCoreThreadTimeOut(true);
        return pool;
    }

    void start(Order order, Page page) {
        for (Job running : jobs) {
            if (running.takeUp(order, page)) return;
        }
        // It goes on from what an earlier one saved: only one may write there.
        if (order.place != null) cancel(order.tray.transferId);
        Job job = new Job(order, page);
        if (order.tray != null) ended.remove(order.tray.transferId);
        jobs.add(job);
        notePending();
        downloads.execute(job);
    }

    private synchronized void notePending() {
        BackgroundKeepAlive.get(appContext).setDownloadsPending(!jobs.isEmpty());
    }

    /**
     * Ends the downloads shown under this entry of the tray.
     *
     * @return false when there is none, or its file is saved already
     */
    boolean cancel(String transferId) {
        boolean cancelled = false;
        for (Job job : jobs) {
            if (job.isShownAs(transferId) && cancel(job)) cancelled = true;
        }
        return cancelled;
    }

    /** GO was swiped away: it stops, and so do its downloads and those of its page. */
    void cancelAll() {
        for (Job job : jobs) cancel(job);
        QortalForegroundService.removeOngoingTransfers(appContext, Collections.emptySet());
    }

    private boolean cancel(Job job) {
        if (!job.owner.cancel()) return false;
        // The rest may take a while, when a connection hangs.
        if (job.order.tray != null) {
            QortalForegroundService.removeTransfer(appContext, job.order.tray.transferId);
        }
        signals.execute(() -> {
            job.download.cancel();
            // One that no thread was free for yet has none to end it.
            if (downloads.remove(job)) job.run();
        });
        return true;
    }

    /**
     * The page was closed, reloaded or ended by Android. Nobody there waits
     * for these downloads any more; they go on all the same. What the page did
     * by itself, like watching the node gather a file, ends with it.
     */
    void onPageGone() {
        for (Job job : jobs) job.owner.leave(job::showSavingInTray);
        for (Job job : ended.values()) job.owner.leave(job::showSavingInTray);
        ended.clear();
        removeOrphansFromTray();
        main.postDelayed(this::removeOrphansFromTray, LATE_NEWS_MS);
    }

    /** Only the service draws in the tray: until now it could not. */
    void onServiceStarted() {
        for (Job job : jobs) job.owner.drawAgain(job::showSavingInTray);
    }

    private void removeOrphansFromTray() {
        Set<String> goingOn = new HashSet<>();
        for (Job job : jobs) {
            if (job.order.tray != null) goingOn.add(job.order.tray.transferId);
        }
        QortalForegroundService.removeOngoingTransfers(appContext, goingOn);
    }

    /**
     * The page draws a transfer in the tray, or takes it out.
     *
     * @param ongoing false when it is over
     * @return false when that entry is not the page's to change
     */
    boolean pageDraws(String transferId, boolean ongoing) {
        boolean draws = true;
        for (Job job : jobs) {
            if (job.isShownAs(transferId)) draws &= job.owner.pageDraws(!ongoing);
        }
        Job job = ongoing ? ended.get(transferId) : ended.remove(transferId);
        if (job != null) draws &= job.owner.pageDraws(!ongoing);
        return draws;
    }

    /** Another network took over, or one is back: whatever is open belongs to the old one. */
    void onNetworkArrived() {
        nudges.incrementAndGet();
        if (jobs.isEmpty()) return;
        BackgroundKeepAlive.get(appContext).holdForDownload(FOR_PAGE, PAGE_ANSWER_MS);
        signals.execute(() -> {
            for (Job job : jobs) {
                job.download.reconnect();
                job.link.nudge();
            }
        });
    }

    /** Whoever opens GO to look at a waiting download sees it try. */
    void onGoOpened() {
        nudges.incrementAndGet();
        for (Job job : jobs) job.link.nudge();
    }

    /** No network: tell the person at once, not when the read times out. */
    void onNetworkLost() {
        if (jobs.isEmpty()) return;
        signals.execute(() -> {
            for (Job job : jobs) job.download.reconnect();
        });
    }

    /** Removes what downloads left behind that ended with GO's process. */
    void removeLeftovers() {
        signals.execute(() -> {
            for (Map.Entry<String, ?> entry : unfinished.getAll().entrySet()) {
                String key = entry.getKey();
                if (isRunning(key)) continue;
                try {
                    if (!deleteUnfinished(String.valueOf(entry.getValue()))) continue;
                } catch (RuntimeException e) {
                    Log.w(TAG, "could not remove an unfinished download", e);
                    continue;
                }
                unfinished.edit().remove(key).apply();
            }
            removeOrphansFromTray();
        });
    }

    /** Whether a download is on its way under this entry of the tray. */
    boolean isGoingOn(String transferId) {
        for (Job job : jobs) {
            if (job.isShownAs(transferId)) return true;
        }
        return false;
    }

    private boolean isRunning(String key) {
        for (Job job : jobs) {
            if (job.key.equals(key)) return true;
        }
        return false;
    }

    /** False when it is still there, as without the storage permission. */
    private boolean deleteUnfinished(String file) {
        if (file.startsWith("content://")) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                MediaStoreFile.deleteUnfinished(appContext.getContentResolver(), Uri.parse(file));
            }
        } else if (PartFile.isPartFile(file)) {
            File part = new File(file);
            return part.delete() || !part.exists();
        }
        return true;
    }

    private DownloadTarget createFile(Order order) throws IOException {
        if (order.place != null) return order.place.open();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentResolver resolver = appContext.getContentResolver();
            String path = Environment.DIRECTORY_DOCUMENTS
                + (order.folder.isEmpty() ? "" : "/" + order.folder) + "/";
            return new MediaStoreFile(
                resolver, order.name, path, FileWriter.mediaStoreMimeType(order.name, order.mimeType)
            );
        }
        File documents = Environment.getExternalStoragePublicDirectory(
            Environment.DIRECTORY_DOCUMENTS
        );
        File folder = order.folder.isEmpty() ? documents : new File(documents, order.folder);
        if (!folder.isDirectory() && !folder.mkdirs() && !folder.isDirectory()) {
            throw new IOException("Failed to create " + folder.getName() + " directory");
        }
        return new PartFile(new File(folder, order.name));
    }

    /** One download, from its start to its end. */
    private final class Job
        implements Runnable, ResumableDownload.Target, ResumableDownload.Listener {
        final String key = UUID.randomUUID().toString();
        final Order order;
        final PhoneLink link = new PhoneLink();
        final ResumableDownload download;
        final DownloadOwner<Page> owner;
        private volatile boolean waiting;
        private long waitingSince;
        private volatile long written;
        private volatile long total;
        /** Made when the first bytes come: a refused download leaves no trace. */
        private DownloadTarget file;
        private long heldUntil;

        Job(Order order, Page page) {
            this.order = order;
            this.owner = new DownloadOwner<>(page);
            this.download = new ResumableDownload(
                new NodeFileSource(order.url, order.apiKey, order.webPage, order.place),
                this,
                link,
                this,
                new ResumableDownload.Terms(
                    order.nodeHasFile,
                    order.atLeastBytes,
                    order.tray == null
                        ? DownloadResumePolicy.GIVE_UP_UNSEEN_MS
                        : DownloadResumePolicy.GIVE_UP_AFTER_MS
                )
            );
        }

        /** The phone's network, and this download's turn. */
        final class PhoneLink implements ResumableDownload.Link {
            private final int place = places.incrementAndGet();
            private volatile boolean over;
            private boolean hasTurn;

            @Override
            public long now() {
                return SystemClock.elapsedRealtime();
            }

            @Override
            public boolean online() {
                return DeviceNetwork.isAvailable(appContext);
            }

            @Override
            public int nudges() {
                return nudges.get();
            }

            @Override
            public void await(long ms, int seenNudges) throws InterruptedException {
                boolean lend =
                    waiting && online() && now() - waitingSince >= LEND_TURN_AFTER_MS;
                if (lend) giveTurn();
                pause(ms, seenNudges);
                if (lend) takeTurn();
            }

            private synchronized void pause(long ms, int seenNudges) throws InterruptedException {
                long until = now() + ms;
                while (!over && nudges.get() == seenNudges) {
                    long left = until - now();
                    if (left <= 0) return;
                    wait(Math.min(left, WAIT_STEP_MS));
                }
            }

            @Override
            public void endWaits() {
                over = true;
                nudge();
                turns.lookAgain();
            }

            synchronized void nudge() {
                notifyAll();
            }

            /** One that nobody sees waiting does not have to. */
            void takeTurn() throws InterruptedException {
                turns.take(place, () -> over || order.tray == null);
                hasTurn = true;
            }

            void giveTurn() {
                if (hasTurn) turns.give();
                hasTurn = false;
            }
        }

        @Override
        public void run() {
            String saved = null;
            long bytes = 0;
            ResumableDownload.Failure failure = null;
            try {
                link.takeTurn();
                if (order.place != null && !download.isCancelled()) {
                    file().handOver(download);
                }
                bytes = download.run();
                if (!owner.complete()) {
                    throw new ResumableDownload.Failure(
                        ResumableDownload.Reason.CANCELLED, 0, null
                    );
                }
                saved = file().publish();
            } catch (ResumableDownload.Failure e) {
                failure = e;
            } catch (InterruptedException e) {
                failure = new ResumableDownload.Failure(ResumableDownload.Reason.CANCELLED, 0, e);
            } catch (ResumableDownload.Refused e) {
                failure = new ResumableDownload.Failure(ResumableDownload.Reason.REFUSED, 0, e);
            } catch (IOException | RuntimeException e) {
                failure = new ResumableDownload.Failure(ResumableDownload.Reason.STORAGE, 0, e);
            }
            if (file != null) discard(file);
            link.giveTurn();

            BackgroundKeepAlive keepAlive = BackgroundKeepAlive.get(appContext);
            keepAlive.holdForDownload(FOR_PAGE, PAGE_ANSWER_MS);
            Page page = end(saved, failure);
            jobs.remove(this);
            unfinished.edit().remove(key).apply();
            keepAlive.endDownloadHold(this);
            notePending();
            if (page == null) return;
            if (saved != null) page.onSaved(saved, bytes);
            else page.onFailed(failure);
        }

        /**
         * Sees to it that the tray says how it ended. Before the download is
         * gone from {@link #jobs}: a page that goes meanwhile is noticed in one
         * place or the other.
         *
         * @return the page to answer, or null
         */
        private Page end(String saved, ResumableDownload.Failure failure) {
            if (order.tray == null) return owner.end(() -> {});
            String transferId = order.tray.transferId;
            ended.put(transferId, this);
            Page page = owner.end(() -> showEndInTray(saved));
            if (page == null) {
                ended.remove(transferId, this);
            } else if (pageGoesOn(failure)) {
                owner.pageDraws(true);
                ended.remove(transferId, this);
            } else {
                main.postDelayed(owner::tellEnd, PAGE_DRAWS_WITHIN_MS);
            }
            return page;
        }

        /** The node lacks some of the file: the page watches it gather that, and asks again. */
        private boolean pageGoesOn(ResumableDownload.Failure failure) {
            return failure != null
                && failure.reason == ResumableDownload.Reason.NODE_ERROR
                && !order.nodeHasFile;
        }

        boolean isShownAs(String transferId) {
            return order.tray != null && order.tray.transferId.equals(transferId);
        }

        /**
         * A new page asks for the file this download fetches for one that is
         * gone: the new page gets it, instead of fetching it a second time.
         */
        boolean takeUp(Order asked, Page page) {
            return isFor(asked)
                && owner.takeUp(page, next -> next.onWaiting(waiting, written, total));
        }

        private boolean isFor(Order asked) {
            return asked.tray != null
                && isShownAs(asked.tray.transferId)
                && order.url.equals(asked.url)
                && order.folder.equals(asked.folder)
                && order.name.equals(asked.name);
        }

        private void discard(DownloadTarget unfinishedFile) {
            try {
                unfinishedFile.discard();
            } catch (RuntimeException e) {
                Log.w(TAG, "could not remove an unfinished download", e);
            }
        }

        private DownloadTarget file() throws IOException {
            if (file == null) {
                try {
                    file = createFile(order);
                } catch (RuntimeException refused) {
                    throw new IOException(refused.getMessage(), refused);
                }
                // For removeLeftovers, should GO's process end before this does.
                String leftover = file.unfinished();
                if (leftover != null) unfinished.edit().putString(key, leftover).apply();
            }
            return file;
        }

        @Override
        public void write(byte[] buffer, int offset, int length) throws IOException {
            file().write(buffer, offset, length);
        }

        @Override
        public void restart() throws IOException {
            if (file != null) file.restart();
        }

        @Override
        public void onBusy(int upToMs) {
            long until = SystemClock.elapsedRealtime() + upToMs;
            if (until < heldUntil + HOLD_STEP_MS) return;
            heldUntil = until;
            BackgroundKeepAlive.get(appContext).holdForDownload(this, upToMs);
        }

        @Override
        public void onResting() {
            heldUntil = 0;
            BackgroundKeepAlive.get(appContext).endDownloadHold(this);
        }

        @Override
        public void onProgress(long nowWritten, long nowTotal) {
            written = nowWritten;
            total = nowTotal;
            Page page = owner.page();
            if (page != null) page.onProgress(nowWritten, nowTotal);
        }

        @Override
        public void onWaiting(boolean nowWaiting, long nowWritten, long nowTotal) {
            Log.i(TAG, nowWaiting ? "waiting for a connection" : "going on after a break");
            if (nowWaiting && !waiting) waitingSince = SystemClock.elapsedRealtime();
            waiting = nowWaiting;
            written = nowWritten;
            total = nowTotal;
            Page page = owner.page();
            if (page != null) page.onWaiting(nowWaiting, nowWritten, nowTotal);
        }

        /** Without the page there is nobody to count along: a bar that only moves. */
        private void showSavingInTray() {
            Tray tray = order.tray;
            if (tray == null) return;
            QortalForegroundService.showTransferWithoutPage(
                appContext, tray.transferId, tray.savingTitle, -1, true, null, null, tray.cancelLabel
            );
        }

        private void showEndInTray(String saved) {
            Tray tray = order.tray;
            if (tray == null) return;
            QortalForegroundService.showTransferWithoutPage(
                appContext,
                tray.transferId,
                saved != null ? tray.savedTitle : tray.failedTitle,
                -2,
                false,
                saved,
                order.mimeType,
                null
            );
        }
    }
}

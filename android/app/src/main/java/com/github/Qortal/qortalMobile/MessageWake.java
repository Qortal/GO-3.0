package com.github.Qortal.qortalMobile;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;

import java.util.Collection;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;

import org.json.JSONException;
import org.json.JSONObject;

/**
 * Wakes the page for a friend's direct message while GO is off screen.
 *
 * On battery Chromium freezes the page 60 s after GO leaves the screen, and
 * the chat engine with it: a friend's message then reaches the phone, but
 * nothing fetches it. Python and the presence reader keep running, so the
 * reader looks at each frame here ({@link #sniffPresenceFrame}), and a signed
 * announcement of a friend lets the page run for a moment
 * ({@link BackgroundKeepAlive#setMessageWakeUntil}). The page fetches the
 * message, alerts as usual and reports back, which ends the wake early
 * (src/hooks/useMessageWake.ts). When it does not in time, a plain alert is
 * posted here: the page could not reach the sender, or did not wake up.
 *
 * The rules are in {@link MessageWakePolicy}. The log lines never name a
 * person or an address.
 */
public final class MessageWake {
    private static final String TAG = "QortalMessageWake";
    /** Keeps the CPU up until the main thread has begun the wake. */
    private static final long HANDOVER_LOCK_MS = 5_000L;

    /** The plugin that forwards to the page (QortalBackgroundPlugin). */
    public interface Listener {
        /** Fetch the event {@code cursor} (may be empty) of the chat with {@code from}. Main thread. */
        void onMessageWake(String from, String cursor);

        /** A plain alert for that event is in the tray. Main thread. */
        void onPlainAlertPosted(String from, String cursor);
    }

    private static volatile MessageWake instance;

    public static MessageWake get(Context context) {
        MessageWake local = instance;
        if (local != null) return local;
        synchronized (MessageWake.class) {
            if (instance == null) instance = new MessageWake(context.getApplicationContext());
            return instance;
        }
    }

    /**
     * Presence reader thread: one Python frame. All but announcements stop at
     * a plain text check. Never throws.
     */
    public static void sniffPresenceFrame(String frame) {
        MessageWake wake = instance;
        if (wake == null || !DmAnnouncement.mayBeAnnouncement(frame)) return;
        try {
            wake.onAnnouncementFrame(frame);
        } catch (JSONException | RuntimeException error) {
            Log.w(TAG, "Announcement not handled: " + error.getClass().getSimpleName());
        }
    }

    /** GO came on screen: the page runs anyway. */
    static void onScreen() {
        MessageWake wake = instance;
        if (wake == null) return;
        synchronized (wake.policy) {
            wake.policy.onScreen();
        }
        wake.applyWake();
    }

    /** Nobody is signed in any more. */
    static void onSessionEnded() {
        MessageWake wake = instance;
        if (wake == null) return;
        synchronized (wake.policy) {
            wake.policy.clear();
        }
        wake.applyWake();
    }

    private final Context app;
    private final Handler main = new Handler(Looper.getMainLooper());
    /** Reader thread, main thread and the plugin thread; guarded by itself. */
    private final MessageWakePolicy policy = new MessageWakePolicy();
    private final Runnable plainAlertRunnable = this::postPlainAlerts;
    private volatile Listener listener;

    private MessageWake(Context app) {
        this.app = app;
    }

    public void setListener(Listener next) {
        listener = next;
    }

    public void clearListener(Listener current) {
        if (listener == current) listener = null;
    }

    /** See {@link MessageWakePolicy#setContext}. */
    public void setContext(
        String address,
        boolean alertsOn,
        Collection<MessageWakePolicy.Friend> friends,
        Map<String, String> newest
    ) {
        synchronized (policy) {
            policy.setContext(address, alertsOn, friends, newest);
        }
        applyWake();
    }

    /** The page's answer to {@link Listener#onMessageWake} (MessageWakePolicy.RESULT_*). */
    public void onPageResult(String from, String cursor, String result) {
        long sinceMs;
        synchronized (policy) {
            sinceMs = policy.onPageResult(from, cursor, result, SystemClock.elapsedRealtime());
        }
        if (sinceMs < 0) return;
        Log.i(TAG, "Wake result: " + result + " after " + sinceMs + " ms");
        applyWake();
        main.post(plainAlertRunnable);
    }

    /**
     * The page posts an alert of its own; {@code alertTag} says for which chat
     * (may be null). Whether it only takes the place of a plain alert that
     * just sounded.
     */
    static boolean onPageAlert(String alertTag) {
        MessageWake wake = instance;
        if (wake == null || alertTag == null) return false;
        if (!alertTag.startsWith(MessageWakePolicy.ALERT_TAG_PREFIX)) return false;
        String address = alertTag.substring(MessageWakePolicy.ALERT_TAG_PREFIX.length());
        synchronized (wake.policy) {
            return wake.policy.onPageAlert(address, SystemClock.elapsedRealtime());
        }
    }

    private void onAnnouncementFrame(String frame) throws JSONException {
        JSONObject payload = new JSONObject(frame).optJSONObject("payload");
        JSONObject wire = payload == null ? null : payload.optJSONObject("wire");
        if (wire == null || !"RCHAT".equals(wire.optString("t"))) return;
        if (!"dm_notify".equals(wire.optString("k"))) return;
        DmAnnouncement announcement = DmAnnouncement.parse(fields(wire.optJSONObject("d")));
        if (announcement == null) return;

        boolean needsWake = BackgroundKeepAlive.get(app).messageNeedsWake();
        MessageWakePolicy.Friend friend;
        synchronized (policy) {
            friend = policy.candidate(
                announcement,
                payload.optString("peerPresenceHash"),
                needsWake,
                SystemClock.elapsedRealtime(),
                System.currentTimeMillis()
            );
        }
        if (friend == null) {
            // Nearly always the repeat of an event the phone has. Without this
            // line a quiet log looks as if nothing had reached the phone.
            if (needsWake) Log.d(TAG, "Announcement seen: nothing to do");
            return;
        }
        boolean genuine = ReticulumPlugin.verifySignature(
            announcement.publicKey,
            announcement.signature,
            announcement.signedText(friend.address)
        );
        Log.i(TAG, "Announcement seen: " + (genuine ? "signature ok" : "signature refused"));
        if (!genuine) return;
        boolean wake;
        boolean alertPlanned;
        synchronized (policy) {
            // GO may have come on screen meanwhile. It says so before it
            // clears the policy, so under this lock nothing slips in after.
            if (!BackgroundKeepAlive.get(app).messageNeedsWake()) {
                Log.i(TAG, "No wake: the page runs anyway");
                return;
            }
            wake = policy.admit(friend, announcement.cursor, SystemClock.elapsedRealtime());
            alertPlanned = policy.nextPlainAlertAtMs() >= 0;
        }
        if (wake || alertPlanned) holdCpuForHandover();
        main.post(plainAlertRunnable);
        if (!wake) {
            Log.i(TAG, "No wake: tried or awake too often in the past hour");
            return;
        }
        main.post(() -> {
            Log.i(TAG, "Wake started");
            applyWake();
            Listener current = listener;
            if (current != null) current.onMessageWake(friend.address, announcement.cursor);
        });
    }

    /** Posts what is due and waits for the next one. Main thread. */
    private void postPlainAlerts() {
        long now = SystemClock.elapsedRealtime();
        List<MessageWakePolicy.PlainAlert> due;
        long nextAtMs;
        // First: a run posted from here on may be for an alert not seen below.
        main.removeCallbacks(plainAlertRunnable);
        synchronized (policy) {
            due = policy.takePlainAlerts(now);
            nextAtMs = policy.nextPlainAlertAtMs();
        }
        if (nextAtMs >= 0) main.postDelayed(plainAlertRunnable, nextAtMs - now);
        for (MessageWakePolicy.PlainAlert alert : due) {
            String from = alert.friend.address;
            QortalForegroundService.showPlainMessageAlert(
                app, alert.account, from, alert.friend.name, alert.cursor, alert.quiet);
            Log.i(TAG, "Plain alert posted" + (alert.quiet ? " (quiet)" : ""));
            Listener current = listener;
            if (current != null) current.onPlainAlertPosted(from, alert.cursor);
        }
    }

    private void applyWake() {
        // Under the lock: another thread's newer end must not be overwritten.
        synchronized (policy) {
            BackgroundKeepAlive.get(app).setMessageWakeUntil(policy.wakeUntilMs());
        }
    }

    /**
     * The phone may sleep on as soon as this thread waits for the next frame;
     * the wake's own lock is taken on the main thread (BackgroundKeepAlive).
     */
    private void holdCpuForHandover() {
        PowerManager power = (PowerManager) app.getSystemService(Context.POWER_SERVICE);
        if (power == null) return;
        try {
            PowerManager.WakeLock lock =
                power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "QortalGo:messageWake");
            lock.setReferenceCounted(false);
            lock.acquire(HANDOVER_LOCK_MS);
        } catch (RuntimeException error) {
            Log.w(TAG, "Wake lock unavailable", error);
        }
    }

    private static Map<String, Object> fields(JSONObject object) {
        if (object == null) return null;
        Map<String, Object> out = new HashMap<>();
        for (Iterator<String> keys = object.keys(); keys.hasNext(); ) {
            String key = keys.next();
            if (!object.isNull(key)) out.put(key, object.opt(key));
        }
        return out;
    }
}

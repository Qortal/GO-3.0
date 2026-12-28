package com.github.Qortal.qortalMobile;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Log;

/**
 * GO's time, one for the whole app.
 *
 * Peers refuse what is dated more than about half a minute off, so a phone
 * whose clock was set by hand (a traveller who changed the time instead of the
 * time zone) can neither chat nor call. The page asks the node for the time
 * ({@link #setReading}); GO then goes by that where the phone is wrong
 * ({@link GoClockPolicy#corrects}). The page and the Python bridge get the
 * same correction from here.
 *
 * The true time is kept against the time since boot, which nobody can set.
 * Setting the phone's clock while GO runs, or while it is closed, therefore
 * needs no new reading; a restart of the phone does.
 *
 * Use {@link #now} for times a peer or the page judges. Ages of files and
 * notification times belong to the phone's clock, System.currentTimeMillis().
 */
public final class GoClock {
    private static final String TAG = "QortalGoClock";
    private static final String PREFS = "qortal_go_clock";
    private static final String KEY_BOOT = "boot";
    private static final String KEY_TRUE_ANCHOR = "true_anchor";
    private static final String KEY_CONFIRMED = "confirmed";

    /** GO's time changed other than by {@link #setReading}. Any thread. */
    public interface Listener {
        /** {@code stepMs}: how far {@link #now} moved; 0 when the correction made up for it. */
        void onClockChanged(GoClockPolicy.State state, long stepMs);
    }

    private static volatile GoClock instance;

    public static GoClock get(Context context) {
        GoClock local = instance;
        if (local != null) return local;
        synchronized (GoClock.class) {
            if (instance == null) {
                instance = new GoClock(context.getApplicationContext());
            }
            return instance;
        }
    }

    private final Context appContext;
    private final SharedPreferences prefs;
    /** Replaced under {@code this}; read from anywhere. */
    private volatile GoClockPolicy.State state;
    private Listener listener;

    private GoClock(Context appContext) {
        this.appContext = appContext;
        this.prefs = appContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        int boot = bootCount();
        boolean known = boot > 0
            && prefs.getInt(KEY_BOOT, 0) == boot
            && prefs.contains(KEY_TRUE_ANCHOR);
        this.state = GoClockPolicy.State.start(
            readPhoneAnchor(),
            known ? prefs.getLong(KEY_TRUE_ANCHOR, 0L) : null,
            prefs.getBoolean(KEY_CONFIRMED, false),
            isAutoTime()
        );
        registerTimeReceiver();
    }

    /** The time now, epoch ms. */
    public long now() {
        GoClockPolicy.State current = state;
        return current.corrected
            ? current.trueAnchorMs + SystemClock.elapsedRealtime()
            : System.currentTimeMillis();
    }

    public GoClockPolicy.State state() {
        return state;
    }

    /** What the Python bridge's clock stands on; null = the phone's clock. */
    public Long correctionAnchorMs() {
        GoClockPolicy.State current = state;
        return current.corrected ? current.trueAnchorMs : null;
    }

    /** Android sets the clock from the network; true when the phone cannot say. */
    public boolean isAutoTime() {
        return Settings.Global.getInt(
            appContext.getContentResolver(), Settings.Global.AUTO_TIME, 1) != 0;
    }

    public synchronized void setListener(Listener next) {
        listener = next;
    }

    public synchronized void clearListener(Listener current) {
        if (listener == current) listener = null;
    }

    /** Notices a phone clock that was set. Cheap; also covers a late broadcast. */
    public void check() {
        GoClockPolicy.State next;
        long stepMs;
        Listener currentListener;
        synchronized (this) {
            GoClockPolicy.State before = state;
            next = before.withPhoneAnchor(readPhoneAnchor(), isAutoTime());
            if (next == before) return;
            state = next;
            stepMs = next.goAnchorMs() - before.goAnchorMs();
            currentListener = listener;
            save();
            tellPython();
        }
        Log.i(TAG, "Phone clock set; " + describe(next) + ", GO time moved " + stepMs + " ms");
        if (currentListener != null) currentListener.onClockChanged(next, stepMs);
    }

    /**
     * The page asked a node: the phone's clock is {@code offsetMs} ahead of it.
     * Returns the new state, or null when the phone's clock was set since the
     * page saw {@code rev}: the reading says nothing then.
     */
    public GoClockPolicy.State setReading(
        long offsetMs, long uncertaintyMs, boolean confirmed, long rev
    ) {
        check();
        GoClockPolicy.State next;
        synchronized (this) {
            if (rev != state.rev) return null;
            next = state.withReading(offsetMs, uncertaintyMs, confirmed, isAutoTime());
            state = next;
            save();
            tellPython();
        }
        Log.i(TAG, "Clock reading; " + describe(next));
        return next;
    }

    /** For the next start of GO; it holds until the phone is started again. */
    private void save() {
        GoClockPolicy.State current = state;
        if (current.trueAnchorMs == null) return;
        prefs.edit()
            .putInt(KEY_BOOT, bootCount())
            .putLong(KEY_TRUE_ANCHOR, current.trueAnchorMs)
            .putBoolean(KEY_CONFIRMED, current.confirmed)
            .apply();
    }

    /**
     * Gives the Python bridge the correction in use; nothing happens while it
     * does not run. Synchronized, so the last one told is the latest.
     */
    public synchronized void tellPython() {
        ReticulumPlugin.setClock(correctionAnchorMs());
    }

    private static String describe(GoClockPolicy.State state) {
        Long measured = state.measuredOffsetMs();
        return measured == null
            ? "true time not known yet"
            : "phone " + measured + " ms ahead" + (state.confirmed ? ", confirmed" : "")
                + (state.corrected ? ", corrected" : "");
    }

    /** The phone's clock minus the time since boot. */
    private static long readPhoneAnchor() {
        long sinceBoot;
        long phoneNow;
        do {
            sinceBoot = SystemClock.elapsedRealtime();
            phoneNow = System.currentTimeMillis();
            // Held up between the two, the clock would look as if it was set.
        } while (SystemClock.elapsedRealtime() - sinceBoot > 20L);
        return phoneNow - sinceBoot;
    }

    /** Counts the phone's starts; 0 when it cannot say. */
    private int bootCount() {
        return Settings.Global.getInt(
            appContext.getContentResolver(), Settings.Global.BOOT_COUNT, 0);
    }

    private void registerTimeReceiver() {
        BroadcastReceiver receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                check();
            }
        };
        IntentFilter filter = new IntentFilter(Intent.ACTION_TIME_CHANGED);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                appContext.registerReceiver(receiver, filter, Context.RECEIVER_EXPORTED);
            } else {
                appContext.registerReceiver(receiver, filter);
            }
        } catch (RuntimeException error) {
            Log.w(TAG, "Time receiver not registered", error);
        }
    }
}

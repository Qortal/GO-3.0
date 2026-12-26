package com.github.Qortal.qortalMobile;

import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;

/**
 * Who keeps the phone awake for a file, and until when
 * ({@link BackgroundKeepAlive#holdForDownload}): each has a hold of its own, so
 * that one that ends early leaves the others alone. No Android types, so the
 * JVM unit tests can check it. Not thread-safe.
 */
final class AwakeHolds {
    private final Map<Object, Long> untilByHolder = new HashMap<>();

    /** A hold only ever gets longer; {@link #release} ends it. */
    void hold(Object holder, long untilMs) {
        Long before = untilByHolder.get(holder);
        if (before == null || before < untilMs) untilByHolder.put(holder, untilMs);
    }

    void release(Object holder) {
        untilByHolder.remove(holder);
    }

    /** When the last hold ends; 0 when none is left at {@code nowMs}. */
    long endMs(long nowMs) {
        long end = 0;
        for (Iterator<Long> all = untilByHolder.values().iterator(); all.hasNext(); ) {
            long until = all.next();
            if (until <= nowMs) all.remove();
            else end = Math.max(end, until);
        }
        return end;
    }
}

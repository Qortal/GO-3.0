package com.github.Qortal.qortalMobile;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Downloads started by a page (a link in a Q-App or website) that wait for the
 * person to allow GO to write to Documents. Each is answered once, by its id.
 * No Android types, so the JVM unit tests can check it.
 */
final class HeldDownloads {
    private final Map<String, Runnable> held = new LinkedHashMap<>();
    private int last;

    /** @return the id to {@link #answer} it by */
    synchronized String hold(Runnable start) {
        String id = "held-" + ++last;
        held.put(id, start);
        return id;
    }

    /** Starts the download, or drops it when GO may not save. */
    void answer(String id, boolean allowed) {
        Runnable start;
        synchronized (this) {
            start = held.remove(id);
        }
        if (start != null && allowed) start.run();
    }

    /** The page that would have answered is gone. */
    synchronized void drop() {
        held.clear();
    }
}

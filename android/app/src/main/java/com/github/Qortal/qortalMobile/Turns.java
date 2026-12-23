package com.github.Qortal.qortalMobile;

import java.util.PriorityQueue;
import java.util.function.BooleanSupplier;

/**
 * How many downloads are on at a time ({@link DocumentDownloads}), in the order
 * they were asked for. One that waits long for its node lends its turn to the
 * next one, and gets another before those that came after it. No Android types,
 * so the JVM unit tests can check it.
 */
final class Turns {
    private final int atOnce;
    private final PriorityQueue<Integer> queue = new PriorityQueue<>();
    private int taken;

    Turns(int atOnce) {
        this.atOnce = atOnce;
    }

    /**
     * Returns with a turn, which {@link #give} ends.
     *
     * @param place lower comes first; nobody else's
     * @param over this one need not wait for its turn
     */
    synchronized void take(Integer place, BooleanSupplier over) throws InterruptedException {
        queue.add(place);
        try {
            while (!over.getAsBoolean() && (taken >= atOnce || !place.equals(queue.peek()))) wait();
            taken++;
        } finally {
            queue.remove(place);
            notifyAll();
        }
    }

    synchronized void give() {
        taken--;
        notifyAll();
    }

    /** What an {@code over} says has changed. */
    synchronized void lookAgain() {
        notifyAll();
    }
}

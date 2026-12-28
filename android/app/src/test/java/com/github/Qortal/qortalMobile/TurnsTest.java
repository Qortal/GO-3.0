package com.github.Qortal.qortalMobile;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import org.junit.Before;
import org.junit.Test;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.BooleanSupplier;

public class TurnsTest {
    private static final BooleanSupplier NO = () -> false;

    private final Turns turns = new Turns(2);
    private final List<Integer> on = new CopyOnWriteArrayList<>();
    private volatile boolean over;

    @Before
    public void twoAreOn() throws InterruptedException {
        turns.take(1, NO);
        turns.take(2, NO);
    }

    /** Asks for a turn on a thread of its own, and returns once it waits or has one. */
    private Thread ask(int place, BooleanSupplier isOver) throws InterruptedException {
        Thread thread = new Thread(() -> {
            try {
                turns.take(place, isOver);
                on.add(place);
            } catch (InterruptedException ended) {
                on.add(-place);
            }
        });
        thread.setDaemon(true);
        thread.start();
        while (thread.getState() != Thread.State.WAITING && thread.isAlive()) Thread.sleep(1);
        return thread;
    }

    @Test(timeout = 20_000)
    public void theNextOneWaitsForATurnInTheOrderTheyCame() throws Exception {
        Thread fourth = ask(4, NO);
        Thread third = ask(3, NO);
        assertEquals(Collections.emptyList(), on);
        turns.give();
        third.join();
        assertEquals(Collections.singletonList(3), on);
        turns.give();
        fourth.join();
        assertEquals(Arrays.asList(3, 4), on);
    }

    /** It came first: nobody who was let in meanwhile keeps it out for longer than it must. */
    @Test(timeout = 20_000)
    public void aTurnThatWasLentComesBackBeforeTheLaterOnes() throws Exception {
        Thread third = ask(3, NO);
        Thread fourth = ask(4, NO);
        turns.give();
        third.join();
        Thread first = ask(1, NO);
        turns.give();
        first.join();
        assertEquals(Arrays.asList(3, 1), on);
        turns.give();
        fourth.join();
        assertEquals(Arrays.asList(3, 1, 4), on);
    }

    @Test(timeout = 20_000)
    public void aCancelledDownloadDoesNotWaitForItsTurn() throws Exception {
        Thread cancelled = ask(3, () -> over);
        Thread next = ask(4, NO);
        over = true;
        turns.lookAgain();
        cancelled.join();
        assertEquals(Collections.singletonList(3), on);
        // Three have one now: the first to give theirs back makes no room.
        turns.give();
        Thread.sleep(50);
        assertTrue(next.isAlive());
        turns.give();
        next.join();
        assertEquals(Arrays.asList(3, 4), on);
    }

    @Test(timeout = 20_000)
    public void oneThatIsInterruptedLeavesItsPlace() throws Exception {
        Thread interrupted = ask(3, NO);
        Thread next = ask(4, NO);
        interrupted.interrupt();
        interrupted.join();
        turns.give();
        next.join();
        assertEquals(Arrays.asList(-3, 4), on);
    }
}

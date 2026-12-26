package com.github.Qortal.qortalMobile;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class AwakeHoldsTest {
    private final AwakeHolds holds = new AwakeHolds();

    @Test
    public void theLastHoldCounts() {
        assertEquals(0, holds.endMs(0));
        holds.hold("one", 100);
        holds.hold("two", 300);
        assertEquals(300, holds.endMs(50));
        assertEquals(300, holds.endMs(299));
        assertEquals(0, holds.endMs(300));
    }

    @Test
    public void endingOneLeavesTheOthers() {
        holds.hold("one", 300);
        holds.hold("two", 200);
        holds.release("one");
        holds.release("never held");
        assertEquals(200, holds.endMs(0));
        holds.release("two");
        assertEquals(0, holds.endMs(0));
    }

    @Test
    public void aShorterHoldDoesNotCutALongerOne() {
        holds.hold("one", 300);
        holds.hold("one", 200);
        assertEquals(300, holds.endMs(0));
        holds.release("one");
        holds.hold("one", 200);
        assertEquals(200, holds.endMs(0));
    }
}

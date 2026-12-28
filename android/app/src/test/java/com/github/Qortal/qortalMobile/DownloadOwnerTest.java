package com.github.Qortal.qortalMobile;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

public class DownloadOwnerTest {
    private final List<String> tray = new ArrayList<>();
    private final List<String> greeted = new ArrayList<>();
    private final DownloadOwner<String> owner = new DownloadOwner<>("page");

    private void leave() {
        owner.leave(() -> tray.add("saving"));
    }

    private boolean takeUp(String page) {
        return owner.takeUp(page, greeted::add);
    }

    private String end() {
        return owner.end(() -> tray.add("end"));
    }

    @Test
    public void thePageThatAskedIsAnswered() {
        assertTrue(owner.complete());
        assertEquals("page", end());
        assertEquals(Collections.emptyList(), tray);
    }

    @Test
    public void withoutThePageTheTrayTellsTheEnd() {
        leave();
        assertNull(owner.page());
        assertNull(end());
        assertEquals(Arrays.asList("saving", "end"), tray);
    }

    /** The tray needs the service, which may start only after the page has gone. */
    @Test
    public void theTrayIsDrawnAgainOnlyForADownloadWithoutItsPage() {
        owner.drawAgain(() -> tray.add("again"));
        assertEquals("the page draws it", Collections.emptyList(), tray);
        leave();
        owner.drawAgain(() -> tray.add("again"));
        assertEquals(Arrays.asList("saving", "again"), tray);
        end();
        owner.drawAgain(() -> tray.add("again"));
        assertEquals("it has ended", Arrays.asList("saving", "again", "end"), tray);
    }

    @Test
    public void aCancelledDownloadIsNotDrawnAgain() {
        leave();
        assertTrue(owner.cancel());
        owner.drawAgain(() -> tray.add("again"));
        assertEquals(Collections.singletonList("saving"), tray);
    }

    /** An entry drawn after the end would stay in the tray for good. */
    @Test
    public void aPageThatDrewTheEndLeavesNothingInTheTray() {
        assertEquals("page", end());
        assertTrue(owner.pageDraws(true));
        leave();
        owner.tellEnd();
        assertEquals(Collections.emptyList(), tray);
    }

    /** It was told of the end, and went before it had drawn it: the tray still says "saving". */
    @Test
    public void aPageThatGoesBeforeItDrewTheEndHasItDrawn() {
        assertEquals("page", end());
        assertTrue("a late one, from before the end", owner.pageDraws(false));
        leave();
        assertEquals(Collections.singletonList("end"), tray);
        leave();
        assertEquals("once", Collections.singletonList("end"), tray);
    }

    /** Android froze the page. When it wakes, its old news must not cover the end. */
    @Test
    public void aPageThatIsTooSlowDrawsNothingMore() {
        assertEquals("page", end());
        owner.tellEnd();
        assertEquals(Collections.singletonList("end"), tray);
        assertFalse(owner.pageDraws(false));
        assertFalse(owner.pageDraws(true));
        leave();
        assertEquals(Collections.singletonList("end"), tray);
    }

    @Test
    public void whileItGoesOnThePageDrawsItAsLongAsItIsThere() {
        owner.tellEnd();
        assertTrue(owner.pageDraws(false));
        assertEquals(Collections.emptyList(), tray);
        leave();
        assertFalse("a late one, or a new page's that has not taken it up", owner.pageDraws(false));
        assertTrue(owner.takeUp("next page", page -> {}));
        assertTrue(owner.pageDraws(false));
    }

    /** Asked for again at once, the new save draws under the same entry. */
    @Test
    public void aCancelledOneKeepsNobodyFromDrawing() {
        leave();
        assertTrue(owner.cancel());
        assertTrue(owner.pageDraws(false));
    }

    @Test
    public void aNewPageTakesUpADownloadThatLostItsPage() {
        assertFalse("still followed", takeUp("second"));
        leave();
        assertTrue(takeUp("second"));
        assertFalse("followed again", takeUp("third"));
        assertEquals(Collections.singletonList("second"), greeted);
        assertEquals("second", end());
        assertEquals(Collections.singletonList("saving"), tray);
    }

    /** Its answer would never come. */
    @Test
    public void aDownloadThatEndedIsNotTakenUp() {
        leave();
        end();
        assertFalse(takeUp("second"));
        assertEquals(Collections.emptyList(), greeted);
    }

    @Test
    public void aCancelledDownloadIsNeitherSavedNorTakenUp() {
        leave();
        assertTrue(owner.cancel());
        assertTrue("again", owner.cancel());
        assertFalse(owner.complete());
        assertFalse(takeUp("second"));
        assertNull(end());
        owner.tellEnd();
        assertEquals("nothing tells of it", Collections.singletonList("saving"), tray);
    }

    @Test
    public void aCancelAfterTheLastByteComesTooLate() {
        assertTrue(owner.complete());
        assertFalse(owner.cancel());
        leave();
        assertNull(end());
        assertEquals(Arrays.asList("saving", "end"), tray);
    }
}

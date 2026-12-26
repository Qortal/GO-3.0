package com.github.Qortal.qortalMobile;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

public class HeldDownloadsTest {
    private final HeldDownloads downloads = new HeldDownloads();
    private final List<String> started = new ArrayList<>();

    private String hold(String name) {
        return downloads.hold(() -> started.add(name));
    }

    @Test
    public void nothingStartsBeforeItsAnswer() {
        String first = hold("a");
        String second = hold("b");
        assertEquals(Collections.emptyList(), started);
        downloads.answer(first, true);
        assertEquals(Collections.singletonList("a"), started);
        downloads.answer(second, true);
        assertEquals(Arrays.asList("a", "b"), started);
    }

    @Test
    public void oneAnswerIsForOneDownload() {
        String first = hold("a");
        String second = hold("b");
        downloads.answer(first, false);
        downloads.answer(second, true);
        // Answered already, and never held.
        downloads.answer(first, true);
        downloads.answer(second, true);
        downloads.answer("held-99", true);
        downloads.answer(null, true);
        assertEquals(Collections.singletonList("b"), started);
    }

    @Test
    public void nothingStartsForAPageThatIsGone() {
        String first = hold("a");
        downloads.drop();
        downloads.answer(first, true);
        assertEquals(Collections.emptyList(), started);
        downloads.answer(hold("b"), true);
        assertEquals(Collections.singletonList("b"), started);
    }
}

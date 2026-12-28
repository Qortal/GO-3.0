package com.github.Qortal.qortalMobile;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.junit.Test;

/**
 * Against src/test/resources/dm-announcements.tsv, announcements the chat
 * engine made (electron/src/reticulum-dm-announcements.test.ts).
 */
public class DmAnnouncementTest {
    private static final Pattern FIELD = Pattern.compile("\"(\\w+)\":(?:\"([^\"]*)\"|(\\d+))");

    static final class Case {
        String wire;
        String author;
        String signedText;

        Map<String, Object> fields() {
            Map<String, Object> out = new HashMap<>();
            Matcher matcher = FIELD.matcher(wire);
            while (matcher.find()) {
                Object value = matcher.group(2);
                if (value == null) value = Long.valueOf(matcher.group(3));
                out.put(matcher.group(1), value);
            }
            return out;
        }

        String frame() {
            return "{\"type\":\"event\",\"event\":\"reticulum_chat_message\",\"payload\":"
                + "{\"wire\":{\"t\":\"RCHAT\",\"k\":\"dm_notify\",\"d\":" + wire + "},"
                + "\"senderDestinationHash\":\"ab\",\"peerPresenceHash\":\"cd\"}}";
        }
    }

    static List<Case> cases() throws Exception {
        List<Case> out = new ArrayList<>();
        InputStream stream =
            DmAnnouncementTest.class.getClassLoader().getResourceAsStream("dm-announcements.tsv");
        assertNotNull("fixture on the test classpath", stream);
        try (BufferedReader reader =
            new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
            for (String line; (line = reader.readLine()) != null; ) {
                if (line.isEmpty() || line.startsWith("#")) continue;
                String[] parts = line.split("\t");
                Case one = new Case();
                one.wire = parts[0];
                one.author = parts[1];
                one.signedText = parts[2];
                out.add(one);
            }
        }
        return out;
    }

    private static DmAnnouncement parseWith(String field, Object value) throws Exception {
        Map<String, Object> fields = cases().get(0).fields();
        if (value == null) fields.remove(field);
        else fields.put(field, value);
        return DmAnnouncement.parse(fields);
    }

    @Test
    public void rebuildsTheTextTheEngineSigned() throws Exception {
        List<Case> cases = cases();
        assertEquals(5, cases.size());
        for (Case one : cases) {
            assertTrue(DmAnnouncement.mayBeAnnouncement(one.frame()));
            DmAnnouncement parsed = DmAnnouncement.parse(one.fields());
            assertNotNull(one.wire, parsed);
            assertEquals(one.signedText, parsed.signedText(one.author));
        }
    }

    @Test
    public void readsWhoWhatAndWhetherItAnswersUs() throws Exception {
        List<Case> cases = cases();
        DmAnnouncement named = DmAnnouncement.parse(cases.get(0).fields());
        assertEquals("AbC-_12345", named.cursor);
        assertFalse(named.answer);
        assertEquals(cases.get(0).fields().get("b"), named.recipient);
        assertEquals(cases.get(0).fields().get("p"), named.publicKey);
        assertEquals("", DmAnnouncement.parse(cases.get(2).fields()).cursor);
        assertTrue(DmAnnouncement.parse(cases.get(4).fields()).answer);
    }

    @Test
    public void refusesWhatTheEngineRefuses() throws Exception {
        assertNotNull(parseWith("h", 5L));
        assertNull(parseWith("h", 6L));
        assertNull(parseWith("m", 6L));
        assertNull(parseWith("m", "5"));
        assertNull(parseWith("fw", 9L));
        assertNull(parseWith("fw", 0L));
        assertNull(parseWith("q", "xyz"));
        assertNull(parseWith("sp", "12"));
        assertNull(parseWith("lc", "bad cursor"));
        assertNull(parseWith("n", null));
        assertNull(parseWith("n", 1.5d));
        for (String needed : new String[] {"b", "p", "z", "q", "sp"}) {
            assertNull(needed, parseWith(needed, null));
        }
        // Text that could break out of the signed JSON never gets that far.
        assertNull(parseWith("b", "Q\",\"x\":\"aaaaaaaaaaaaaaaaaaaaaaa"));
        assertNull(DmAnnouncement.parse(null));
    }

    /** As in the engine: signed as null, and no answer to a question. */
    @Test
    public void anAnswerIdOfAWrongShapeCountsAsNone() throws Exception {
        DmAnnouncement parsed = parseWith("r", "12");
        assertNotNull(parsed);
        assertFalse(parsed.answer);
        assertEquals(cases().get(0).signedText, parsed.signedText(cases().get(0).author));
        assertTrue(parseWith("r", "AABBCCDD").answer);
    }

    @Test
    public void otherFramesStopAtTheTextCheck() throws Exception {
        String frame = cases().get(0).frame();
        assertFalse(DmAnnouncement.mayBeAnnouncement(null));
        assertFalse(DmAnnouncement.mayBeAnnouncement(frame.replace("dm_notify", "dm_page")));
        assertFalse(DmAnnouncement.mayBeAnnouncement(
            frame.replace("reticulum_chat_message", "group_audio_packet")));
        StringBuilder padding = new StringBuilder();
        while (padding.length() < DmAnnouncement.FRAME_MAX_CHARS) padding.append(' ');
        assertFalse(DmAnnouncement.mayBeAnnouncement(frame + padding));
    }
}

package com.github.Qortal.qortalMobile;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.IOException;
import java.nio.charset.StandardCharsets;

import org.junit.Test;

public class QappDataUrlTest {

    @Test
    public void readsABase64Picture() throws IOException {
        QappDataUrl.Decoded decoded = QappDataUrl.decode("data:image/PNG;base64,iVBORw0K", 100);
        assertEquals("image/png", decoded.mime);
        assertArrayEquals(new byte[] { (byte) 0x89, 'P', 'N', 'G', '\r', '\n' }, decoded.bytes);
    }

    @Test
    public void readsBase64WithLineBreaksOrEscapes() throws IOException {
        assertArrayEquals("hello".getBytes(StandardCharsets.US_ASCII),
            QappDataUrl.decode("data:text/plain;base64,aGVs\nbG8=", 100).bytes);
        assertArrayEquals(new byte[] { (byte) 0xfb, (byte) 0xff },
            QappDataUrl.decode("data:image/png;base64,%2B%2F8=", 100).bytes);
    }

    @Test
    public void readsPercentEncodedText() throws IOException {
        QappDataUrl.Decoded decoded = QappDataUrl.decode("data:image/svg+xml;charset=utf-8,%3Csvg%3Eé", 100);
        assertEquals("image/svg+xml", decoded.mime);
        assertEquals("<svg>é", new String(decoded.bytes, StandardCharsets.UTF_8));
    }

    @Test
    public void refusesWhatIsTooBig() throws IOException {
        try {
            QappDataUrl.decode("data:image/png;base64,AAAAAAAA", 5);
            fail();
        } catch (QappDataUrl.TooBig expected) {
            // 6 bytes
        }
        assertEquals(6, QappDataUrl.decode("data:image/png;base64,AAAAAAAA", 6).bytes.length);
    }

    @Test
    public void refusesWhatIsNoDataAddress() {
        assertTrue(QappDataUrl.isDataUrl("DATA:image/png,x"));
        assertFalse(QappDataUrl.isDataUrl("blob:http://127.0.0.1/x"));
        for (String bad : new String[] { "blob:x", "data:image/png", "data:image/png;base64,***", "data:,%4" }) {
            try {
                QappDataUrl.decode(bad, 100);
                fail(bad);
            } catch (IOException expected) {
                // refused
            }
        }
    }
}

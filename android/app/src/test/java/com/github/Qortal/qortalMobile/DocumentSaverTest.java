package com.github.Qortal.qortalMobile;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;

/** Plain files, as on Android 8 and 9: they need nothing of Android. */
public class DocumentSaverTest {
    @Rule
    public final TemporaryFolder folder = new TemporaryFolder();

    private File save(String name, InputStream in) throws IOException {
        File file = NumberedName.create(folder.getRoot(), name);
        DocumentSaver.fill(null, file.getAbsolutePath(), in);
        return file;
    }

    /** The connection breaks after the first bytes. */
    private static InputStream broken() {
        return new InputStream() {
            private boolean begun;

            @Override
            public int read() throws IOException {
                if (begun) throw new IOException("unexpected end of stream");
                begun = true;
                return 7;
            }

            @Override
            public int read(byte[] buffer, int offset, int length) throws IOException {
                buffer[offset] = (byte) read();
                return 1;
            }
        };
    }

    @Test
    public void writesTheWholeFile() throws Exception {
        byte[] bytes = new byte[200_000];
        bytes[199_999] = 1;
        File file = save("a.pdf", new ByteArrayInputStream(bytes));
        assertArrayEquals(bytes, Files.readAllBytes(file.toPath()));
    }

    @Test
    public void aSaveThatBreaksOffLeavesNothingButTheEarlierFile() throws Exception {
        File earlier = save("a.pdf", new ByteArrayInputStream(new byte[] {1, 2, 3}));
        assertThrows(IOException.class, () -> save("a.pdf", broken()));
        assertArrayEquals(new byte[] {1, 2, 3}, Files.readAllBytes(earlier.toPath()));
        assertEquals(1, folder.getRoot().list().length);
    }
}

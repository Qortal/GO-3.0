package com.github.Qortal.qortalMobile;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.nio.file.Files;

public class PartFileTest {
    @Rule
    public final TemporaryFolder folder = new TemporaryFolder();

    private static byte[] read(File file) throws Exception {
        return Files.readAllBytes(file.toPath());
    }

    @Test
    public void theFileGetsItsNameOnceItIsComplete() throws Exception {
        File file = new File(folder.getRoot(), "film.mp4");
        PartFile target = new PartFile(file);
        target.write(new byte[] {9, 1, 2, 3, 9}, 1, 3);
        assertFalse(file.exists());
        assertEquals(1, folder.getRoot().list().length);
        assertTrue(new File(target.unfinished()).isFile());
        assertEquals(file.getAbsolutePath(), target.publish());
        assertArrayEquals(new byte[] {1, 2, 3}, read(file));
        // Discarding what is finished leaves it alone.
        target.discard();
        assertEquals(1, folder.getRoot().list().length);
    }

    @Test
    public void anEarlierFileStaysBesideTheNewOne() throws Exception {
        File file = folder.newFile("film.mp4");
        Files.write(file.toPath(), new byte[] {7});
        PartFile target = new PartFile(file);
        target.write(new byte[] {1, 2}, 0, 2);
        File second = new File(folder.getRoot(), "film (1).mp4");
        assertFalse(second.exists());
        assertEquals(second.getAbsolutePath(), target.publish());
        assertArrayEquals(new byte[] {7}, read(file));
        assertArrayEquals(new byte[] {1, 2}, read(second));
        assertEquals(2, folder.getRoot().list().length);
    }

    @Test
    public void startsAgainFromTheFirstByte() throws Exception {
        File file = new File(folder.getRoot(), "film.mp4");
        PartFile target = new PartFile(file);
        target.write(new byte[] {1, 2, 3, 4}, 0, 4);
        target.restart();
        target.write(new byte[] {5, 6}, 0, 2);
        target.publish();
        assertArrayEquals(new byte[] {5, 6}, read(file));
    }

    @Test
    public void leavesNothingBehindWithoutItsFile() throws Exception {
        PartFile target = new PartFile(new File(folder.getRoot(), "film.mp4"));
        target.write(new byte[] {1, 2, 3, 4}, 0, 4);
        target.discard();
        assertEquals(0, folder.getRoot().list().length);
    }

    @Test
    public void knowsItsOwnPartFiles() throws Exception {
        PartFile target = new PartFile(new File(folder.getRoot(), "film.mp4"));
        assertTrue(PartFile.isPartFile(target.unfinished()));
        target.discard();
        assertFalse(PartFile.isPartFile(""));
        assertFalse(PartFile.isPartFile("/documents/film.mp4"));
        assertFalse(PartFile.isPartFile("/documents/film.part"));
        assertFalse(PartFile.isPartFile("/.go-1.part/film.mp4"));
    }
}

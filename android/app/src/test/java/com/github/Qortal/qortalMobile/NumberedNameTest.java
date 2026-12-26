package com.github.Qortal.qortalMobile;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertThrows;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

public class NumberedNameTest {
    @Rule
    public final TemporaryFolder folder = new TemporaryFolder();

    @Test
    public void theNumberComesBeforeTheExtension() {
        assertEquals("photo.jpg", NumberedName.of("photo.jpg", 0));
        assertEquals("photo (1).jpg", NumberedName.of("photo.jpg", 1));
        assertEquals("GO 3.0 v0.0.21 (12).apk", NumberedName.of("GO 3.0 v0.0.21.apk", 12));
        assertEquals("notes (2)", NumberedName.of("notes", 2));
        assertEquals(".hidden (1)", NumberedName.of(".hidden", 1));
        assertEquals("Фильм (1).mp4", NumberedName.of("Фильм.mp4", 1));
    }

    @Test
    public void anEarlierFileIsNeverTouched() throws Exception {
        File earlier = folder.newFile("image.png");
        Files.write(earlier.toPath(), new byte[] {1, 2, 3});
        assertEquals("image (1).png", NumberedName.create(folder.getRoot(), "image.png").getName());
        assertEquals("image (2).png", NumberedName.create(folder.getRoot(), "image.png").getName());
        assertArrayEquals(new byte[] {1, 2, 3}, Files.readAllBytes(earlier.toPath()));
        // A number that is free again is used again.
        assertEquals(true, new File(folder.getRoot(), "image (1).png").delete());
        assertEquals("image (1).png", NumberedName.create(folder.getRoot(), "image.png").getName());
    }

    @Test
    public void savesAtTheSameTimeGetFilesOfTheirOwn() throws Exception {
        ExecutorService savers = Executors.newFixedThreadPool(8);
        for (int i = 0; i < 80; i++) {
            savers.execute(() -> {
                try {
                    File file = NumberedName.create(folder.getRoot(), "image.png");
                    Files.write(file.toPath(), file.getName().getBytes("UTF-8"));
                } catch (IOException e) {
                    throw new AssertionError(e);
                }
            });
        }
        savers.shutdown();
        assertEquals(true, savers.awaitTermination(60, TimeUnit.SECONDS));
        Set<String> contents = new HashSet<>();
        for (File file : folder.getRoot().listFiles()) {
            contents.add(new String(Files.readAllBytes(file.toPath()), "UTF-8"));
        }
        assertEquals(80, contents.size());
    }

    @Test
    public void saysWhenThereIsNoFolderToSaveIn() {
        File gone = new File(folder.getRoot(), "gone");
        assertThrows(IOException.class, () -> NumberedName.create(gone, "image.png"));
    }
}

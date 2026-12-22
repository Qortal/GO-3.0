package com.github.Qortal.qortalMobile;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class QappSaveNamesTest {

    /** Android's list, as far as these tests need it. */
    private static final QappSaveNames.Types ANDROID = new QappSaveNames.Types() {
        @Override
        public String extensionFor(String mime) {
            return "application/epub+zip".equals(mime) ? "epub" : null;
        }

        @Override
        public boolean isKnown(String extension) {
            return "epub".equals(extension) || "docx".equals(extension);
        }
    };

    @Test
    public void aNameWithoutATypeGetsTheFilesType() {
        assertEquals("cover.jpg", QappSaveNames.withExtension("cover", "image/jpeg", ANDROID));
        assertEquals("clip.mp4", QappSaveNames.withExtension("clip", "video/mp4; codecs=avc1", ANDROID));
        assertEquals("book.epub", QappSaveNames.withExtension("book", "application/epub+zip", ANDROID));
    }

    @Test
    public void aNameWithATypeKeepsIt() {
        assertEquals("song.mp3", QappSaveNames.withExtension("song.mp3", "audio/mpeg", ANDROID));
        assertEquals("notes.docx", QappSaveNames.withExtension("notes.docx", "application/octet-stream", ANDROID));
    }

    @Test
    public void aDotInANameIsNoType() {
        assertEquals("Pub.Name.png", QappSaveNames.withExtension("Pub.Name", "image/png", ANDROID));
    }

    @Test
    public void anUnknownTypeAddsNothing() {
        assertEquals("data", QappSaveNames.withExtension("data", "application/x-unknown", ANDROID));
        assertEquals("data", QappSaveNames.withExtension("data", null, null));
    }
}

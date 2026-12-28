package com.github.Qortal.qortalMobile;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

/** The same rules as categorizeSaveFile in src/utils/mobileFileSave.ts. */
public class SaveCategoryTest {

    @Test
    public void subtitlesGoNextToTheVideo() {
        assertEquals("Qortal Go/Videos", SaveCategory.folderFor("", "Movie.mp4", "video/mp4"));
        String[][] subtitles = {
            { "Movie.en.srt", "application/x-subrip" },
            { "Movie.en.vtt", "text/vtt" },
            { "Movie.en.ass", "text/plain" },
            { "Movie.en.SSA", null },
            { "Movie.en.sub", "application/octet-stream" },
        };
        for (String[] file : subtitles) {
            assertEquals(file[0], SaveCategory.VIDEOS, SaveCategory.categorize(file[0], file[1]));
        }
    }

    @Test
    public void theTypeDecidesBeforeTheExtension() {
        assertEquals(SaveCategory.VIDEOS, SaveCategory.categorize("clip", "video/mp4"));
        assertEquals(SaveCategory.VIDEOS, SaveCategory.categorize("clip.jpg", "video/mp4"));
        assertEquals(SaveCategory.AUDIO, SaveCategory.categorize("song.mp3", "application/octet-stream"));
        assertEquals(SaveCategory.DOCUMENTS, SaveCategory.categorize("a.pdf", "application/pdf"));
    }

    @Test
    public void appsAndQortinoPacksHaveTheirOwnFolders() {
        assertEquals(SaveCategory.APPS, SaveCategory.categorize("GO.apk", "image/png"));
        assertEquals(SaveCategory.QORTINO, SaveCategory.categorize("model.gguf", null));
    }

    @Test
    public void aNameWithoutAnExtensionIsADocument() {
        assertEquals(SaveCategory.DOCUMENTS, SaveCategory.categorize("notes", null));
        assertEquals(SaveCategory.DOCUMENTS, SaveCategory.categorize("notes.", ""));
        assertEquals(SaveCategory.DOCUMENTS, SaveCategory.categorize(null, null));
        assertEquals("Qortal Go/Documents", SaveCategory.folderFor(null, "", null));
    }
}

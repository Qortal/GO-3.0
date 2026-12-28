package com.github.Qortal.qortalMobile;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;

/**
 * A download as a plain file (Android 8 and 9): written to a hidden part file
 * in the same folder, which takes the file's name once it is complete, with a
 * number beside an earlier file ({@link NumberedName}). No Android types.
 */
final class PartFile implements DownloadTarget {
    private static final String PREFIX = ".go-";
    private static final String SUFFIX = ".part";

    private final File file;
    private final File part;
    private final FileOutputStream out;
    private boolean published;

    /** @param file in a folder that exists; it may exist itself and stays as it is */
    PartFile(File file) throws IOException {
        this.file = file;
        this.part = File.createTempFile(PREFIX, SUFFIX, file.getParentFile());
        this.out = new FileOutputStream(part, false);
    }

    /** Whether {@code path} is a part file, and so never one of the person's own. */
    static boolean isPartFile(String path) {
        String name = new File(path).getName();
        return name.startsWith(PREFIX) && name.endsWith(SUFFIX);
    }

    @Override
    public String unfinished() {
        return part.getAbsolutePath();
    }

    @Override
    public void write(byte[] buffer, int offset, int length) throws IOException {
        out.write(buffer, offset, length);
    }

    @Override
    public void restart() throws IOException {
        out.getChannel().truncate(0);
    }

    @Override
    public String publish() throws IOException {
        out.close();
        File named = NumberedName.create(file.getParentFile(), file.getName());
        // In place of the empty file that keeps the name for it.
        if (!part.renameTo(named)) {
            //noinspection ResultOfMethodCallIgnored
            named.delete();
            throw new IOException("Could not name the file " + named.getName());
        }
        published = true;
        return named.getAbsolutePath();
    }

    @Override
    public void discard() {
        if (published) return;
        try {
            out.close();
        } catch (IOException ignored) {
            /* it is deleted anyway */
        }
        //noinspection ResultOfMethodCallIgnored
        part.delete();
    }
}

package com.github.Qortal.qortalMobile;

import java.io.File;
import java.io.IOException;

/**
 * Names for files saved beside an earlier one of the same name: "photo (1).jpg",
 * as Android numbers them. No Android types, so the JVM unit tests can check it.
 */
final class NumberedName {
    private static final int LAST_NUMBER = 9999;

    private NumberedName() {}

    /** @param number 0 for the name as it is */
    static String of(String name, int number) {
        if (number == 0) return name;
        int dot = name.lastIndexOf('.');
        String stem = dot > 0 ? name.substring(0, dot) : name;
        return stem + " (" + number + ")" + name.substring(stem.length());
    }

    /**
     * Makes an empty file in {@code folder}, which exists, under the first name
     * that is free. Never one that is there already, also when two saves ask at
     * the same time.
     */
    static File create(File folder, String name) throws IOException {
        for (int number = 0; number <= LAST_NUMBER; number++) {
            File file = new File(folder, of(name, number));
            if (file.createNewFile()) return file;
        }
        throw new IOException("Too many files are called " + name);
    }
}

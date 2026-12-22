package com.github.Qortal.qortalMobile;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.Locale;

/**
 * A data: address read here rather than by the app's frame: Qortal Core
 * serves Q-Apps and websites with a Content-Security-Policy whose
 * connect-src leaves data: out, so the frame's own fetch() of a data:
 * picture (Q-Tube's thumbnails, for one) is refused.
 *
 * <p>No Android types, so the JVM unit tests can check it.
 */
final class QappDataUrl {

    /** A data: address's file. */
    static final class Decoded {
        /** Its type, lower case, without parameters ("" for none). */
        final String mime;
        final byte[] bytes;

        Decoded(String mime, byte[] bytes) {
            this.mime = mime;
            this.bytes = bytes;
        }
    }

    /** A file bigger than the most asked for. */
    static final class TooBig extends IOException {
        TooBig() {
            super("too-big");
        }
    }

    private QappDataUrl() {}

    static boolean isDataUrl(String url) {
        return url != null && url.regionMatches(true, 0, "data:", 0, 5);
    }

    /** The file a data: address holds, at most {@code max} bytes. */
    static Decoded decode(String url, long max) throws IOException {
        if (!isDataUrl(url)) throw new IOException("not a data: address");
        int comma = url.indexOf(',');
        if (comma < 0) throw new IOException("no data");
        String[] header = url.substring(5, comma).split(";");
        String mime = header.length > 0 ? header[0].trim().toLowerCase(Locale.ROOT) : "";
        boolean base64 = false;
        for (int i = 1; i < header.length; i++) {
            if ("base64".equalsIgnoreCase(header[i].trim())) base64 = true;
        }
        String data = url.substring(comma + 1);
        // A base64 file is 3/4 of its text; a percent-encoded one at most its text.
        long estimate = base64 ? (long) data.length() * 3 / 4 : data.length();
        if (estimate > max + 3) throw new TooBig();
        byte[] bytes;
        if (base64) {
            String text = data.indexOf('%') >= 0 ? new String(percentDecode(data), StandardCharsets.US_ASCII) : data;
            try {
                // Line breaks are allowed in it; anything else outside base64 is not.
                bytes = Base64.getDecoder().decode(text.replaceAll("\\s+", ""));
            } catch (IllegalArgumentException e) {
                throw new IOException("bad base64", e);
            }
        } else {
            bytes = percentDecode(data);
        }
        if (bytes.length > max) throw new TooBig();
        return new Decoded(mime, bytes);
    }

    /** %XX escapes as bytes, everything else as its UTF-8 bytes. */
    private static byte[] percentDecode(String text) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream(text.length());
        int i = 0;
        while (i < text.length()) {
            char c = text.charAt(i);
            if (c == '%') {
                if (i + 2 >= text.length()) throw new IOException("bad escape");
                int hi = Character.digit(text.charAt(i + 1), 16);
                int lo = Character.digit(text.charAt(i + 2), 16);
                if (hi < 0 || lo < 0) throw new IOException("bad escape");
                out.write((hi << 4) | lo);
                i += 3;
                continue;
            }
            int end = i + Character.charCount(text.codePointAt(i));
            byte[] encoded = text.substring(i, end).getBytes(StandardCharsets.UTF_8);
            out.write(encoded, 0, encoded.length);
            i = end;
        }
        return out.toByteArray();
    }
}

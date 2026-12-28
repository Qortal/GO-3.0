package com.github.Qortal.qortalMobile;

/**
 * Whether a picture of a Q-App shows nothing: one colour all over, as while
 * the app still loads. Its tab card then keeps the app's icon.
 */
final class BlankPicture {

  /** A card shows the upper part of the picture; GO's own buttons are below. */
  private static final double LOOKED_AT_HEIGHT = 0.7;

  /** Every third pixel each way is enough. */
  private static final int STEP = 3;

  /** Differences up to this per colour channel (0-255) count as the same. */
  private static final int TOLERANCE = 20;

  /** Up to this share of other pixels (a thin loading bar) is still nothing. */
  private static final double MAX_OTHER = 0.01;

  private BlankPicture() {}

  static boolean isBlank(int[] pixels, int width, int height) {
    int rows = (int) Math.ceil(height * LOOKED_AT_HEIGHT);
    int background = mostCommon(pixels, width, rows);
    int seen = 0;
    int other = 0;
    for (int y = 0; y < rows; y += STEP) {
      for (int x = 0; x < width; x += STEP) {
        seen++;
        if (differs(pixels[y * width + x], background)) {
          other++;
        }
      }
    }
    return other <= seen * MAX_OTHER;
  }

  /** A pixel of the most common colour, counted in steps of 16 per channel. */
  private static int mostCommon(int[] pixels, int width, int rows) {
    int[] counts = new int[1 << 12];
    int best = 0;
    int background = pixels[0];
    for (int y = 0; y < rows; y += STEP) {
      for (int x = 0; x < width; x += STEP) {
        int pixel = pixels[y * width + x];
        int bucket =
            ((pixel >> 12) & 0xF00) | ((pixel >> 8) & 0x0F0) | ((pixel >> 4) & 0x00F);
        if (++counts[bucket] > best) {
          best = counts[bucket];
          background = pixel;
        }
      }
    }
    return background;
  }

  private static boolean differs(int a, int b) {
    return Math.abs(((a >> 16) & 0xFF) - ((b >> 16) & 0xFF)) > TOLERANCE
        || Math.abs(((a >> 8) & 0xFF) - ((b >> 8) & 0xFF)) > TOLERANCE
        || Math.abs((a & 0xFF) - (b & 0xFF)) > TOLERANCE;
  }
}

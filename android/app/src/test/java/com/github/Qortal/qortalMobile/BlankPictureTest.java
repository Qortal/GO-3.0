package com.github.Qortal.qortalMobile;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.Arrays;
import org.junit.Test;

public class BlankPictureTest {

  private static final int WIDTH = 360;
  private static final int HEIGHT = 780;
  private static final int DARK = 0xFF0F1115;
  private static final int LIGHT = 0xFFF5F1E8;

  private static int[] filled(int colour) {
    int[] pixels = new int[WIDTH * HEIGHT];
    Arrays.fill(pixels, colour);
    return pixels;
  }

  private static void box(int[] pixels, int x, int y, int width, int height, int colour) {
    for (int row = y; row < y + height; row++) {
      Arrays.fill(pixels, row * WIDTH + x, row * WIDTH + x + width, colour);
    }
  }

  private static boolean isBlank(int[] pixels) {
    return BlankPicture.isBlank(pixels, WIDTH, HEIGHT);
  }

  @Test
  public void oneColourIsBlankInBothThemes() {
    assertTrue(isBlank(filled(DARK)));
    assertTrue(isBlank(filled(LIGHT)));
  }

  @Test
  public void aThinLoadingBarAndGosButtonsBelowAreStillBlank() {
    int[] pixels = filled(DARK);
    box(pixels, 0, 0, WIDTH, 3, 0xFF5AA0FF);
    box(pixels, 20, 700, 320, 60, LIGHT);
    assertTrue(isBlank(pixels));
  }

  @Test
  public void aHeaderOrAFewLinesOfTextAreAPicture() {
    int[] header = filled(DARK);
    box(header, 0, 0, WIDTH, 40, 0xFF2C303A);
    assertFalse(isBlank(header));

    int[] text = filled(LIGHT);
    for (int line = 0; line < 4; line++) {
      box(text, 24, 60 + line * 24, 200, 6, DARK);
    }
    assertFalse(isBlank(text));
  }

  @Test
  public void aPictureAtTheTopLeftDoesNotCountAsTheBackground() {
    int[] pixels = filled(LIGHT);
    box(pixels, 0, 0, 120, 120, 0xFFCC2020);
    assertFalse(isBlank(pixels));
  }
}

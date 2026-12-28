import { darken, type Theme } from '@mui/material/styles';

/**
 * Accent text and icons on the publish screens' cards: the theme's own blue
 * is too pale to read on the light theme's paper.
 */
export const accentText = (theme: Theme): string =>
  theme.palette.mode === 'dark'
    ? theme.palette.primary.light
    : darken(theme.palette.primary.dark, 0.35);

/** The same for a text or outlined button; one that is off stays grey. */
export const accentButtonSx = {
  '&:not(.Mui-disabled)': { color: accentText },
} as const;

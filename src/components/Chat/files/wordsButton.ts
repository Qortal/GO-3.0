import { type Theme } from '@mui/material/styles';

/** A button of words only: on the light theme's ground the blue is too pale. */
export const wordsSx = (theme: Theme) => ({
  color:
    theme.palette.mode === 'light'
      ? theme.palette.text.primary
      : theme.palette.primary.main,
  fontWeight: 600,
  textTransform: 'none' as const,
});

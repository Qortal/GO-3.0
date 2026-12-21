import type { ReactNode } from 'react';
import { Box } from '@mui/material';

/**
 * Notices about the composer on phones, in the page flow between the messages
 * and the composer. The composer's band there clips everything outside it, so
 * a notice cannot float over its top edge the way it does on desktop.
 *
 * Takes no room while it is empty. When the window is too low for everything
 * (the keyboard up on a small or sideways phone) the notices give way and
 * scroll, so the typing box stays on screen.
 */
export const ComposerNotices = ({ children }: { children: ReactNode }) => (
  <Box
    data-composer-notices=""
    sx={{
      display: 'grid',
      flexShrink: 1,
      gap: '6px',
      gridAutoRows: 'max-content',
      minHeight: 0,
      overflowY: 'auto',
      // In line with the composer card below.
      px: '8px',
    }}
  >
    {children}
  </Box>
);

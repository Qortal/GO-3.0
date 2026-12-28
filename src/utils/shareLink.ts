import { Capacitor } from '@capacitor/core';
import { Share } from '@capacitor/share';

/**
 * Hands a link to the phone's share sheet. Android's own one: navigator.share
 * often has no targets in a WebView.
 */
export async function shareLink(
  link: string,
  { title, dialogTitle }: { title: string; dialogTitle: string }
): Promise<void> {
  try {
    if (Capacitor.isNativePlatform()) {
      await Share.share({ title, text: link, dialogTitle });
    } else if (typeof navigator.share === 'function') {
      await navigator.share({ title, text: link });
    }
  } catch {
    // Called off.
  }
}

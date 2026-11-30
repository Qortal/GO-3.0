import { executeEvent } from '../../utils/events';
import { openQortalLink } from '../../utils/qortalLink/openQortalLink';
import { parseQortalLink } from '../../utils/qortalLink/parseQortalLink';

/**
 * What the tablet top bar (GlobalQortalNavBar) opens for the text typed in
 * it. A qortal:// link of any kind GO reads (a Q-App or website, an app's
 * page, a group's link) opens as that link (openQortalLink.ts). Any other
 * text, an unreadable link too, is searched for in the apps library.
 */
export function openNavBarInput(value: string): void {
  const trimmed = (value || '').trim();
  if (!trimmed) return;

  const link = /^qortal:\/\//i.test(trimmed) ? parseQortalLink(trimmed) : null;
  if (link) {
    void openQortalLink(link);
    return;
  }

  executeEvent('openAppsLibrarySearch', {
    data: {
      query: trimmed,
    },
  });
  executeEvent('open-apps-mode', {});
}

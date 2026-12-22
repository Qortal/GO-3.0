/**
 * The section as the Apps screen (AppsDesktop) needs to know it. It tells
 * apart only Apps and the dev mode; every other section (Home, Chat, the
 * widgets) is the same to it, so it gets 'home' for all of them and is not
 * re-rendered when the user moves between them. A component that needs to
 * tell 'chat' or 'widgets' apart must be given the real value.
 */
export const appsSectionViewMode = (mode: string): string =>
  mode === 'apps' || mode === 'dev' ? mode : 'home';

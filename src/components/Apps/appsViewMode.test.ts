import { describe, expect, it } from 'vitest';
import { appsSectionViewMode } from './appsViewMode';

describe('appsSectionViewMode', () => {
  it('keeps Apps and the dev mode as they are', () => {
    expect(appsSectionViewMode('apps')).toBe('apps');
    expect(appsSectionViewMode('dev')).toBe('dev');
  });

  it.each(['home', 'chat', 'widgets', ''])(
    'gives home for the other sections (%j)',
    (mode) => {
      expect(appsSectionViewMode(mode)).toBe('home');
    }
  );
});

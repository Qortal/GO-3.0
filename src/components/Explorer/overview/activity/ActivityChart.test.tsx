import { ThemeProvider } from '@mui/material/styles';
import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../../../i18n/i18n';
import { darkTheme } from '../../../../styles/theme-dark';
import { ActivityChart } from './ActivityChart';

// The dates under the Activity chart on a phone: as many as keep apart in
// the language shown.

const FROM = Date.UTC(2026, 9, 19, 12);
const TO = Date.UTC(2026, 11, 22, 12);

/** The dates under a chart drawn `width` px wide in `language`. */
async function axisDates(language: string, width: number) {
  await i18n.changeLanguage(language);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(width);
  const { container } = render(
    <ThemeProvider theme={darkTheme}>
      <ActivityChart
        rows={[]}
        from={FROM}
        to={TO}
        readFrom={null}
        hidden={new Set()}
        marks={[]}
        height={120}
        picked={null}
        onPick={() => {}}
        onOpenMark={() => {}}
        label="Activity"
      />
    </ThemeProvider>
  );
  const chart = container.querySelector('[data-activity-chart]');
  return Array.from(chart?.nextElementSibling?.children ?? []).map(
    (date) => date.textContent
  );
}

afterEach(async () => {
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

describe('the dates under the Activity chart, 300 px wide', () => {
  it('are the first, the middle and the last where they keep apart', async () => {
    expect(await axisDates('en', 300)).toEqual([
      'Oct 19, 2026',
      'Nov 20, 2026',
      'Dec 22, 2026',
    ]);
  });

  it('are only the first and the last where long dates would run into each other', async () => {
    expect(await axisDates('pt', 300)).toEqual([
      '19 de out. de 2026',
      '22 de dez. de 2026',
    ]);
    expect(await axisDates('ru', 300)).toHaveLength(2);
  });

  it('are fewer once drawn wider than their words suggest', async () => {
    // Each date drawn 10 px a character: 120 px, too wide for three.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: Element) {
        const width = this.parentElement?.previousElementSibling?.hasAttribute(
          'data-activity-chart'
        )
          ? (this.textContent ?? '').length * 10
          : 0;
        return {
          width,
          height: 16,
          top: 0,
          left: 0,
          right: width,
          bottom: 16,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        } as DOMRect;
      }
    );
    expect(await axisDates('en', 300)).toEqual([
      'Oct 19, 2026',
      'Dec 22, 2026',
    ]);
  });

  it('are more on a wider chart', async () => {
    expect(await axisDates('pt', 640)).toHaveLength(4);
  });
});

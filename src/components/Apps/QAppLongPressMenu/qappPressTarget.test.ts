import { afterEach, describe, expect, it, vi } from 'vitest';
import { appFrameAt, originOf } from './qappPressTarget';

const rect = (left: number, top: number, width: number, height: number) =>
  ({
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  }) as DOMRect;

/** GO's viewer frame (same origin) holding the app's frame (another origin). */
function viewer() {
  const outer = document.createElement('iframe');
  document.body.appendChild(outer);
  outer.getBoundingClientRect = () => rect(0, 100, 400, 600);
  const inner = outer.contentDocument!.createElement('iframe');
  inner.setAttribute('src', 'http://127.0.0.1:12391/render/APP/Opened-App');
  outer.contentDocument!.body.appendChild(inner);
  inner.getBoundingClientRect = () => rect(0, 50, 400, 550);
  // Another origin: GO can't look into it.
  Object.defineProperty(inner, 'contentDocument', { get: () => null });
  return { outer, inner };
}

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('appFrameAt', () => {
  it("finds the app's frame through GO's own frame, at the point inside it", () => {
    const { outer, inner } = viewer();
    const seen: [string, number, number][] = [];
    document.elementFromPoint = (x, y) => {
      seen.push(['page', x, y]);
      return outer;
    };
    outer.contentDocument!.elementFromPoint = (x, y) => {
      seen.push(['viewer', x, y]);
      return inner;
    };
    expect(appFrameAt(30, 400)).toBe(inner);
    expect(seen).toEqual([
      ['page', 30, 400],
      ['viewer', 30, 300],
    ]);
  });

  it("finds no app where the press was on GO's own page", () => {
    viewer();
    const button = document.createElement('button');
    document.body.appendChild(button);
    document.elementFromPoint = () => button;
    expect(appFrameAt(30, 40)).toBeNull();
  });

  it("finds the app's frame under something of GO's that lies over it", () => {
    const { outer, inner } = viewer();
    const shade = document.createElement('div');
    document.body.appendChild(shade);
    document.elementFromPoint = () => shade;
    outer.contentDocument!.elementFromPoint = () => inner;
    expect(appFrameAt(30, 400)).toBe(inner);
  });
});

describe('originOf', () => {
  it('reads an origin, or nothing', () => {
    expect(originOf('http://127.0.0.1:12391/render/APP/x')).toBe(
      'http://127.0.0.1:12391'
    );
    expect(originOf('about:blank')).toBe('');
    expect(originOf('null')).toBe('');
  });
});

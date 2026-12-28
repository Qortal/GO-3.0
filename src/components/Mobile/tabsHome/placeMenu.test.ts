import { describe, expect, it } from 'vitest';
import { placeMenu } from './placeMenu';

const area = { left: 12, top: 40, width: 387, height: 740 };
const menu = { width: 330, height: 400 };

describe('placeMenu', () => {
  it("opens under the card's title", () => {
    const card = { left: 110, top: 200, width: 190, height: 260 };
    expect(placeMenu(card, menu, area)).toEqual({ left: 28, top: 204 });
  });

  it('stays inside the area at every edge', () => {
    const card = (left: number, top: number) =>
      placeMenu({ left, top, width: 190, height: 260 }, menu, area);
    expect(card(0, -200)).toEqual({ left: 0, top: 0 });
    expect(card(300, 700)).toEqual({ left: 57, top: 340 });
  });

  it('starts at the top left of an area that is too small', () => {
    const small = { left: 12, top: 40, width: 300, height: 300 };
    const card = { left: 110, top: 200, width: 190, height: 260 };
    expect(placeMenu(card, menu, small)).toEqual({ left: 0, top: 0 });
  });

  it('is in the middle without a card', () => {
    expect(placeMenu(null, menu, area)).toEqual({ left: 28.5, top: 170 });
  });
});

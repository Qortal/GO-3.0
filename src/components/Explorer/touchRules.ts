/**
 * For the Explorer's tests: the CSS rules Emotion wrote for `element`'s own
 * class inside the touch-screen query, with the spaces taken out, so a test
 * can see the size a control takes on a phone.
 */
import { TOUCH_SCREEN } from './goWindow';

export function touchRules(element: Element): string {
  const name = Array.from(element.classList).find((item) =>
    item.startsWith('css-')
  );
  const text = Array.from(document.querySelectorAll('style'))
    .map((style) => style.textContent ?? '')
    .join('\n')
    .replace(/\s+/g, '');
  const query = TOUCH_SCREEN.replace(/\s+/g, '');
  const rules: string[] = [];
  let from = 0;
  for (;;) {
    const at = text.indexOf(query, from);
    if (at < 0) break;
    const end = text.indexOf('}}', at);
    const block = text.slice(at, end + 2);
    if (block.includes(`.${name}`)) rules.push(block);
    from = at + query.length;
  }
  return rules.join('\n');
}

import { render, screen } from '@testing-library/react';
import { beforeAll, describe, expect, it } from 'vitest';
import i18n from '../../i18n/i18n';
import { E2eEncryptedLabel } from './E2eEncryptedLabel';

const GROUP_TOOLTIP =
  "Messages in this group are encrypted on your device. Only its members can read them. Photos and files aren't encrypted yet.";
const DM_TOOLTIP =
  "Messages in this conversation are encrypted on your device. Only the people in it can read them. Photos and files aren't encrypted yet.";

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

describe('E2eEncryptedLabel', () => {
  it.each([
    ['group', GROUP_TOOLTIP],
    ['direct', DM_TOOLTIP],
  ] as const)(
    'a line says "End-to-end encrypted" for a %s conversation',
    (conversation, tooltip) => {
      render(<E2eEncryptedLabel conversation={conversation} variant="line" />);
      const label = screen.getByTestId('e2e-encrypted-label');
      expect(label).toHaveTextContent('End-to-end encrypted');
      expect(label.getAttribute('aria-label')).toBe(tooltip);
    }
  );

  it.each([
    ['group', GROUP_TOOLTIP],
    ['direct', DM_TOOLTIP],
  ] as const)(
    'the lock alone is named "End-to-end encrypted" (%s)',
    (conversation, tooltip) => {
      render(<E2eEncryptedLabel conversation={conversation} variant="icon" />);
      const lock = screen.getByRole('img', { name: 'End-to-end encrypted' });
      expect(lock.textContent).toBe('');
      // The tooltip's text describes it.
      expect(lock.getAttribute('title')).toBe(tooltip);
    }
  );
});

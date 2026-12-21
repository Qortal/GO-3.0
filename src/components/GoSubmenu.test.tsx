import { describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MenuItem } from '@mui/material';
import { ANDROID_BACK_EVENT } from '../bridge/capacitorBridge';
import { BACK_PRIORITY, useAndroidBack } from '../utils/androidBack';
import { GoSubmenu } from './GoSubmenu';

function Harness({ onParentBack }: { onParentBack: () => void }) {
  // The menu the row sits in, which Back would close after the submenu.
  useAndroidBack(
    () => {
      onParentBack();
      return true;
    },
    { priority: BACK_PRIORITY.dialog, enabled: true }
  );
  return (
    <GoSubmenu label="Mute Group">
      {(closeSubmenu) => <MenuItem onClick={closeSubmenu}>For 1 Hour</MenuItem>}
    </GoSubmenu>
  );
}

const pressBack = () => {
  act(() => {
    window.dispatchEvent(
      new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true })
    );
  });
};

describe('GoSubmenu', () => {
  it('opens its rows on a tap, not before', () => {
    render(<Harness onParentBack={() => {}} />);

    expect(screen.queryByText('For 1 Hour')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Mute Group'));
    expect(screen.getByText('For 1 Hour')).toBeInTheDocument();
  });

  it('closes on Android Back before the menu under it', () => {
    let parentBacks = 0;
    render(<Harness onParentBack={() => (parentBacks += 1)} />);
    fireEvent.click(screen.getByText('Mute Group'));

    pressBack();

    expect(screen.queryByText('For 1 Hour')).not.toBeVisible();
    expect(parentBacks).toBe(0);

    pressBack();
    expect(parentBacks).toBe(1);
  });

  it('hands its rows a way to close it', () => {
    render(<Harness onParentBack={() => {}} />);
    fireEvent.click(screen.getByText('Mute Group'));

    fireEvent.click(screen.getByText('For 1 Hour'));

    expect(
      screen.getByRole('menuitem', { name: /Mute Group/ })
    ).toHaveAttribute('aria-expanded', 'false');
  });
});

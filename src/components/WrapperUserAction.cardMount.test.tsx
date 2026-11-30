import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { cardRenders } = vi.hoisted(() => ({
  cardRenders: [] as Array<{
    id: string;
    open: boolean;
    onClose: () => void;
  }>,
}));

vi.mock('./Chat/ReticulumUserCard', () => ({
  ReticulumUserCard: ({ anchorEl, data, onClose }) => {
    cardRenders.push({ id: data.address, open: Boolean(anchorEl), onClose });
    return (
      <div data-testid={`card-${data.address}`}>
        {anchorEl ? 'open' : 'closed'}
      </div>
    );
  },
}));
vi.mock('./Chat/ReticulumHideUserAction', () => ({
  ReticulumHideUserAction: () => null,
}));
vi.mock('./ContextMenu', () => ({
  CustomStyledMenu: () => null,
}));

import { WrapperUserAction } from './WrapperUserAction';

const cardData = (address: string) => ({
  address,
  isMinterResolved: true,
  isOwn: false,
  status: 'online',
});

const UserName = ({ address, name }: { address: string; name: string }) => (
  <WrapperUserAction
    address={address}
    name={name}
    disabled={false}
    reticulumUserCard={cardData(address)}
    reticulumSilenceContext={undefined}
  >
    <span>{name}</span>
  </WrapperUserAction>
);

const lastRenderOf = (id: string) =>
  [...cardRenders].reverse().find((entry) => entry.id === id);

describe('WrapperUserAction user card', () => {
  afterEach(() => {
    cleanup();
    cardRenders.length = 0;
  });

  it('does not render the closed card before the first tap', () => {
    render(<UserName address="QA" name="alice" />);
    expect(screen.queryByTestId('card-QA')).toBeNull();
    expect(cardRenders).toHaveLength(0);
  });

  it('mounts the card already open on the first tap', () => {
    render(<UserName address="QA" name="alice" />);
    fireEvent.click(screen.getByText('alice'));
    expect(cardRenders[0]).toMatchObject({ id: 'QA', open: true });
    expect(screen.getByTestId('card-QA').textContent).toBe('open');
  });

  it('keeps the card mounted after it closes', () => {
    render(<UserName address="QA" name="alice" />);
    fireEvent.click(screen.getByText('alice'));
    act(() => lastRenderOf('QA')?.onClose());
    expect(screen.getByTestId('card-QA').textContent).toBe('closed');
    fireEvent.click(screen.getByText('alice'));
    expect(screen.getByTestId('card-QA').textContent).toBe('open');
  });

  it('closes the open card when another one opens', () => {
    render(
      <>
        <UserName address="QA" name="alice" />
        <UserName address="QB" name="bob" />
      </>
    );
    fireEvent.click(screen.getByText('alice'));
    expect(screen.queryByTestId('card-QB')).toBeNull();
    fireEvent.click(screen.getByText('bob'));
    expect(screen.getByTestId('card-QA').textContent).toBe('closed');
    expect(screen.getByTestId('card-QB').textContent).toBe('open');
  });
});

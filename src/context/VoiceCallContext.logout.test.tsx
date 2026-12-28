import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const call = vi.hoisted(() => ({
  state: 'idle',
  hangUp: vi.fn(async () => undefined),
}));
vi.mock('../hooks/useVoiceCall', () => ({
  useVoiceCall: () => ({ callState: call.state, hangUp: call.hangUp }),
}));
vi.mock('../hooks/useDmFriendRemovalSync', () => ({
  useDmFriendRemovalSync: () => undefined,
}));

import { endCallForLogout } from '../lib/call/endCallForLogout';
import { VoiceCallProvider } from './VoiceCallContext';

const tree = <VoiceCallProvider>{null}</VoiceCallProvider>;

afterEach(() => {
  cleanup();
  call.hangUp.mockClear();
});

describe('logging out during a 1:1 call', () => {
  it.each(['calling', 'connected'])('hangs up a call that is %s', async (s) => {
    // The call starts after the provider mounted: its state now counts.
    call.state = 'idle';
    const view = render(tree);
    call.state = s;
    view.rerender(<VoiceCallProvider>{null}</VoiceCallProvider>);
    await endCallForLogout();
    expect(call.hangUp).toHaveBeenCalledTimes(1);
  });

  it.each(['idle', 'ended'])('leaves a call that is %s alone', async (s) => {
    call.state = s;
    render(tree);
    await endCallForLogout();
    expect(call.hangUp).not.toHaveBeenCalled();
  });

  it('is gone with the provider', async () => {
    call.state = 'connected';
    render(tree).unmount();
    await endCallForLogout();
    expect(call.hangUp).not.toHaveBeenCalled();
  });
});

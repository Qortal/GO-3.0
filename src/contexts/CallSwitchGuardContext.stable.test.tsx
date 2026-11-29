import { act, fireEvent, render, screen } from '@testing-library/react';
import { memo, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Each read hands out a NEW object, as a provider that re-renders would.
const voice = vi.hoisted(() => ({
  callState: 'idle',
  activeCallChatId: null as string | null,
  hangUps: [] as Array<() => Promise<void>>,
}));
const group = vi.hoisted(() => ({ roomState: 'idle', roomId: null }));

vi.mock('../context/VoiceCallContext', () => ({
  useVoiceCallContext: () => {
    const hangUp = vi.fn(async () => {
      voice.callState = 'idle';
    });
    voice.hangUps.push(hangUp);
    return {
      callState: voice.callState,
      activeCallChatId: voice.activeCallChatId,
      incomingCall: null,
      hangUp,
    };
  },
}));
vi.mock('./GroupCallContext', () => ({
  useGroupCallContext: () => ({
    roomState: group.roomState,
    roomId: group.roomId,
    leaveGroupCall: vi.fn(async () => {}),
  }),
}));

import {
  CallSwitchGuardProvider,
  useCallSwitchGuard,
} from './CallSwitchGuardContext';

let probeRenders = 0;
let guard: ReturnType<typeof useCallSwitchGuard> | null = null;
const Probe = memo(function Probe() {
  guard = useCallSwitchGuard();
  probeRenders += 1;
  return null;
});

let bumpParent: () => void = () => {};
function Parent() {
  const [count, setCount] = useState(0);
  bumpParent = () => setCount((n) => n + 1);
  return (
    <div data-count={count}>
      <CallSwitchGuardProvider>
        <Probe />
      </CallSwitchGuardProvider>
    </div>
  );
}

describe('CallSwitchGuardProvider value', () => {
  beforeEach(() => {
    probeRenders = 0;
    guard = null;
    voice.callState = 'idle';
    voice.activeCallChatId = null;
    voice.hangUps = [];
  });

  it('stays the same while the call objects are rebuilt', async () => {
    render(<Parent />);
    expect(probeRenders).toBe(1);
    for (let i = 0; i < 3; i += 1) {
      act(() => bumpParent());
    }
    // The memoized reader of the guard was not re-rendered.
    expect(probeRenders).toBe(1);
    await expect(
      guard!.confirmCallSwitch({ type: 'direct', chatId: 'x' })
    ).resolves.toBe(true);
  });

  it('drops the current call with its latest hang-up', async () => {
    voice.callState = 'connected';
    voice.activeCallChatId = 'direct:a';
    render(<Parent />);
    act(() => bumpParent());

    let switched: Promise<boolean> | null = null;
    act(() => {
      switched = guard!.confirmCallSwitch({
        type: 'direct',
        chatId: 'direct:b',
      });
    });
    const button = await screen.findByText('Drop and continue');
    // The hang-up of the last render before the user confirms, not the one
    // there was when the switch was asked for.
    const latestHangUp = voice.hangUps[voice.hangUps.length - 1];
    expect(voice.hangUps.length).toBeGreaterThan(2);
    await act(async () => {
      fireEvent.click(button);
    });
    // The hang-up ended the call; the provider sees it on its next render.
    let result: boolean | null = null;
    await act(async () => {
      bumpParent();
      result = await switched;
    });
    expect(result).toBe(true);
    expect(latestHangUp).toHaveBeenCalledTimes(1);
    for (const hangUp of voice.hangUps) {
      if (hangUp !== latestHangUp) expect(hangUp).not.toHaveBeenCalled();
    }
  });
});

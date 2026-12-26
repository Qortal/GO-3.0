import {
  createContext,
  useContext,
  useEffect,
  useRef,
  type ReactNode,
} from 'react';
import { useVoiceCall, type UseVoiceCallReturn } from '../hooks/useVoiceCall';
import { useDmFriendRemovalSync } from '../hooks/useDmFriendRemovalSync';
import { registerCallEnderForLogout } from '../lib/call/endCallForLogout';

const VoiceCallContext = createContext<UseVoiceCallReturn | null>(null);

export function VoiceCallProvider({ children }: { children: ReactNode }) {
  const value = useVoiceCall();
  const callRef = useRef(value);
  callRef.current = value;
  useEffect(
    () =>
      registerCallEnderForLogout(async () => {
        const { callState, hangUp } = callRef.current;
        if (callState === 'calling' || callState === 'connected') {
          await hangUp();
        }
      }),
    []
  );
  // GO: a friend removed on another device stops being a friend here.
  useDmFriendRemovalSync();
  return (
    <VoiceCallContext.Provider value={value}>{children}</VoiceCallContext.Provider>
  );
}

export function useVoiceCallContext(): UseVoiceCallReturn {
  const ctx = useContext(VoiceCallContext);
  if (!ctx) {
    throw new Error('useVoiceCallContext must be used within VoiceCallProvider');
  }
  return ctx;
}

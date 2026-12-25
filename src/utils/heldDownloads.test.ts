import { beforeEach, describe, expect, it, vi } from 'vitest';

// A phone with Android 8/9 where GO may not write to Documents yet.
const phone = vi.hoisted(() => {
  const listeners = new Set<(event: { id: string }) => void>();
  return {
    listeners,
    events: [] as string[],
    messages: [] as { type: string; message: string }[],
    answer: async () => ({ granted: true, canAsk: true }),
    asked: 0,
    FileWriter: {
      addListener: async (
        name: string,
        listener: (event: { id: string }) => void
      ) => {
        expect(name).toBe('downloadHeld');
        listeners.add(listener);
        return { remove: async () => void listeners.delete(listener) };
      },
      storagePermissionState: async () => ({ needed: true, state: 'prompt' }),
      ensureStoragePermission: async () => {
        phone.asked++;
        return phone.answer();
      },
      answerHeldDownload: async (options: { id: string; allowed: boolean }) => {
        phone.events.push(
          `${options.allowed ? 'start' : 'drop'} ${options.id}`
        );
      },
    },
  };
});

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' },
  registerPlugin: (name: string) =>
    (phone as unknown as Record<string, unknown>)[name] ?? {},
}));
vi.mock('./events', () => ({
  executeEvent: (name: string, detail: { type: string; message: string }) => {
    if (name === 'openGlobalSnackBar') phone.messages.push(detail);
  },
}));
vi.mock('i18next', () => ({ default: { t: (key: string) => key } }));

const tap = (id: string) => phone.listeners.forEach((tell) => tell({ id }));

describe('download links in Q-Apps on Android 8/9', () => {
  let stop: () => void;

  beforeEach(async () => {
    stop?.();
    phone.listeners.clear();
    phone.events.length = 0;
    phone.messages.length = 0;
    phone.asked = 0;
    // The answer is kept for the run of the app.
    vi.resetModules();
    const { startHeldDownloadsListener } = await import('./heldDownloads');
    stop = startHeldDownloadsListener();
    await vi.waitFor(() => expect(phone.listeners.size).toBe(1));
  });

  it('asks once, says what for, and starts them in order', async () => {
    let allow = () => {};
    phone.answer = () =>
      new Promise((resolve) => {
        allow = () => resolve({ granted: true, canAsk: true });
      });
    tap('a');
    tap('b');
    await vi.waitFor(() => expect(phone.asked).toBe(1));
    tap('c');
    expect(phone.messages).toMatchObject([
      { type: 'info', message: 'core:file_transfer.storage_permission_ask' },
    ]);
    expect(phone.events).toEqual([]);

    allow();
    await vi.waitFor(() =>
      expect(phone.events).toEqual(['start a', 'start b', 'start c'])
    );
    expect(phone.asked).toBe(1);
  });

  it('drops one after a no, and asks again for the next', async () => {
    phone.answer = async () => ({ granted: false, canAsk: true });
    tap('a');
    await vi.waitFor(() => expect(phone.events).toEqual(['drop a']));
    expect(phone.messages[phone.messages.length - 1]).toMatchObject({
      type: 'error',
      message: 'core:file_transfer.storage_permission',
    });

    phone.answer = async () => ({ granted: true, canAsk: true });
    tap('b');
    await vi.waitFor(() => expect(phone.events).toEqual(['drop a', 'start b']));
  });

  it('points to the settings once after a no for good', async () => {
    phone.answer = async () => ({ granted: false, canAsk: false });
    tap('a');
    await vi.waitFor(() => expect(phone.events).toEqual(['drop a']));
    expect(phone.messages.filter(({ type }) => type === 'error')).toMatchObject(
      [{ message: 'core:file_transfer.storage_permission_settings' }]
    );
  });
});

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// A photo or file of a message that waits to be sent again, with the engine's
// real store and a clock that can be moved: no message refers to it, so only
// the page's hold keeps it.
const engine = vi.hoisted(() => ({
  dir: '',
  manager: { on: () => {} } as any,
  now: 1_000_000,
  store: undefined as any,
}));

vi.mock('../../../electron/src/reticulum-chat', () => ({
  startReticulumChatManager: () => engine.manager,
  stopReticulumChatManager: vi.fn(),
  getReticulumChatManager: () => engine.manager,
}));
vi.mock(
  '../../../electron/src/reticulum-resource-store',
  async (importOriginal) => {
    const original =
      await importOriginal<
        typeof import('../../../electron/src/reticulum-resource-store')
      >();
    return {
      ...original,
      ReticulumResourceStore: class extends original.ReticulumResourceStore {
        constructor() {
          super({
            dbPath: path.join(engine.dir, 'resources.db'),
            rootDir: path.join(engine.dir, 'resources'),
            now: () => engine.now,
          });
          engine.store = this;
        }
      },
    };
  }
);
vi.mock('./wireBridge', () => ({
  MobileReticulumBridge: class {
    on(): void {}
    hasAdmittedOverlayLink(): boolean {
      return false;
    }
    markStopped(): void {}
    sweepStagingOnce(): void {}
    dispatchPythonEvent(): void {}
  },
}));
vi.mock('./resourceStaging', () => ({ ReticulumResourceStaging: class {} }));

// A slow computer takes its time to load the engine's modules.
vi.setConfig({ hookTimeout: 60_000, testTimeout: 30_000 });

let host: typeof import('./engineHost');
let nextCallId = 0;

const call = async (method: string, ...args: unknown[]) => {
  const id = ++nextCallId;
  host.handleMainMessage({ t: 'rpc', id, method, args });
  const answer = () =>
    vi
      .mocked(self.postMessage)
      .mock.calls.map(([message]) => message as any)
      .find((message) => message?.t === 'rpcres' && message.id === id);
  await vi.waitFor(() => expect(answer()).toBeTruthy());
  return answer().value;
};

/** Minutes go by, and the store tidies up. */
const wait = async (minutes: number) => {
  engine.now += minutes * 60_000;
  await engine.store.cleanupStorage('test');
};

const storePhoto = (name: string): string => {
  const sourcePath = path.join(engine.dir, name);
  fs.writeFileSync(sourcePath, `pixels of ${name}`);
  return engine.store.importLocalFile({
    sourcePath,
    namespace: 'reticulum-group-resource',
    fileName: name,
    mimeType: 'image/webp',
    encrypted: false,
  }).fileHash;
};
const isStored = async (fileHash: string) =>
  (await call('resource:getStatus', fileHash)).complete;

beforeEach(async () => {
  vi.resetModules();
  vi.spyOn(self, 'postMessage').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  engine.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'held-files-test-'));
  host = await import('./engineHost');
  host.startEngine({ apiBase: 'http://127.0.0.1:12391' });
});

afterEach(() => {
  host.handleMainMessage({ t: 'stop' });
  engine.store?.close();
  fs.rmSync(engine.dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

it('keeps a held file past the half hour, until it is let go', async () => {
  const held = storePhoto('held.webp');
  const other = storePhoto('other.webp');
  await call('resource:hold', 'message-1', held);
  await call('resource:hold', 'message-2', held);

  await wait(31);
  expect(await isStored(other)).toBe(false);
  expect(await isStored(held)).toBe(true);
  await wait(24 * 60);
  expect(await isStored(held)).toBe(true);

  // The other message still needs it.
  await call('resource:release', 'message-1');
  await wait(31);
  expect(await isStored(held)).toBe(true);
  await call('resource:release', 'message-2');
  await wait(31);
  expect(await isStored(held)).toBe(false);
});

it('does not keep one for ever when GO was closed meanwhile', async () => {
  const held = storePhoto('held.webp');
  await call('resource:hold', 'message-1', held);
  await wait(8 * 24 * 60);
  expect(await isStored(held)).toBe(false);
});

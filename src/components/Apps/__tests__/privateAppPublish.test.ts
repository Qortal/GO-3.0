import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { publishPrivateApp } from '../privateAppPublish';

const ZIP_BYTES = [80, 75, 3, 4, 20, 0, 255];
const LOGO_BYTES = [82, 73, 70, 70, 0, 200];
const bytes = (values: number[]) => new Blob([new Uint8Array(values)]);
const base64 = (values: number[]) => btoa(String.fromCharCode(...values));

const app = {
  appName: 'Größe 日本',
  groupId: 42,
  identifier: 'q-notes',
  logo: bytes(LOGO_BYTES),
  name: 'alice',
  service: 'DOCUMENT',
  zip: bytes(ZIP_BYTES),
};

describe('publishPrivateApp', () => {
  let sendMessage: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    sendMessage = vi.fn(async (action: string) =>
      action === 'ENCRYPT_QORTAL_GROUP_DATA' ? 'ENCRYPTED' : { signature: 's' }
    );
    window.sendMessage = sendMessage as unknown as typeof window.sendMessage;
  });
  afterEach(() => {
    delete (window as { sendMessage?: unknown }).sendMessage;
  });

  /** What is encrypted, as text. */
  const packed = () =>
    new TextDecoder().decode(
      Uint8Array.from(atob(sendMessage.mock.calls[0][1].base64), (char) =>
        char.charCodeAt(0)
      )
    );

  // The desktop Hub opens, lists and updates what is published here: neither
  // the packed text nor the request may change without it.
  it('packs and publishes an app byte for byte as the desktop Hub does', async () => {
    await publishPrivateApp(app);

    expect(packed()).toBe(
      `{"app":"${base64(ZIP_BYTES)}","logo":"${base64(LOGO_BYTES)}","name":"Größe 日本"}`
    );
    expect(sendMessage.mock.calls).toEqual([
      [
        'ENCRYPT_QORTAL_GROUP_DATA',
        { base64: expect.any(String), groupId: 42 },
      ],
      [
        'publishOnQDN',
        {
          data: 'ENCRYPTED',
          description: 'qortal-hub-private-app;groupId=42',
          identifier: 'q-notes',
          name: 'alice',
          service: 'DOCUMENT',
          uploadType: 'base64',
        },
        // An hour, not the usual 10 minutes.
        3_600_000,
      ],
    ]);
  });

  it('keeps the published logo as it is when no new one was chosen', async () => {
    await publishPrivateApp({ ...app, logo: 'iVBORw0KGgo=' });
    expect(JSON.parse(packed()).logo).toBe('iVBORw0KGgo=');
  });

  it('tells the logo and the time it was published with, if it is known', async () => {
    expect(await publishPrivateApp(app)).toEqual({ logo: base64(LOGO_BYTES) });
    sendMessage.mockImplementation(async (action: string) =>
      action === 'publishOnQDN'
        ? { signature: 's', timestamp: 1234 }
        : 'ENCRYPTED'
    );
    expect(await publishPrivateApp(app)).toEqual({
      logo: base64(LOGO_BYTES),
      publishedAt: 1234,
    });
  });

  it('says what it is doing, in order', async () => {
    const steps: string[] = [];
    await publishPrivateApp(app, (step) => steps.push(step));
    expect(steps).toEqual(['preparing', 'encrypting', 'publishing']);
  });

  it('publishes nothing when the app could not be encrypted, and says why', async () => {
    sendMessage.mockResolvedValue({ error: 'No group key' });
    await expect(publishPrivateApp(app)).rejects.toThrow('No group key');
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it('passes on why the publish was refused', async () => {
    sendMessage.mockImplementation(async (action: string) =>
      action === 'publishOnQDN' ? { error: 'Not enough QORT' } : 'ENCRYPTED'
    );
    await expect(publishPrivateApp(app)).rejects.toThrow('Not enough QORT');
  });
});

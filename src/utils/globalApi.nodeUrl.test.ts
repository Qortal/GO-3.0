import { describe, expect, it, vi } from 'vitest';
import { getBaseApiReact, handleSetGlobalApikey } from './globalApi';
import { subscribeToNodeUrl } from './nodeUrlListeners';

describe('the node GO uses', () => {
  it('tells who listens once the new address is there', () => {
    const seen: string[] = [];
    const stop = subscribeToNodeUrl(() => seen.push(getBaseApiReact()));
    handleSetGlobalApikey({ url: 'https://one.test', apikey: '' });
    handleSetGlobalApikey({ url: 'https://two.test', apikey: 'key' });
    expect(seen).toEqual(['https://one.test', 'https://two.test']);

    stop();
    const late = vi.fn();
    subscribeToNodeUrl(late)();
    handleSetGlobalApikey(null);
    expect(late).not.toHaveBeenCalled();
    expect(seen).toHaveLength(2);
  });
});

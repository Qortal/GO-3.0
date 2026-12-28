/**
 * The address of the node GO uses, for who wants to know when it changes.
 * Kept apart from globalApi.ts, which sets it. Empty until a node is chosen,
 * and while GO uses the one it comes with.
 */
let nodeUrl = '';
const listeners = new Set<() => void>();

export const currentNodeUrl = (): string => nodeUrl;

export const subscribeToNodeUrl = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const nodeUrlChanged = (url: string): void => {
  const next = url.replace(/\/+$/, '');
  if (next === nodeUrl) return;
  nodeUrl = next;
  [...listeners].forEach((listener) => listener());
};

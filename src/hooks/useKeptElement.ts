import { useCallback, useLayoutEffect, useRef, useState } from 'react';

/**
 * An element handed out through a callback ref, kept while an <Activity>
 * hides it: `const [element, ref] = useKeptElement()`.
 *
 * Hiding an <Activity> calls the refs inside it with null and showing it
 * calls them again with the same nodes. With a useState setter as the ref,
 * the owner rendered twice for nothing on every switch: once as the section
 * hid, and once more inside the reveal (where React folds every waiting
 * update into the same blocking render before the first frame).
 *
 * - The same node again sets nothing.
 * - A null clears the element only once the node has left the document,
 *   checked after the commit (React detaches a ref before it removes the
 *   node). A hidden node stays in the document, so it is kept.
 * - A node that replaces it in the same commit is kept, never null between.
 * - React deletes a hidden subtree without calling its refs, so on each of
 *   its renders the owner also drops a node that has left the document.
 *
 * Only for a ref that stays on its element: a ref taken off a node that
 * stays in the page (ref={cond ? ref : undefined}) would keep that node.
 */
export function useKeptElement<T extends Element>(): [
  T | null,
  (node: T | null) => void,
] {
  const [element, setElement] = useState<T | null>(null);
  // What `element` was last set to, read without a render.
  const heldRef = useRef<T | null>(null);

  const ref = useCallback((node: T | null) => {
    if (node) {
      if (heldRef.current === node) return;
      heldRef.current = node;
      setElement(node);
      return;
    }
    const held = heldRef.current;
    if (!held) return;
    queueMicrotask(() => {
      // Replaced meanwhile, or still in the page (a hidden <Activity>).
      if (heldRef.current !== held || held.isConnected) return;
      heldRef.current = null;
      setElement(null);
    });
  }, []);

  useLayoutEffect(() => {
    const held = heldRef.current;
    if (!held || held.isConnected) return;
    heldRef.current = null;
    setElement(null);
  });

  return [element, ref];
}

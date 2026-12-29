/**
 * A made-up node for the tests that look up a name: who has one, and what each
 * has published. Answers as Core does, or not at all.
 */
import { vi } from 'vitest';

export type NameService = 'APP' | 'WEBSITE';
export type Answer = { status: number; body: unknown } | 'silent' | 'error';
type Question = NameService | 'names' | 'tip';

const answer = (status: number, body: unknown) =>
  ({
    ok: status === 200,
    status,
    json: async () => body,
  }) as Response;

/** Core's folded spelling, in which "t0rq" stands for Torq. */
const fold = (name: string) =>
  name.toLowerCase().replace(/o/g, '0').replace(/l/g, '1');

/** Takes the place of `fetch` until vi.unstubAllGlobals(). */
export function stubNameNode() {
  const names: Record<string, string> = {};
  const node = {
    published: [] as { service: NameService; name: string }[],
    /** What was asked, but for the library's whole list. */
    asked: [] as string[],
    /** What it does instead of answering. */
    instead: {} as Partial<Record<Question, Answer>>,
    /** When the newest block was made. */
    newestBlock: Date.now() - 60_000,
    /** Gives somebody the name, with what they have published under it. */
    register: (name: string, ...services: NameService[]) => {
      names[fold(name)] = name;
      services.forEach((service) => node.published.push({ service, name }));
    },
    /** Every answer waits for this. */
    answersAfter: undefined as Promise<void> | undefined,
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, options?: { signal?: AbortSignal }) => {
      const { pathname, searchParams } = new URL(url);
      const service = searchParams.get('service') as NameService | null;
      // The library's whole list.
      if (service && !searchParams.has('name')) return answer(503, null);
      node.asked.push(pathname + (service ?? ''));
      const question =
        service ?? (pathname === '/blocks/last' ? 'tip' : 'names');
      const other = node.instead[question];
      if (other === 'silent') {
        return new Promise<Response>((_, reject) =>
          options?.signal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError'))
          )
        );
      }
      await node.answersAfter;
      if (other === 'error') throw new TypeError('Failed to fetch');
      if (other) return answer(other.status, other.body);
      if (question === 'tip') {
        return answer(200, { height: 1, timestamp: node.newestBlock });
      }
      if (question === 'names') {
        const typed = decodeURIComponent(pathname.slice('/names/'.length));
        const name = names[fold(typed)];
        return name
          ? answer(200, { name, reducedName: fold(name), owner: 'Qowner' })
          : answer(404, { error: 401, message: 'name unknown' });
      }
      // Core compares these with the name as it is written, in any case.
      const wanted = String(searchParams.get('name')).toLowerCase();
      return answer(
        200,
        node.published.filter(
          (item) =>
            item.service === service && item.name.toLowerCase() === wanted
        )
      );
    })
  );
  return node;
}

export type NameTestNode = ReturnType<typeof stubNameNode>;

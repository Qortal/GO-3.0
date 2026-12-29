import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  splitFirstMatch,
  appMatchesSearchQuery,
  buildAppsSearchSuggestions as buildAllSuggestions,
  canOpenQueryAsQortalLink,
  isBareQortalNameQuery,
  normalizeQortalInput,
  openAppsSearchLink,
  scoreAppSearchMatch,
  titleAcronym,
  typedNameOf,
} from './appsDashboardSearch';

/** Without the row that ends every list: the search in the library. */
const buildAppsSearchSuggestions = (
  ...args: Parameters<typeof buildAllSuggestions>
) => buildAllSuggestions(...args).filter(({ type }) => type !== 'library');

const qwb = {
  name: 'QWB',
  service: 'APP',
  metadata: {
    title: 'Qortal Web Builder',
    description:
      'Interactive Qortal Website Builder. Create Your personalized page.',
    tags: ['web', 'builder', 'QWB', 'shop', 'blog'],
  },
};

const quitter = {
  name: 'Quitter',
  service: 'APP',
  metadata: {
    title: 'Quitter',
    description: 'Decentralized social network',
    tags: ['social'],
  },
};

describe('appsDashboardSearch matching', () => {
  it('builds an acronym from title words', () => {
    expect(titleAcronym('Qortal Web Builder')).toBe('qwb');
  });

  it('matches QWB by name, tag, and title acronym', () => {
    expect(scoreAppSearchMatch(qwb, 'QWB')).toBeGreaterThanOrEqual(1000);
    expect(appMatchesSearchQuery(qwb, 'qwb')).toBe(true);
    expect(
      appMatchesSearchQuery(
        {
          ...qwb,
          name: 'SomePublisher',
          metadata: { ...qwb.metadata, tags: ['QWB'] },
        },
        'qwb'
      )
    ).toBe(true);
    expect(
      appMatchesSearchQuery(
        {
          ...qwb,
          name: 'SomePublisher',
          metadata: {
            title: 'Qortal Web Builder',
            description: 'builder',
            tags: [],
          },
        },
        'qwb'
      )
    ).toBe(true);
  });

  it('surfaces QWB as the first suggestion for query "QWB"', () => {
    const suggestions = buildAppsSearchSuggestions(
      'QWB',
      [quitter, qwb],
      'Open as Qortal link'
    );
    expect(suggestions[0]).toEqual({ type: 'app', app: qwb });
    expect(suggestions.some((item) => item.type === 'link')).toBe(false);
  });

  it('still offers open-as-link for explicit qortal paths', () => {
    const suggestions = buildAppsSearchSuggestions(
      'APP/QWB',
      [qwb],
      'Open as Qortal link'
    );
    expect(suggestions.some((item) => item.type === 'link')).toBe(true);
  });

  it('detects bare name queries', () => {
    expect(isBareQortalNameQuery('QWB')).toBe(true);
    expect(isBareQortalNameQuery('qortal://QWB')).toBe(true);
    expect(isBareQortalNameQuery('APP/QWB')).toBe(false);
    expect(isBareQortalNameQuery('qortal://APP/QWB')).toBe(false);
  });
});

// The top bar's search opens every kind of qortal:// link GO opens.
describe('appsDashboardSearch qortal:// links', () => {
  const WATCHED = ['addTab', 'open-apps-mode', 'openAppPage'];
  let events: [string, unknown][] = [];
  const record = (e: Event) => events.push([e.type, (e as CustomEvent).detail]);

  beforeEach(() => {
    vi.useFakeTimers();
    events = [];
    WATCHED.forEach((name) => document.addEventListener(name, record));
  });

  afterEach(() => {
    WATCHED.forEach((name) => document.removeEventListener(name, record));
    vi.useRealTimers();
  });

  it.each([
    'qortal://use-app-page/APP/Q-Blog',
    'use-app-page/website/My%20Site',
    'qortal://use-group/action-join/groupid-5',
    'QORTAL://APP/Q-Tube',
  ])('offers to open %s as a link', (query) => {
    expect(canOpenQueryAsQortalLink(query)).toBe(true);
    const suggestions = buildAppsSearchSuggestions(
      query,
      [qwb],
      'Open as Qortal link'
    );
    expect(suggestions).toContainEqual({
      type: 'link',
      label: 'Open as Qortal link',
    });
  });

  it.each(['qortal://use-app-page/APP/..', 'qortal://APP/Q-Wallets/../Evil'])(
    "doesn't offer %s",
    (query) => {
      expect(canOpenQueryAsQortalLink(query)).toBe(false);
      expect(openAppsSearchLink(query)).toBe(false);
    }
  );

  it("opens an app's page, not the app", () => {
    expect(openAppsSearchLink('qortal://use-app-page/APP/QWB')).toBe(true);
    vi.runAllTimers();
    expect(events).toEqual([
      ['open-apps-mode', {}],
      ['openAppPage', { data: { name: 'QWB', service: 'APP' } }],
    ]);
  });

  it('offers no link for words that can be no name', () => {
    const long = `why ${'so '.repeat(20)}long?`;
    for (const query of ['to', 'qortal://to', long, `a/${long}`]) {
      expect(buildAppsSearchSuggestions(query, [], 'Open as link')).toEqual([]);
    }
    expect(
      buildAppsSearchSuggestions('qortal://qwb?post=1', [], 'Open as link')
    ).toEqual([{ type: 'link', label: 'Open as link' }]);
  });
});

describe('typedNameOf', () => {
  it('is a name on its own', () => {
    expect(typedNameOf(' torq ')).toBe('torq');
    expect(typedNameOf('qortal://torq')).toBe('torq');
    expect(typedNameOf('Simon   James')).toBe('Simon James');
  });

  it('has any sign in it that a name can have', () => {
    for (const name of ['torq?post=1', 'rip#3088', '%reset -f', 'and/or']) {
      expect(typedNameOf(name)).toBe(name);
    }
  });

  it('is null for what no name can be', () => {
    for (const query of ['to', 'qortal://to', 'x'.repeat(41)]) {
      expect(typedNameOf(query)).toBeNull();
    }
  });

  it('is null for a link to something in it', () => {
    for (const query of [
      '',
      'qortal://APP/Torq',
      'APP/Torq',
      'qortal://torq?post=1',
      'https://qortal.name/APP/Torq',
      '..',
    ]) {
      expect(typedNameOf(query)).toBeNull();
    }
  });
});

describe('splitFirstMatch', () => {
  it('splits around the first match, any case', () => {
    expect(splitFirstMatch('Q-Tube test', 'TEST')).toEqual({
      before: 'Q-Tube ',
      match: 'test',
      after: '',
    });
    expect(splitFirstMatch('testing test', 'test')).toEqual({
      before: '',
      match: 'test',
      after: 'ing test',
    });
  });

  it('keeps the whole text when nothing matches', () => {
    expect(splitFirstMatch('Q-Mail', 'zz')).toEqual({
      before: 'Q-Mail',
      match: '',
      after: '',
    });
    expect(splitFirstMatch('Q-Mail', '  ')).toEqual({
      before: 'Q-Mail',
      match: '',
      after: '',
    });
  });
});

describe('buildAppsSearchSuggestions with open tabs and pinned apps', () => {
  const app = (name: string, title = name, service = 'APP') => ({
    name,
    service,
    metadata: { title },
  });
  const library = [app('Q-Tube'), app('Q-Mail'), app('Q-Share', 'Tube Share')];
  const tab = (tabId: string, name: string, title = name, extra = {}) => ({
    tab: { tabId, service: 'APP', name, ...extra },
    title,
  });
  const find = (
    query: string,
    sources: Parameters<typeof buildAppsSearchSuggestions>[4]
  ) => buildAppsSearchSuggestions(query, library, 'Open as link', {}, sources);
  const names = (list: ReturnType<typeof find>) =>
    list.map((item) =>
      item.type === 'link' || item.type === 'name' || item.type === 'library'
        ? item.type
        : item.type === 'app'
          ? `app:${item.app.name}`
          : `${item.type}:${item.title}`
    );

  it('puts the typed name first, then open tabs, pinned apps and the library', () => {
    expect(
      names(
        find('tube', {
          tabs: [tab('t1', 'Q-Tube')],
          saved: [tab('saved:APP|Tuber', 'Tuber')],
        })
      )
    ).toEqual(['name', 'tab:Q-Tube', 'saved:Tuber', 'app:Q-Share']);
  });

  it('ends with the search in the library, for the words or the name', () => {
    const last = (query: string) =>
      buildAllSuggestions(query, library, 'Open as link').slice(-1)[0];
    expect(last(' tube ')).toEqual({ type: 'library', query: 'tube' });
    expect(last('qortal://tube')).toEqual({ type: 'library', query: 'tube' });
    expect(last('')?.type).not.toBe('library');
  });

  it('lists every open window of an app, and the app itself once', () => {
    const list = find('q-tube', {
      tabs: [tab('t1', 'Q-Tube'), tab('t2', 'Q-Tube')],
      saved: [tab('saved:APP|Q-Tube', 'Q-Tube')],
    });
    expect(names(list)).toEqual(['tab:Q-Tube', 'tab:Q-Tube']);
  });

  it('finds a tab by the name it was given, and by its own', () => {
    const renamed = [tab('t1', 'Q-Tube', 'Films')];
    // "Films" itself may be somebody's name.
    expect(names(find('films', { tabs: renamed }))).toEqual([
      'name',
      'tab:Films',
    ]);
    expect(names(find('q-tube', { tabs: renamed }))[0]).toBe('tab:Films');
  });

  it('leaves out the tab on screen, whose app then opens once more', () => {
    const sources = {
      tabs: [tab('t1', 'Q-Tube')],
      saved: [tab('saved:APP|Q-Tube', 'Q-Tube')],
      onScreenTabId: 't1',
    };
    expect(find('q-tube', sources)).toEqual([{ type: 'app', app: library[0] }]);
    // Another window of it is still one to go to.
    expect(
      names(
        find('q-tube', {
          ...sources,
          tabs: [...sources.tabs, tab('t2', 'Q-Tube')],
        })
      )
    ).toEqual(['tab:Q-Tube']);
  });

  it('puts an app typed in full before tabs and pins that hold the word', () => {
    const plus = { tabs: [tab('t1', 'Q-Tube Plus')] };
    expect(names(find('q-tube', plus))).toEqual([
      'app:Q-Tube',
      'tab:Q-Tube Plus',
    ]);
    expect(
      names(find('q-tube', { saved: [tab('saved:APP|x', 'Q-Tube Plus')] }))
    ).toEqual(['app:Q-Tube', 'saved:Q-Tube Plus']);
    // Not for part of the name, which is another name.
    expect(names(find('q-tub', plus)).slice(0, 2)).toEqual([
      'name',
      'tab:Q-Tube Plus',
    ]);
    // A tab or pin of that name stays first.
    expect(
      names(find('q-tube', { tabs: [...plus.tabs, tab('t2', 'Q-Tube')] }))[0]
    ).toBe('tab:Q-Tube');
  });

  describe('a name with an app and a website', () => {
    const website = app('Torq', 'Torq', 'WEBSITE');
    const both = [website, app('Torq'), app('Torquay')];
    const first = (
      sources: Parameters<typeof buildAppsSearchSuggestions>[4],
      counts = {}
    ) =>
      buildAppsSearchSuggestions('torq', both, 'Open as link', counts, sources);

    it('comes with the app first, however often the website was opened', () => {
      const list = first({}, { 'WEBSITE|Torq': 50 });
      expect(list.slice(0, 2)).toEqual([
        { type: 'app', app: both[1] },
        { type: 'app', app: website },
      ]);
      expect(list.map(({ type }) => type)).not.toContain('name');
    });

    it('puts the app before an open or pinned website', () => {
      const site = tab('t1', 'Torq', 'Torq', { service: 'WEBSITE' });
      expect(first({ tabs: [site] })[0]).toEqual({
        type: 'app',
        app: both[1],
      });
      expect(first({ saved: [site] })[0]).toEqual({
        type: 'app',
        app: both[1],
      });
      // The app itself open: its tab, before the website's.
      expect(first({ tabs: [site, tab('t2', 'Torq')] })[0]).toMatchObject({
        type: 'tab',
        tab: { tabId: 't2' },
      });
    });

    it('takes no tab from Dev Mode for the published app', () => {
      const dev = tab('d', 'Torq', 'Torq', { isPreview: true, url: 'x' });
      expect(first({ tabs: [dev] }).slice(0, 2)).toEqual([
        { type: 'app', app: both[1] },
        { type: 'tab', tab: dev.tab, title: 'Torq' },
      ]);
    });

    it('puts the app before a bookmarked page of it', () => {
      expect(
        first({ saved: [tab('saved:page', 'Torq', 'Torq', { path: 'x' })] })[0]
      ).toEqual({ type: 'app', app: both[1] });
    });
  });

  it('offers a name only texts mention before those apps', () => {
    const notes = {
      name: 'Notes',
      service: 'APP',
      metadata: { title: 'Notes', description: 'Made by simon' },
    };
    const list = buildAppsSearchSuggestions('simon', [notes], 'Open as link');
    expect(list.map(({ type }) => type)).toEqual(['name', 'app']);
  });

  it('keeps a bookmarked page beside the open app it is in', () => {
    const list = find('q-tube', {
      tabs: [tab('t1', 'Q-Tube')],
      saved: [tab('saved:page', 'Q-Tube', 'Playlists', { path: 'playlists' })],
    });
    expect(names(list)).toEqual(['tab:Q-Tube', 'saved:Playlists']);
    expect(list[1]).not.toHaveProperty('openTab');
  });

  it('shows at most five tabs and three pinned apps', () => {
    const list = find('app', {
      tabs: Array.from({ length: 9 }, (_, i) => tab(`t${i}`, `App ${i}`)),
      saved: Array.from({ length: 9 }, (_, i) =>
        tab(`saved:APP|App saved ${i}`, `App saved ${i}`)
      ),
    });
    expect(list.filter((item) => item.type === 'tab')).toHaveLength(5);
    expect(list.filter((item) => item.type === 'saved')).toHaveLength(3);
  });

  it('with nothing typed, marks the suggested apps that are open', () => {
    const list = find('', { tabs: [tab('t1', 'Q-Tube')] });
    expect(names(list)).toEqual(['app:Q-Mail', 'app:Q-Tube', 'app:Q-Share']);
    expect(list[0]).not.toHaveProperty('openTab');
    expect(list[1]).toHaveProperty('openTab.tabId', 't1');
    expect(list[2]).not.toHaveProperty('openTab');
  });
});

describe('a web link of a Qortal gateway', () => {
  it('is read as the qortal:// link it stands for', () => {
    expect(normalizeQortalInput(' https://qortal.name/APP/Torq/post/1 ')).toBe(
      'qortal://APP/Torq/post/1'
    );
    expect(canOpenQueryAsQortalLink('https://qortal.name/APP/Torq')).toBe(true);
  });

  it('is not one with an address that leaves the app, or of another site', () => {
    expect(
      canOpenQueryAsQortalLink(
        'https://qortal.name/APP/Torq/..%5C..%5Crender%5CAPP%5CEvil'
      )
    ).toBe(false);
    expect(normalizeQortalInput('https://example.com/APP/Torq')).toBe(
      'qortal://https://example.com/APP/Torq'
    );
  });
});

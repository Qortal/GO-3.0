import { describe, expect, it } from 'vitest';

// Texts that promise something about safety, calls, notifications or the
// battery have to say what GO really does, in every language.

type Tree = { [key: string]: string | Tree };

const FILES = import.meta.glob('./locales/*/*.json', {
  eager: true,
  import: 'default',
}) as Record<string, Tree>;

/** Every text, per language, as `namespace:dotted.key`. */
const TEXTS: Record<string, Record<string, string>> = {};
const collect = (into: Record<string, string>, prefix: string, tree: Tree) => {
  for (const [key, value] of Object.entries(tree)) {
    if (typeof value === 'string') into[prefix + key] = value;
    else collect(into, `${prefix}${key}.`, value);
  }
};
for (const [path, tree] of Object.entries(FILES)) {
  const [, language, namespace] = path.match(
    /locales\/([^/]+)\/([^/]+)\.json$/
  )!;
  TEXTS[language] ??= {};
  collect(TEXTS[language], `${namespace}:`, tree);
}

const LANGUAGES = Object.keys(TEXTS);
const TRANSLATED = LANGUAGES.filter((language) => language !== 'en');

const FINGERPRINT = 'auth:mobile_login_settings.biometric_privacy';
const BATTERY = 'auth:mobile_background.battery_body';
const LOCK_TITLE = 'core:app_lock.title';
const NOTIFICATION_TEXTS = [
  'core:message.generic.disable_os_push_desc',
  'core:message.generic.notification_settings_desc',
  'core:quick_tools_pad.detail.notifications_muted',
  'core:quick_tools_pad.detail.notifications_on',
  'core:quick_tools_pad.hint_notifications_desktop_only',
];

describe('what GO says about itself', () => {
  it('is there in all 12 languages, translated', () => {
    expect(LANGUAGES).toHaveLength(12);
    for (const key of [
      FINGERPRINT,
      BATTERY,
      LOCK_TITLE,
      ...NOTIFICATION_TEXTS,
      'core:app_lock.connections_note',
      'core:background_sync.description',
      'core:background_sync.help.always',
      'core:background_sync.help.charging',
      'core:go_call.settings_private_desc',
      'core:go_call.transport_relayed_help',
      'group:admin_space.ask_description',
      'group:admin_space.gsk_description',
      'group:admin_space.gsk_description_compact',
      'group:home_composer.poll_anonymous_hint',
      'group:key_update.reason.first_key_group',
    ]) {
      expect(TEXTS.en[key], key).toBeTruthy();
      for (const language of TRANSLATED) {
        expect(TEXTS[language][key], `${language} ${key}`).toBeTruthy();
        expect(TEXTS[language][key], `${language} ${key}`).not.toBe(
          TEXTS.en[key]
        );
      }
    }
  });

  it('names GO on the lock screen, not the desktop Hub', () => {
    for (const language of LANGUAGES) {
      expect(TEXTS[language][LOCK_TITLE], language).toContain('Qortal GO');
      expect(TEXTS[language][LOCK_TITLE], language).not.toContain('Hub');
    }
  });

  it('does not oversell the fingerprint', () => {
    const text = TEXTS.en[FINGERPRINT];
    expect(text).not.toMatch(/secure hardware|only be read after/);
    // Anybody's print saved on the phone opens the account, and a payment in
    // a Q-App never asked for the password.
    expect(text).toContain('Any fingerprint');
    expect(text).toContain('not extra protection');
    expect(text).toContain('Q-Apps');
    for (const language of LANGUAGES) {
      expect(TEXTS[language][FINGERPRINT], language).toContain(
        'Android Keystore'
      );
      expect(TEXTS[language][FINGERPRINT], language).toContain('QortalLand');
    }
  });

  it('says what stops on battery, and names the setting that changes it', () => {
    expect(TEXTS.en['core:background_sync.help.charging']).toContain(
      'On battery, chat stops'
    );
    expect(TEXTS.en['core:background_sync.help.always']).toContain('late');
    for (const language of LANGUAGES) {
      const always = TEXTS[language]['core:background_sync.mode.always'];
      expect(TEXTS[language][BATTERY].toLowerCase(), language).toContain(
        always.toLowerCase()
      );
      // GO disconnects after 6 hours off screen on battery (Android 15 and
      // newer), so calls stop as well, not only messages.
      expect(TEXTS[language][BATTERY], language).toMatch(/Android 15.*6/);
    }
  });

  it("says that friends' messages stop after those 6 hours too", () => {
    const friends: Record<string, RegExp> = {
      ar: /الأصدقاء/,
      de: /Freunden/,
      en: /friends/,
      es: /amigos/,
      et: /sõprade/,
      fi: /ystävien/,
      fr: /amis/,
      it: /amici/,
      ja: /友だち/,
      pt: /amigos/,
      ru: /друзей/,
      zh: /好友/,
    };
    for (const language of LANGUAGES) {
      // From the sentence with the time limit on.
      const limit = TEXTS[language][BATTERY].split('Android 15')[1];
      expect(limit, language).toMatch(friends[language]);
    }
  });

  it('asks about a rating without a number GO does not know', () => {
    for (const language of LANGUAGES) {
      const text = TEXTS[language]['core:message.question.rate_app'];
      expect(text.match(/\{\{.*?\}\}/g), language).toEqual(['{{ rate }}']);
    }
  });

  it('says who still sees the IP address in a relayed call', () => {
    for (const key of [
      'core:go_call.settings_private_desc',
      'core:go_call.transport_relayed_help',
    ])
      expect(TEXTS.en[key], key).not.toContain('stays hidden');
    expect(TEXTS.en['core:go_call.settings_private_desc']).toContain('hubs');
    expect(TEXTS.en['core:go_call.transport_relayed_help']).toContain('Direct');
  });

  it('speaks of the phone’s notifications, not of a desktop', () => {
    for (const language of LANGUAGES)
      for (const key of NOTIFICATION_TEXTS)
        expect(TEXTS[language][key], `${language} ${key}`).not.toMatch(
          /desktop|\bHub\b|escritorio|área de trabalho|ambiente de trabalho|bureau|töölaua|työpöyt|рабоч|سطح المكتب|デスクトップ|桌面/i
        );
  });

  it('does not call an anonymous poll encrypted, or the group key the only one', () => {
    expect(TEXTS.en['group:home_composer.poll_anonymous_hint']).toContain(
      'not a secret ballot'
    );
    for (const key of [
      'group:admin_space.gsk_description',
      'group:admin_space.gsk_description_compact',
    ]) {
      expect(TEXTS.en[key], key).not.toContain('only key');
      expect(TEXTS.en[key], key).toContain('admin key');
      // Admins of a public group see this text too, and its messages are
      // never encrypted.
      expect(TEXTS.en[key], key).toContain('In a private group');
      for (const language of LANGUAGES)
        expect(TEXTS[language][key], `${language} ${key}`).toMatch(
          /private|privado|privato|privé|privaatrühm|yksityise|приватн|الخاصة|非公開|私有/i
        );
    }
  });

  it('says that photos and files are not encrypted when a group’s key arrives', () => {
    expect(TEXTS.en['group:key_update.reason.first_key_group']).toContain(
      "Photos and files aren't encrypted yet."
    );
  });
});

describe('the locale files', () => {
  const missing = (language: string, keys: string[]) =>
    keys
      .filter((key) => !TEXTS[language][key])
      .map((key) => `${language} ${key}`);

  it('have every English text in every language', () => {
    const keys = Object.keys(TEXTS.en).filter((key) => TEXTS.en[key]);
    expect(TRANSLATED.flatMap((language) => missing(language, keys))).toEqual(
      []
    );
  });

  // A missing form shows the English text in the middle of the other language,
  // e.g. "3 hours" in Russian.
  it('have every plural form their language counts with', () => {
    const counted = Object.keys(TEXTS.en)
      .filter((key) => key.endsWith('_one'))
      .map((key) => key.slice(0, -'_one'.length))
      .filter((base) => `${base}_other` in TEXTS.en);
    expect(counted.length).toBeGreaterThan(20);
    for (const language of TRANSLATED) {
      const rules = new Intl.PluralRules(language);
      const forms = new Set<string>();
      for (let count = 0; count <= 1000; count += 1)
        forms.add(rules.select(count));
      const keys = counted
        // Still in English as a whole: one more English form changes nothing.
        .filter(
          (base) =>
            TEXTS[language][`${base}_other`] !== TEXTS.en[`${base}_other`]
        )
        .flatMap((base) => [...forms].map((form) => `${base}_${form}`));
      expect(missing(language, keys)).toEqual([]);
    }
  });
});

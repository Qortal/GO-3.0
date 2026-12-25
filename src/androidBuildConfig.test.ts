import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) =>
  readFileSync(resolve(process.cwd(), path), 'utf8');

// No code in GO calls these. The Cordova file plugin even broke features: it
// replaced the page's File, so covers and GIFs made with it were not pictures.
const UNUSED_PLUGINS = [
  'cordova-plugin-file',
  'cordova-plugin-android-permissions',
  '@transistorsoft/capacitor-background-fetch',
  '@capacitor/browser',
  '@capacitor/screen-orientation',
];

/** The name Capacitor gives a plugin's Gradle project. */
const gradleName = (plugin: string) =>
  plugin.replace(/^@/, '').replace('/', '-');

describe('what goes into the Android app', () => {
  it('has no native plugin that nothing uses', () => {
    const { dependencies, devDependencies } = JSON.parse(read('package.json'));
    const installed = Object.keys({ ...dependencies, ...devDependencies });
    expect(installed.filter((name) => UNUSED_PLUGINS.includes(name))).toEqual(
      []
    );
    for (const file of [
      'android/app/capacitor.build.gradle',
      'android/capacitor.settings.gradle',
      'android/build.gradle',
    ]) {
      const text = read(file);
      expect(
        UNUSED_PLUGINS.filter((name) => text.includes(gradleName(name)))
      ).toEqual([]);
    }
  });

  it('names the libraries its own Java needs, instead of borrowing them', () => {
    const text = read('android/app/build.gradle');
    expect(text).toContain('implementation "androidx.webkit:webkit:');
    expect(text).toContain("'androidx.lifecycle:lifecycle-runtime:");
  });

  it('takes libraries only from the public repositories', () => {
    const text = read('android/build.gradle');
    expect(text).not.toContain('mavenLocal()');
    expect(text).not.toMatch(/maven\s*\{/);
  });

  it('asks for no alarm permission, because it sets no alarms', () => {
    const manifest = read('android/app/src/main/AndroidManifest.xml');
    expect(manifest).not.toContain('SCHEDULE_EXACT_ALARM');
    expect(manifest).not.toContain('USE_EXACT_ALARM');
  });

  it('packs fixed versions of the Python packages and of Gradle', () => {
    const installs = read('android/app/build.gradle').match(
      /^\s*install ".*"$/gm
    );
    expect(installs?.length).toBeGreaterThan(0);
    expect(installs?.filter((line) => !/==[\d.]+"$/.test(line))).toEqual([]);
    expect(read('android/gradle/wrapper/gradle-wrapper.properties')).toMatch(
      /^distributionSha256Sum=[0-9a-f]{64}$/m
    );
  });

  it('leaves no traces of the build computer in a release', () => {
    const gradle = read('android/app/build.gradle');
    expect(gradle).toContain('includeInApk = false');
    expect(gradle).toContain('vcsInfo.include = false');
    const cmake = read('android/app/src/main/cpp/CMakeLists.txt');
    // It only counts for what is added after it.
    expect(cmake.indexOf('-ffile-prefix-map=')).toBeGreaterThan(0);
    expect(cmake.indexOf('-ffile-prefix-map=')).toBeLessThan(
      cmake.indexOf('add_subdirectory(llama.cpp)')
    );
  });

  it('carries no font that GO may not pass on', () => {
    expect(
      existsSync(resolve(process.cwd(), 'src/styles/fonts/Cambon-Light.ttf'))
    ).toBe(false);
  });
});

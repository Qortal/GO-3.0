import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const service = (name: string) =>
  readFileSync(
    resolve(
      process.cwd(),
      `android/app/src/main/java/com/github/Qortal/qortalMobile/${name}.java`
    ),
    'utf8'
  );

// Android tells every service of GO about each card that is swiped away, an
// app's too. Closing an app must not end GO's calls, connection or player.
describe('a card swiped out of the list of open apps', () => {
  it.each(['QortalForegroundService', 'QortalMediaService'])(
    "stops nothing in %s when it is an app's",
    (name) => {
      // Before anything else but Android's own part.
      expect(service(name)).toMatch(
        /void onTaskRemoved\(Intent rootIntent\) \{\s+(super\.onTaskRemoved\(rootIntent\);\s+)?if \(RecentsCardPolicy\.isAppsCard\(rootIntent\)\) return;\n/
      );
    }
  );
});

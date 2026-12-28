/**
 * The version shown in Core & settings as "GO version".
 *
 * Keep this identical to `versionName` in `android/app/build.gradle`. When a
 * new APK is shipped, both go up together — the settings screen is how
 * someone checks which build they are running.
 */
export const GO_VERSION = '0.0.21';

/** Which test build this is ("test 5"); empty in a published one. */
const BUILD_LABEL = String(import.meta.env.VITE_GO_BUILD_LABEL ?? '').trim();

/** The version as shown and as written in Copy diagnostics. */
export const GO_VERSION_SHOWN = BUILD_LABEL
  ? `${GO_VERSION} (${BUILD_LABEL})`
  : GO_VERSION;

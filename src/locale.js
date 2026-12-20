// PT-40: the OS region-format locale tag used for date/time formatting.
//
// The backend reads the platform's region-format source (the POSIX locale env
// vars on Unix — LC_TIME first, the category the desktop region format
// controls; the user locale on Windows). The webview's own default locale is
// NOT used on Linux: WebKitGTK derives it from LANG and ignores the region
// format, which is exactly the bug this module fixes.

import { invoke } from "@tauri-apps/api/core";

/**
 * Resolves the OS region-format locale tag for date/time formatting ("de-CH",
 * "en-US"). `fetcher` is injectable for tests. Never rejects: any failure
 * degrades to `null` — callers then keep the webview default, which is
 * region-correct on macOS (WebKit formats by AppleLocale) and the previous
 * behavior everywhere else.
 */
export async function loadSystemLocale(fetcher = async () => invoke("system_locale")) {
  try {
    const tag = await fetcher();
    return tag || null;
  } catch {
    return null;
  }
}

/**
 * Non-sensitive extension preferences. Nothing secret (API keys, report contents, source code)
 * is ever stored here. chrome.storage.local is used inside the extension; localStorage is
 * the fallback when the panel is opened as a plain web page during development.
 */
export interface Preferences {
  apiBaseUrl: string;
  /** The developer's explicit consent to send findings to the configured AI provider. */
  aiConsent: boolean;
  /** The chat AI tool last used with "Ask AI" (an id from ai-tools.ts). */
  aiTool: string;
}

export const DEFAULT_PREFERENCES: Preferences = {
  apiBaseUrl: "http://localhost:8787",
  aiConsent: false,
  aiTool: "chatgpt",
};

const KEY = "afi.preferences";

const hasChromeStorage = () => typeof chrome !== "undefined" && !!chrome.storage?.local;

export async function loadPreferences(): Promise<Preferences> {
  try {
    if (hasChromeStorage()) {
      const stored = await chrome.storage.local.get(KEY);
      return { ...DEFAULT_PREFERENCES, ...(stored[KEY] as Partial<Preferences> | undefined) };
    }
    const raw = globalThis.localStorage?.getItem(KEY);
    return { ...DEFAULT_PREFERENCES, ...(raw ? (JSON.parse(raw) as Partial<Preferences>) : {}) };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export async function savePreferences(prefs: Preferences): Promise<void> {
  try {
    if (hasChromeStorage()) await chrome.storage.local.set({ [KEY]: prefs });
    else globalThis.localStorage?.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // Preferences are a convenience; failing to persist them must not break the panel.
  }
}

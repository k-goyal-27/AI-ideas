/* eslint-disable @typescript-eslint/no-explicit-any */

/** The part of the Chrome DevTools Protocol the recorder needs, so it can run on chrome.debugger or Playwright. */
export interface CdpTransport {
  send<T = any>(method: string, params?: Record<string, unknown>): Promise<T>;
  /** Returns an unsubscribe function. */
  onEvent(handler: (method: string, params: any) => void): () => void;
  /** Called when the debugger is detached by someone else (the user clicked Cancel on Chrome's bar, the tab closed). */
  onDetach(handler: (reason: string) => void): () => void;
  detach(): Promise<void>;
}

const PROTOCOL_VERSION = "1.3";

/** Attaches chrome.debugger to a tab. Requires the "debugger" permission. */
export async function attachToTab(tabId: number): Promise<CdpTransport> {
  const target: chrome.debugger.Debuggee = { tabId };
  await chrome.debugger.attach(target, PROTOCOL_VERSION);
  let attached = true;
  const detachHandlers = new Set<(reason: string) => void>();
  const onDetach = (source: chrome.debugger.Debuggee, reason: string) => {
    if (source.tabId !== tabId) return;
    attached = false;
    detachHandlers.forEach((h) => h(reason));
  };
  chrome.debugger.onDetach.addListener(onDetach);

  return {
    send: (method, params) => chrome.debugger.sendCommand(target, method, params) as Promise<any>,
    onEvent(handler) {
      // Events from out-of-process iframes carry a sessionId; only the page's own target is recorded.
      const listener = (source: chrome.debugger.DebuggerSession, method: string, params?: object) => {
        if (source.tabId === tabId && !source.sessionId) handler(method, params ?? {});
      };
      chrome.debugger.onEvent.addListener(listener);
      return () => chrome.debugger.onEvent.removeListener(listener);
    },
    onDetach(handler) {
      detachHandlers.add(handler);
      return () => detachHandlers.delete(handler);
    },
    async detach() {
      chrome.debugger.onDetach.removeListener(onDetach);
      if (attached) {
        attached = false;
        await chrome.debugger.detach(target).catch(() => undefined);
      }
    },
  };
}

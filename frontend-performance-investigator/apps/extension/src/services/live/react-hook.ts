/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Runs inside the recorded page, before any of its scripts (Page.addScriptToEvaluateOnNewDocument),
 * and records every React commit through the DevTools global hook, the same entry point React
 * DevTools uses. If React DevTools is installed and got there first, its hook is wrapped instead.
 *
 * It is serialized with Function.prototype.toString, so it must be fully self-contained: no imports,
 * no references to anything outside its own body.
 *
 * The export has the shape of a React DevTools profile (version 5) plus an `_afi` block, so the
 * existing profiler adapter reads it.
 */
export function installReactRecorder(): void {
  const w = window as any;
  if (w.top !== w || w.__AFI_REACT__) return;

  // Sized so the export stays well under the upload limit (about 40 bytes per entry after compaction).
  const MAX_COMMITS = 2000;
  const MAX_FIBER_ENTRIES = 250_000;
  // React work tags (stable since React 16).
  const FUNCTION = 0;
  const CLASS = 1;
  const FORWARD_REF = 11;
  const SIMPLE_MEMO = 15;
  const PERFORMED_WORK = 1;

  const ids = new WeakMap<object, number>();
  const names = new Map<number, string>();
  const commits: any[] = [];
  let nextId = 1;
  let fiberEntries = 0;
  let droppedCommits = 0;
  let totalCommits = 0;
  let recording = true;
  let timingsSeen = false;
  const renderers: { version?: string; bundleType?: number }[] = [];

  const idOf = (fiber: any): number => {
    let id = ids.get(fiber) ?? (fiber.alternate ? ids.get(fiber.alternate) : undefined);
    if (id === undefined) {
      id = nextId++;
      ids.set(fiber, id);
      if (fiber.alternate) ids.set(fiber.alternate, id);
    } else if (!ids.has(fiber)) ids.set(fiber, id);
    return id;
  };

  const nameOf = (fiber: any): string => {
    const t = fiber.type;
    if (!t) return "Anonymous";
    if (fiber.tag === FORWARD_REF) return t.displayName || t.render?.displayName || t.render?.name || "ForwardRef";
    return t.displayName || t.name || "Anonymous";
  };

  const isComponent = (fiber: any) =>
    fiber.tag === FUNCTION || fiber.tag === CLASS || fiber.tag === FORWARD_REF || fiber.tag === SIMPLE_MEMO;

  const changedKeys = (next: any, prev: any): string[] => {
    if (next === prev || !next || !prev || typeof next !== "object" || typeof prev !== "object") return [];
    const keys = new Set([...Object.keys(next), ...Object.keys(prev)]);
    return [...keys].filter((k) => !Object.is(next[k], prev[k])).slice(0, 10);
  };

  /** Indexes of state hooks (useState/useReducer: the ones with an update queue) whose value changed. */
  const changedHooks = (next: any, prev: any): number[] => {
    const out: number[] = [];
    let a = next?.memoizedState;
    let b = prev?.memoizedState;
    for (let i = 0; a && b && i < 200; i++, a = a.next, b = b.next) {
      if (a.queue && typeof a.queue === "object" && "pending" in a.queue && !Object.is(a.memoizedState, b.memoizedState)) out.push(i);
    }
    return out;
  };

  const contextChanged = (next: any, prev: any): boolean => {
    let a = next.dependencies?.firstContext;
    let b = prev.dependencies?.firstContext;
    for (let i = 0; a && b && i < 50; i++, a = a.next, b = b.next) {
      if (!Object.is(a.memoizedValue, b.memoizedValue)) return true;
    }
    return false;
  };

  /** Durations to 0.001 ms: raw float64 values such as 0.10000000149011612 would triple the file size. */
  const ms = (n: unknown): number => (typeof n === "number" && n > 0 ? Math.round(n * 1000) / 1000 : 0);

  let current: { actual: [number, number][]; self: [number, number][]; changes: [number, any][] } | null = null;

  const visit = (fiber: any, prev: any | null) => {
    if (!isComponent(fiber)) return;
    if (prev && ((fiber.flags ?? fiber.effectTag ?? 0) & PERFORMED_WORK) !== PERFORMED_WORK) return;
    const id = idOf(fiber);
    if (!names.has(id)) names.set(id, nameOf(fiber));
    const actual = ms(fiber.actualDuration);
    const self = ms(fiber.selfBaseDuration);
    if (actual > 0 || self > 0) timingsSeen = true;
    current!.actual.push([id, actual]);
    // A missing self duration reads as 0, so zeros are not written.
    if (self > 0) current!.self.push([id, self]);
    if (!prev) {
      current!.changes.push([id, { isFirstMount: true }]);
      return;
    }
    const props = fiber.memoizedProps !== prev.memoizedProps ? changedKeys(fiber.memoizedProps, prev.memoizedProps) : [];
    const isClass = fiber.tag === CLASS;
    const hooks = isClass ? [] : changedHooks(fiber, prev);
    const state = isClass ? fiber.memoizedState !== prev.memoizedState : false;
    // Only the fields that are set: an empty object reads as "parent rendered".
    const change: any = {};
    if (props.length) change.props = props;
    if (state) change.state = true;
    if (hooks.length) change.hooks = hooks;
    if (contextChanged(fiber, prev)) change.context = true;
    current!.changes.push([id, change]);
  };

  const mount = (fiber: any) => {
    for (let f = fiber; f; f = f.sibling) {
      visit(f, null);
      if (f.child) mount(f.child);
    }
  };

  const update = (next: any, prev: any) => {
    visit(next, prev);
    // Same child pointer: React bailed out of the whole subtree, nothing below rendered.
    if (next.child === prev.child) return;
    for (let c = next.child; c; c = c.sibling) {
      if (c.alternate) update(c, c.alternate);
      else {
        visit(c, null);
        if (c.child) mount(c.child);
      }
    }
  };

  const hasElement = (rootFiber: any) => rootFiber?.memoizedState != null && rootFiber.memoizedState.element != null;

  const record = (root: any) => {
    if (!recording) return;
    totalCommits++;
    if (commits.length >= MAX_COMMITS || fiberEntries >= MAX_FIBER_ENTRIES) {
      droppedCommits++;
      return;
    }
    const next = root.current;
    const prev = next.alternate;
    if (!hasElement(next)) return; // unmount
    current = { actual: [], self: [], changes: [] };
    const wasMounted = prev && hasElement(prev) && prev.memoizedState.isDehydrated !== true;
    if (wasMounted) update(next, prev);
    else if (next.child) mount(next.child);
    const duration = ms(next.actualDuration);
    if (current.actual.length || duration > 0) {
      fiberEntries += current.actual.length;
      commits.push({
        duration,
        timestamp: Math.round(performance.now()),
        effectDuration: null,
        passiveEffectDuration: null,
        priorityLevel: null,
        updaters: [],
        fiberActualDurations: current.actual,
        fiberSelfDurations: current.self,
        changeDescriptions: current.changes,
      });
    }
    current = null;
  };

  const onCommit = (root: any) => {
    try {
      record(root);
    } catch {
      // Never break the page: an unexpected fiber shape only costs this commit.
      current = null;
    }
  };

  const existing = w.__REACT_DEVTOOLS_GLOBAL_HOOK__;
  if (existing && typeof existing === "object") {
    const original = existing.onCommitFiberRoot;
    existing.onCommitFiberRoot = function (this: unknown, ...args: any[]) {
      onCommit(args[1]);
      return typeof original === "function" ? original.apply(this, args) : undefined;
    };
    const originalInject = existing.inject;
    existing.inject = function (this: unknown, internals: any) {
      renderers.push({ version: internals?.version, bundleType: internals?.bundleType });
      return typeof originalInject === "function" ? originalInject.call(this, internals) : renderers.length;
    };
    // Renderers that registered before this script ran.
    existing.renderers?.forEach?.((r: any) => renderers.push({ version: r?.version, bundleType: r?.bundleType }));
  } else {
    let rendererId = 0;
    w.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      renderers: new Map(),
      supportsFiber: true,
      isDisabled: false,
      inject(internals: any) {
        rendererId += 1;
        this.renderers.set(rendererId, internals);
        renderers.push({ version: internals?.version, bundleType: internals?.bundleType });
        return rendererId;
      },
      onCommitFiberRoot(_id: number, root: any) {
        onCommit(root);
      },
      onCommitFiberUnmount() {},
      onPostCommitFiberRoot() {},
      onScheduleFiberRoot() {},
      checkDCE() {},
    };
  }

  w.__AFI_REACT__ = {
    stats: () => ({ reactDetected: renderers.length > 0, commits: totalCommits }),
    stop: () => {
      recording = false;
    },
    export: () => {
      const renderer = renderers.find((r) => r.version) ?? renderers[0];
      return {
        version: 5,
        _afi: {
          source: "live-page",
          pageUrl: location.href,
          reactVersion: renderer?.version,
          devBuild: renderer?.bundleType === undefined ? undefined : renderer.bundleType === 1,
          timingsAvailable: timingsSeen,
          droppedCommits,
        },
        dataForRoots: [
          {
            rootID: 0,
            displayName: document.title ? `Page: ${document.title}`.slice(0, 80) : "Page",
            commitData: commits,
            initialTreeBaseDurations: [],
            operations: [],
            snapshots: [...names].map(([id, displayName]) => [id, { id, children: [], displayName, hocDisplayNames: null, key: null, type: 5 }]),
          },
        ],
        timelineData: [],
      };
    },
  };
}

/**
 * Source for Page.addScriptToEvaluateOnNewDocument. Build tools may wrap functions in helpers such as
 * esbuild's `__name` (keepNames); the shim keeps the serialized copy working without them.
 */
export const REACT_RECORDER_SOURCE = `(function () { var __name = function (target) { return target; }; (${installReactRecorder.toString()})(); })();`;

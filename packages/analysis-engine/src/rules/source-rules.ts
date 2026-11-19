import type { FindingCategory, Severity } from "@afi/shared-types";

/**
 * Static-analysis rules. Source code alone can only show *potential* problems, so these
 * severities are capped at medium; a finding becomes "confirmed" (and can be rated higher)
 * only when runtime evidence such as a Lighthouse report backs it up.
 */
export interface SourceRule {
  ruleId: string;
  title: string;
  category: FindingCategory;
  severity: Severity;
  confidence: number;
  impact: string;
  recommendation: string;
  fix?: (framework: string) => string | undefined;
  /** Only report for these frameworks (undefined = all). */
  frameworks?: string[];
}

export const SOURCE_RULES: Record<string, SourceRule> = {
  "effect-no-deps-sets-state": {
    ruleId: "effect-no-deps-sets-state",
    title: "useEffect updates state on every render",
    category: "rendering",
    severity: "medium",
    confidence: 0.75,
    impact: "Each render runs the effect, the state update schedules another render, and the component renders at least twice as often as needed. If the update is unconditional, this becomes a render loop that freezes the page.",
    recommendation: "Add a dependency array listing what the effect reads. If the value can be computed from props or state, compute it during render (with useMemo if expensive) instead of storing it in state.",
    fix: () => `// Before: runs after every render\nuseEffect(() => { setSorted(sortBy(products, "price")); });\n\n// After: derive it; recompute only when products change\nconst sorted = useMemo(() => sortBy(products, "price"), [products]);`,
  },
  "context-value-inline": {
    ruleId: "context-value-inline",
    title: "Context provider value is recreated on every render",
    category: "rendering",
    severity: "low",
    confidence: 0.6,
    impact: "Every component that reads this context re-renders whenever the provider's parent renders, even if the data did not change. In large trees this multiplies render work.",
    recommendation: "Memoize the value with useMemo (and callbacks with useCallback) so consumers re-render only when the data actually changes.",
    fix: () => `const add = useCallback((id) => setItems((prev) => [...prev, id]), []);\nconst value = useMemo(() => ({ items, add }), [items, add]);\n<CartContext.Provider value={value}>{children}</CartContext.Provider>`,
  },
  "index-as-key": {
    ruleId: "index-as-key",
    title: "List items use the array index as key",
    category: "rendering",
    severity: "low",
    confidence: 0.5,
    impact: "When the list is filtered, sorted or items are inserted, React matches items by position: it re-renders more than necessary and can attach state (inputs, focus) to the wrong row. Harmless for static lists.",
    recommendation: "Use a stable unique id from the data as the key (e.g. item.id).",
    fix: () => `{items.map((item) => <Row key={item.id} item={item} />)}`,
  },
  "use-client-route": {
    ruleId: "use-client-route",
    title: "Whole route is a Client Component",
    category: "javascript",
    severity: "low",
    confidence: 0.6,
    frameworks: ["nextjs"],
    impact: "With \"use client\" on a page or layout, the entire route tree and its imports are sent to the browser as JavaScript and hydrated, increasing download, parse and hydration time.",
    recommendation: "Keep pages and layouts as Server Components and move \"use client\" down to the small interactive parts (buttons, forms, carousels). Fetch data on the server.",
    fix: () => `// app/page.tsx (Server Component: no "use client")\nexport default async function Page() {\n  const products = await getProducts();\n  return <ProductList products={products} />; // only the interactive parts are client components\n}`,
  },
  "client-fetch-in-effect": {
    ruleId: "client-fetch-in-effect",
    title: "Data is fetched on the client inside useEffect",
    category: "network",
    severity: "low",
    confidence: 0.5,
    frameworks: ["nextjs"],
    impact: "The request starts only after the page's JavaScript has downloaded, executed and rendered, so content appears later and loading spinners/layout shifts are likely. Nested components fetching this way create request waterfalls.",
    recommendation: "In the App Router, fetch in a Server Component; in the Pages Router, use getServerSideProps/getStaticProps. For client-side data, use a caching library (SWR, TanStack Query) and start requests as early as possible.",
    fix: () => `// App Router: fetch on the server\nexport default async function Page() {\n  const res = await fetch("https://api.example.com/products", { next: { revalidate: 60 } });\n  const products = await res.json();\n  return <ProductGrid products={products} />;\n}`,
  },
};

/** How many example locations are listed in a finding's evidence. */
export const MAX_LOCATIONS = 8;

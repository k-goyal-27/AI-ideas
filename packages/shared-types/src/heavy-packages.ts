/**
 * Curated list of packages that are large enough to matter for page-load performance.
 * Sizes are deliberately not stated here: they vary by version, and this tool only reports
 * measured numbers. The advice is the established community guidance for each package.
 */
export type HeavyStrategy =
  /** Prefer a lighter alternative or narrower imports. */
  | "replace"
  /** Fine to use, but load on demand (next/dynamic, React.lazy) instead of in the initial bundle. */
  | "split"
  /** Only a problem when the whole package is imported (namespace / root barrel). */
  | "namespace-only";

export interface HeavyPackage {
  name: string;
  category: string;
  strategy: HeavyStrategy;
  advice: string;
  /** Subpath imports (e.g. `lodash/debounce`) that are already the recommended narrow form. */
  subpathIsFine?: boolean;
}

const list: HeavyPackage[] = [
  { name: "moment", category: "dates", strategy: "replace", advice: "moment is not tree-shakeable and ships every locale by default. Prefer dayjs or date-fns, or at least strip unused locales." },
  { name: "moment-timezone", category: "dates", strategy: "replace", advice: "moment-timezone bundles timezone data. Prefer the native Intl API, date-fns-tz, or dayjs with its timezone plugin." },
  { name: "lodash", category: "utilities", strategy: "replace", subpathIsFine: true, advice: "The CommonJS lodash build is not tree-shakeable: importing from 'lodash' pulls in the whole library. Import per method ('lodash/debounce'), use lodash-es, or use native equivalents." },
  { name: "jquery", category: "dom", strategy: "replace", advice: "jQuery duplicates what React and the DOM already provide. Remove it, or load it only where a legacy plugin needs it." },
  { name: "aws-sdk", category: "cloud", strategy: "replace", advice: "aws-sdk v2 is a monolith. Migrate to the modular v3 clients (@aws-sdk/client-*), and keep AWS calls on the server where possible." },
  { name: "core-js", category: "polyfills", strategy: "namespace-only", advice: "Importing all of core-js ships polyfills that modern browsers do not need. Let the framework/browserslist inject only required polyfills." },
  { name: "chart.js", category: "charts", strategy: "split", advice: "Charting libraries are large. Load chart components on demand so they are not part of the initial page JavaScript." },
  { name: "react-chartjs-2", category: "charts", strategy: "split", advice: "Load chart components on demand so chart.js is not part of the initial page JavaScript." },
  { name: "recharts", category: "charts", strategy: "split", advice: "recharts (and its d3 dependencies) is large. Load chart components on demand, especially below the fold or behind tabs." },
  { name: "highcharts", category: "charts", strategy: "split", advice: "Highcharts is large. Load it on demand with next/dynamic or React.lazy." },
  { name: "highcharts-react-official", category: "charts", strategy: "split", advice: "Load Highcharts components on demand with next/dynamic or React.lazy." },
  { name: "apexcharts", category: "charts", strategy: "split", advice: "ApexCharts is large and browser-only. Load it on demand (next/dynamic with ssr: false)." },
  { name: "react-apexcharts", category: "charts", strategy: "split", advice: "ApexCharts is large and browser-only. Load it on demand (next/dynamic with ssr: false)." },
  { name: "echarts", category: "charts", strategy: "split", advice: "ECharts is large. Import only the needed modules (echarts/core) and load charts on demand." },
  { name: "echarts-for-react", category: "charts", strategy: "split", advice: "Load ECharts components on demand and import only the chart types you use." },
  { name: "plotly.js", category: "charts", strategy: "split", advice: "Plotly is very large. Use a partial bundle (plotly.js-basic-dist) and load it on demand." },
  { name: "react-plotly.js", category: "charts", strategy: "split", advice: "Plotly is very large. Use a partial bundle and load it on demand." },
  { name: "d3", category: "charts", strategy: "namespace-only", advice: "Importing the whole d3 bundle pulls in every module. Import the specific d3-* packages you use." },
  { name: "@monaco-editor/react", category: "editor", strategy: "split", advice: "Code editors are large. Load the editor on demand when it is shown." },
  { name: "monaco-editor", category: "editor", strategy: "split", advice: "Monaco is very large. Load it on demand when the editor is shown." },
  { name: "react-quill", category: "editor", strategy: "split", advice: "Rich-text editors are large and browser-only. Load them on demand (next/dynamic with ssr: false)." },
  { name: "quill", category: "editor", strategy: "split", advice: "Rich-text editors are large and browser-only. Load them on demand." },
  { name: "draft-js", category: "editor", strategy: "split", advice: "Draft.js is large. Load the editor on demand." },
  { name: "react-draft-wysiwyg", category: "editor", strategy: "split", advice: "Load the editor on demand (next/dynamic with ssr: false)." },
  { name: "@uiw/react-codemirror", category: "editor", strategy: "split", advice: "Load the code editor on demand when it is shown." },
  { name: "mapbox-gl", category: "maps", strategy: "split", advice: "Map libraries are large and browser-only. Load the map on demand, ideally when it scrolls into view." },
  { name: "react-map-gl", category: "maps", strategy: "split", advice: "Load the map on demand (next/dynamic with ssr: false)." },
  { name: "leaflet", category: "maps", strategy: "split", advice: "Load Leaflet maps on demand (next/dynamic with ssr: false)." },
  { name: "react-leaflet", category: "maps", strategy: "split", advice: "Load Leaflet maps on demand (next/dynamic with ssr: false)." },
  { name: "@react-google-maps/api", category: "maps", strategy: "split", advice: "Load Google Maps components on demand." },
  { name: "three", category: "3d", strategy: "split", advice: "three.js is large. Load 3D scenes on demand." },
  { name: "@react-three/fiber", category: "3d", strategy: "split", advice: "Load 3D scenes on demand with next/dynamic or React.lazy." },
  { name: "@react-three/drei", category: "3d", strategy: "split", advice: "Load 3D scenes on demand with next/dynamic or React.lazy." },
  { name: "pdfjs-dist", category: "documents", strategy: "split", advice: "PDF rendering is large. Load the viewer on demand." },
  { name: "react-pdf", category: "documents", strategy: "split", advice: "Load the PDF viewer on demand (next/dynamic with ssr: false)." },
  { name: "@react-pdf/renderer", category: "documents", strategy: "split", advice: "PDF generation is large. Load it on demand when the user exports a PDF." },
  { name: "jspdf", category: "documents", strategy: "split", advice: "Load jsPDF on demand, e.g. inside the export click handler with await import('jspdf')." },
  { name: "xlsx", category: "documents", strategy: "split", advice: "SheetJS is large. Load it on demand inside the import/export handler." },
  { name: "exceljs", category: "documents", strategy: "split", advice: "ExcelJS is large. Load it on demand inside the import/export handler, or generate files on the server." },
  { name: "html2canvas", category: "documents", strategy: "split", advice: "Load html2canvas on demand inside the handler that needs it." },
  { name: "lottie-web", category: "animation", strategy: "split", advice: "Lottie is large. Load animations on demand, or use the lighter lottie_light build." },
  { name: "lottie-react", category: "animation", strategy: "split", advice: "Lottie is large. Load animations on demand." },
  { name: "react-lottie", category: "animation", strategy: "split", advice: "Lottie is large. Load animations on demand." },
  { name: "@mui/icons-material", category: "icons", strategy: "namespace-only", advice: "Namespace imports of the whole icon set defeat tree-shaking. Import icons individually." },
  { name: "react-icons", category: "icons", strategy: "namespace-only", advice: "Namespace imports of an icon pack defeat tree-shaking. Import icons by name." },
  { name: "lucide-react", category: "icons", strategy: "namespace-only", advice: "Namespace imports of lucide-react pull in every icon. Import icons by name." },
];

export const HEAVY_PACKAGES = new Map(list.map((p) => [p.name, p]));

/** `@scope/pkg/sub` → `@scope/pkg`; `pkg/sub` → `pkg`. Returns undefined for relative/absolute/alias paths. */
export function packageNameOf(specifier: string): string | undefined {
  if (!specifier || specifier.startsWith(".") || specifier.startsWith("/") || specifier.startsWith("~") || specifier.startsWith("#")) return undefined;
  if (specifier.startsWith("@/")) return undefined; // common path alias
  const parts = specifier.split("/");
  if (specifier.startsWith("@")) return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : undefined;
  return parts[0];
}

/** Packages like react-icons are only ever imported through subpaths (react-icons/fa). */
export function lookupHeavy(specifier: string): HeavyPackage | undefined {
  const pkg = packageNameOf(specifier);
  return pkg ? HEAVY_PACKAGES.get(pkg) : undefined;
}

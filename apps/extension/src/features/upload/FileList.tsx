import { formatBytes } from "@afi/analysis-engine";
import type { SelectedFile } from "../../hooks/useInvestigation";
import { SOURCE_LABELS } from "../../services/file-detection";
import { Chip, Spinner } from "../../components/ui";
import { SourceSummaryLine } from "./SourceFolderPicker";

export function FileList({ files, onRemove, disabled }: { files: SelectedFile[]; onRemove: (key: string) => void; disabled?: boolean }) {
  if (files.length === 0) return null;
  return (
    <ul className="divide-y divide-line rounded-lg border border-line bg-panel" aria-label="Selected files">
      {files.map(({ key, file, detection, sourceSummary }) => (
        <li key={key} className="flex items-start gap-2 px-3 py-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="truncate font-mono text-[12px]" title={file.name}>{sourceSummary ? `${sourceSummary.rootName}/` : file.name}</span>
              {!sourceSummary && <span className="shrink-0 text-[11px] text-muted">{formatBytes(file.size)}</span>}
            </div>
            <div className="mt-1 flex flex-wrap gap-1">
              {!detection && <Chip><Spinner className="h-3 w-3" /> Detecting</Chip>}
              {detection?.error && <Chip tone="bad">Rejected</Chip>}
              {detection?.source && <Chip tone={detection.supported ? "accent" : "warn"}>{SOURCE_LABELS[detection.source]}</Chip>}
              {detection?.source && !detection.supported && <Chip tone="warn" title="Format recognised; analysis arrives in a later phase">Not analyzed yet</Chip>}
            </div>
            {sourceSummary && <SourceSummaryLine {...sourceSummary} />}
            {detection?.error && <p className="mt-1 text-[11.5px] text-sev-critical">{detection.error}</p>}
          </div>
          <button
            type="button"
            disabled={disabled}
            onClick={() => onRemove(key)}
            aria-label={`Remove ${file.name}`}
            className="rounded px-1.5 text-muted hover:bg-panel-2 hover:text-text disabled:opacity-40"
          >
            ✕
          </button>
        </li>
      ))}
    </ul>
  );
}

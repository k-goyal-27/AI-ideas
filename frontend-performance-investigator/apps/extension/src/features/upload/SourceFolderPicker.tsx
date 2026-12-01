import { formatBytes } from "@afi/analysis-engine";
import { useRef } from "react";
import { Button, Spinner } from "../../components/ui";

export function SourceFolderPicker({
  onPick,
  onFileList,
  reading,
  disabled,
}: {
  onPick: () => Promise<boolean>;
  onFileList: (files: File[]) => void;
  reading: boolean;
  disabled?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);

  const choose = async () => {
    const handled = await onPick();
    if (!handled) input.current?.click();
  };

  return (
    <div className="rounded-lg border border-line bg-panel p-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-medium">Project source code</p>
          <p className="mt-0.5 text-[11.5px] text-muted">Find the exact files and lines behind each problem.</p>
        </div>
        <Button variant="ghost" onClick={() => void choose()} disabled={disabled || reading} data-testid="pick-folder">
          {reading ? <><Spinner className="h-3 w-3" /> Reading…</> : "Select project folder"}
        </Button>
      </div>
      <p className="mt-2 text-[11px] leading-relaxed text-muted">
        Only <code>.js/.jsx/.ts/.tsx</code>, <code>package.json</code> and <code>next.config</code> are read. <code>node_modules</code>, build output,
        <code> .git</code>, <code>.env</code> files, keys and tests are skipped. Code is parsed on your API server and never executed or stored.
      </p>
      <input
        ref={input}
        type="file"
        className="hidden"
        data-testid="folder-input"
        {...{ webkitdirectory: "", directory: "" }}
        onChange={(e) => {
          onFileList([...(e.target.files ?? [])]);
          e.target.value = "";
        }}
      />
    </div>
  );
}

export function SourceSummaryLine({ fileCount, totalBytes, skipped }: { fileCount: number; totalBytes: number; skipped: { ignoredDirectories: number; ignoredFiles: number; tooLarge: number } }) {
  return (
    <p className="mt-1 text-[11px] text-muted">
      {fileCount} source files ({formatBytes(totalBytes)}) · skipped {skipped.ignoredDirectories} folders, {skipped.ignoredFiles} other files
      {skipped.tooLarge ? `, ${skipped.tooLarge} too large` : ""}
    </p>
  );
}

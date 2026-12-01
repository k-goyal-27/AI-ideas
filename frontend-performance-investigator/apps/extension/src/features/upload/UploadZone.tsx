import { useRef, useState } from "react";

export function UploadZone({ onFiles, disabled }: { onFiles: (files: File[]) => void; disabled?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  return (
    <div
      role="button"
      tabIndex={0}
      aria-disabled={disabled}
      onClick={() => !disabled && input.current?.click()}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && !disabled && input.current?.click()}
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        if (!disabled) onFiles([...e.dataTransfer.files]);
      }}
      className={`cursor-pointer rounded-lg border-2 border-dashed px-4 py-6 text-center transition ${
        over ? "border-accent bg-accent/5" : "border-line hover:border-muted"
      } ${disabled ? "cursor-not-allowed opacity-50" : ""}`}
    >
      <p className="font-medium">Drop a Lighthouse report or HAR file here</p>
      <p className="mt-1 text-muted">or click to choose files (you can add both)</p>
      <p className="mt-2 text-[11px] text-muted">Lighthouse JSON links measured problems to your code · HAR (DevTools → Network → Export HAR) finds slow and duplicate requests</p>
      <input
        ref={input}
        type="file"
        multiple
        accept=".json,.har,.zip,application/json"
        className="hidden"
        data-testid="file-input"
        onChange={(e) => {
          onFiles([...(e.target.files ?? [])]);
          e.target.value = "";
        }}
      />
    </div>
  );
}

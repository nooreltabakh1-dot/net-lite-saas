import { Loader2, UploadCloud } from "lucide-react";

type UploadFieldProps = {
  id: string;
  /** Arabic text shown on the tile. */
  label: string;
  /** Small line under the tile, for formats and limits. */
  hint?: string;
  /** Defaults to images only. Pass a list for other formats. */
  accept?: string;
  disabled?: boolean;
  busy?: boolean;
  busyLabel?: string;
  multiple?: boolean;
  onFile: (file: File) => void;
};

// One upload control for the whole app: an Arabic tile with the real file input
// on top of it at full size. The tap lands on the input itself, so a phone opens
// the photo picker (gallery and camera) rather than a file browser, and the
// browser's own English "Choose File" text is never shown. Do not wrap this in a
// <label> and do not trigger a hidden input from a button: a synthesized click
// loses the image-only picker on Android.
export function UploadField({
  id,
  label,
  hint,
  accept = "image/*",
  disabled = false,
  busy = false,
  busyLabel,
  multiple = false,
  onFile,
}: UploadFieldProps) {
  const blocked = disabled || busy;
  return (
    <div className="space-y-2">
      <div className="relative">
        <div className={`flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-input bg-card px-3 text-sm font-semibold shadow-sm ${blocked ? "opacity-60" : ""}`}>
          {busy ? <Loader2 className="size-4 animate-spin text-primary" /> : <UploadCloud className="size-4 text-primary" />}
          <span>{busy ? (busyLabel ?? label) : label}</span>
        </div>
        <input
          id={id}
          type="file"
          accept={accept}
          multiple={multiple}
          disabled={blocked}
          aria-label={label}
          onChange={(event) => {
            const input = event.currentTarget;
            const file = input.files?.[0] ?? null;
            input.value = "";
            if (file) onFile(file);
          }}
          className="absolute inset-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
        />
      </div>
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

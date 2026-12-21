import { useEffect, useState } from "react";
import { CalendarDays } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { formatDate } from "@/lib/rules";
import { supportsWheelPicker } from "@/lib/wheel-date";
import { WheelDatePicker } from "@/components/app/wheel-date-picker";

export type DateInputProps = {
  value: string;
  onValueChange: (iso: string) => void;
  min?: string;
  max?: string;
  required?: boolean;
  disabled?: boolean;
  readOnly?: boolean;
  id?: string;
  name?: string;
  className?: string;
  placeholder?: string;
  title?: string;
  "aria-label"?: string;
};

/**
 * A date field whose picker is the three-column wheel instead of the browser calendar.
 *
 * The value, the field label, the min/max limits and the required check stay exactly what the
 * native date input had: this is still a form input that stores the same ISO string, so a form
 * that refuses to submit without a date still refuses with the same message. Only the picking
 * interaction changes. Until the page has hydrated, or in a browser without scroll snapping,
 * it renders the plain native date input instead.
 */
export function DateInput({
  value,
  onValueChange,
  min,
  max,
  required,
  disabled,
  readOnly,
  id,
  name,
  className,
  placeholder = "اختيار التاريخ",
  title,
  "aria-label": ariaLabel,
}: DateInputProps) {
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => setMounted(true), []);

  if (!mounted || !supportsWheelPicker()) {
    return (
      <Input
        id={id}
        name={name}
        type="date"
        value={value}
        min={min}
        max={max}
        required={required}
        disabled={disabled}
        readOnly={readOnly}
        className={className}
        onChange={(event) => onValueChange(event.target.value)}
      />
    );
  }

  const interactive = !disabled && !readOnly;

  return (
    <>
      <div className="relative">
        <input
          id={id}
          name={name}
          type="text"
          inputMode="none"
          autoComplete="off"
          value={value ? formatDate(value) : ""}
          placeholder={placeholder}
          title={title}
          aria-label={ariaLabel}
          aria-haspopup="dialog"
          aria-expanded={open}
          required={required}
          disabled={disabled}
          readOnly={readOnly}
          onChange={() => undefined}
          onClick={() => interactive && setOpen(true)}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " " || event.key === "ArrowDown") {
              event.preventDefault();
              if (interactive) setOpen(true);
            }
          }}
          className={cn(
            "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 pe-9 text-base shadow-sm transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
            interactive && "cursor-pointer",
            className,
          )}
        />
        <CalendarDays className="pointer-events-none absolute end-3 top-1/2 size-4 -translate-y-1/2 opacity-60" aria-hidden="true" />
      </div>
      <WheelDatePicker
        open={open}
        onOpenChange={setOpen}
        value={value}
        min={min}
        max={max}
        title={title ?? placeholder}
        onCommit={onValueChange}
      />
    </>
  );
}

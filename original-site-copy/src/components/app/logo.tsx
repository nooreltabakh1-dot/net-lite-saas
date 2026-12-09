import { cn } from "@/lib/utils";

export function Logo({ size = "md", className }: { size?: "md" | "lg"; className?: string }) {
  return (
    <div className={cn("flex items-baseline gap-2", className)} dir="ltr">
      <span className={cn("font-bold tracking-tight", size === "lg" ? "text-4xl" : "text-xl")}>Net Lite</span>
      <span className={cn("text-muted-foreground", size === "lg" ? "text-lg" : "text-xs")} dir="rtl">
        نت لايت
      </span>
    </div>
  );
}

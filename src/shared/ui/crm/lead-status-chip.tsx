import { useTranslations } from "next-intl";
import { cn } from "@/shared/ui/cn";

type LeadStatus = "NEW" | "QUALIFIED" | "CONVERTED" | "LOST";

const TONE: Record<LeadStatus, string> = {
  NEW: "bg-black/5 text-ink-2",
  QUALIFIED: "bg-accent text-primary",
  CONVERTED: "bg-success-soft text-success",
  LOST: "bg-lost-soft text-lost",
};

/** Small pill with the lead status (text + color, never color alone). */
export function LeadStatusChip({ status, className }: { status: LeadStatus; className?: string }) {
  const t = useTranslations("leadStatus");
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold whitespace-nowrap",
        TONE[status],
        className,
      )}
    >
      <span className="size-1.5 rounded-full bg-current" aria-hidden />
      {t(status)}
    </span>
  );
}

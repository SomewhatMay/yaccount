"use client";

import { formatCents, type Cents } from "@/core/money";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

export interface FillContainerTarget {
  containerName: string;
  needed: Cents;
}

/**
 * Animated "+$X.XX (Fill Remaining)" action rendered directly underneath a
 * transfer's `To` selector when the destination container has an active
 * non-archived goal with remaining target needed. Never auto-submits or steals
 * focus to the amount input.
 */
export function FillContainerRow({
  target,
  onFill,
  className,
}: {
  target: FillContainerTarget | null;
  onFill: (amountStr: string) => void;
  className?: string;
}) {
  const visible = target !== null;

  return (
    <div
      className={cn(
        "grid transition-[grid-template-rows,opacity] duration-[var(--dur-2)] ease-[var(--ease-register)] motion-reduce:transition-none",
        visible
          ? "grid-rows-[1fr] opacity-100"
          : "pointer-events-none grid-rows-[0fr] opacity-0",
        className,
      )}
      aria-hidden={!visible}
    >
      <div className="overflow-hidden">
        {target && (
          <div className="pt-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label={`+${formatCents(target.needed)} (Fill Remaining) for ${target.containerName}`}
              onClick={() => onFill((target.needed / 100).toFixed(2))}
              className="h-8 rounded-lg px-2.5 text-xs font-medium"
            >
              <span className="tnum font-mono">+{formatCents(target.needed)}</span> (Fill
              Remaining)
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

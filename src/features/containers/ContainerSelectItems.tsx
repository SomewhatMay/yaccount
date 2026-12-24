"use client";

import { useAtomValue } from "jotai";
import { partitionArchivedGoalContainers } from "@/core/engine/archived-goal-containers";
import type { Container, Goal } from "@/core/model";
import { goalsAtom } from "@/features/store";
import {
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
} from "@/components/ui/select";

/**
 * Shared container options for Radix `<SelectContent>`. Preserves the caller's
 * ordering within each group while sinking archived-goal containers to the
 * bottom under a subtle `"Archived goals"` group label.
 */
export function ContainerSelectItems({
  containers,
  goals: goalsProp,
}: {
  containers: readonly Container[];
  goals?: readonly Goal[];
}) {
  const storeGoals = useAtomValue(goalsAtom);
  const goals = goalsProp ?? storeGoals;
  const { primary, archivedGoal } = partitionArchivedGoalContainers(containers, goals);

  if (archivedGoal.length === 0) {
    return (
      <>
        {primary.map((c) => (
          <SelectItem key={c.id} value={c.id}>
            {c.name}
          </SelectItem>
        ))}
      </>
    );
  }

  return (
    <>
      {primary.length > 0 && (
        <SelectGroup>
          {primary.map((c) => (
            <SelectItem key={c.id} value={c.id}>
              {c.name}
            </SelectItem>
          ))}
        </SelectGroup>
      )}
      {primary.length > 0 && <SelectSeparator />}
      <SelectGroup>
        <SelectLabel>Archived goals</SelectLabel>
        {archivedGoal.map((c) => (
          <SelectItem key={c.id} value={c.id}>
            {c.name}
          </SelectItem>
        ))}
      </SelectGroup>
    </>
  );
}

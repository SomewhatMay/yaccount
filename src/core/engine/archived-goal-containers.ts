import type { Goal } from "../model";

/**
 * A container is an "archived-goal container" iff it has at least one archived
 * goal and zero unarchived goals. Reused containers with any active, completed,
 * or cancelled unarchived goal remain normal.
 */
export function isArchivedGoalContainer(
  containerId: string,
  goals: readonly Goal[],
): boolean {
  let hasArchived = false;
  for (const goal of goals) {
    if (goal.container_id !== containerId) continue;
    if (!goal.is_archived) return false;
    hasArchived = true;
  }
  return hasArchived;
}

/**
 * Partition containers into primary vs. archived-goal groups while preserving
 * the caller's ordering within each group.
 */
export function partitionArchivedGoalContainers<T extends { id: string }>(
  containers: readonly T[],
  goals: readonly Goal[],
): { primary: T[]; archivedGoal: T[] } {
  const hasArchived = new Set<string>();
  const hasUnarchived = new Set<string>();
  for (const goal of goals) {
    if (goal.is_archived) hasArchived.add(goal.container_id);
    else hasUnarchived.add(goal.container_id);
  }

  const primary: T[] = [];
  const archivedGoal: T[] = [];
  for (const container of containers) {
    if (hasArchived.has(container.id) && !hasUnarchived.has(container.id)) {
      archivedGoal.push(container);
    } else {
      primary.push(container);
    }
  }
  return { primary, archivedGoal };
}

import { describe, expect, it } from "vitest";
import { GENERAL_CONTAINER_ID, makeContainer, makeGoal } from "@/core/model";
import {
  isArchivedGoalContainer,
  partitionArchivedGoalContainers,
} from "./archived-goal-containers";

const goalFor = (
  id: string,
  container_id: string,
  status: "active" | "completed" | "cancelled",
  is_archived: boolean,
) => ({
  ...makeGoal({
    id,
    container_id,
    kind: "spend_down",
    mode: "passive",
    status,
    created_date: "2026-01-01",
  }),
  is_archived,
});

describe("isArchivedGoalContainer", () => {
  it("is false when a container has no goals", () => {
    expect(isArchivedGoalContainer("wallet", [])).toBe(false);
  });

  it("is true when a container has at least one archived goal and zero unarchived goals", () => {
    const archived = goalFor("g1", "trip", "completed", true);
    expect(isArchivedGoalContainer("trip", [archived])).toBe(true);
  });

  it("is true when a container has multiple archived goals and no unarchived goals", () => {
    const g1 = goalFor("g1", "trip", "completed", true);
    const g2 = goalFor("g2", "trip", "cancelled", true);
    expect(isArchivedGoalContainer("trip", [g1, g2])).toBe(true);
  });

  it("is false when a container has any unarchived goal (active, completed, or cancelled)", () => {
    const archived = goalFor("g1", "trip", "completed", true);
    for (const status of ["active", "completed", "cancelled"] as const) {
      const unarchived = goalFor(`g-${status}`, "trip", status, false);
      expect(isArchivedGoalContainer("trip", [archived, unarchived])).toBe(false);
    }
  });

  it("ignores goals belonging to other containers", () => {
    const otherArchived = goalFor("g1", "other", "completed", true);
    expect(isArchivedGoalContainer("trip", [otherArchived])).toBe(false);
  });
});

describe("partitionArchivedGoalContainers", () => {
  it("splits primary and archived-goal containers while preserving relative order in each group", () => {
    const general = makeContainer({ id: GENERAL_CONTAINER_ID, name: "General" });
    const alphaOld = makeContainer({ id: "alpha-old", name: "Alpha Old" });
    const beta = makeContainer({ id: "beta", name: "Beta" });
    const zuluOld = makeContainer({ id: "zulu-old", name: "Zulu Old" });
    const reused = makeContainer({ id: "reused", name: "Reused" });

    const goals = [
      goalFor("g1", "alpha-old", "completed", true),
      goalFor("g2", "zulu-old", "cancelled", true),
      goalFor("g3", "reused", "completed", true),
      goalFor("g4", "reused", "active", false),
    ];

    const result = partitionArchivedGoalContainers(
      [general, alphaOld, beta, reused, zuluOld],
      goals,
    );

    expect(result.primary.map((c) => c.id)).toEqual([
      GENERAL_CONTAINER_ID,
      "beta",
      "reused",
    ]);
    expect(result.archivedGoal.map((c) => c.id)).toEqual(["alpha-old", "zulu-old"]);
  });

  it("does not mutate the input array", () => {
    const containers = [
      makeContainer({ id: "a", name: "A" }),
      makeContainer({ id: "b", name: "B" }),
    ];
    const snapshot = [...containers];
    partitionArchivedGoalContainers(containers, []);
    expect(containers).toEqual(snapshot);
  });
});

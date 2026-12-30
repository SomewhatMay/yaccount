import { describe, expect, it } from "vitest";
import {
  buildInfoFacts,
  buildVersionString,
  createBuildInfo,
  formatBuildLabel,
} from "./build-info";

describe("build identity", () => {
  it("links a deployed build to its exact full commit", () => {
    const info = createBuildInfo({
      version: "1.2.3",
      sha: "0123456789abcdef0123456789abcdef01234567",
      repositoryUrl: "https://github.com/SomewhatMay/yaccount",
      builtAt: "2026-08-27T08:09:10Z",
    });

    expect(info.shortSha).toBe("0123456");
    expect(info.commitUrl).toBe(
      "https://github.com/SomewhatMay/yaccount/commit/0123456789abcdef0123456789abcdef01234567",
    );
    expect(buildInfoFacts(info)).toEqual({
      "app version": "1.2.3",
      "build time": "2026-08-27T08:09:10Z",
      "commit SHA": "0123456789abcdef0123456789abcdef01234567",
      "commit URL":
        "https://github.com/SomewhatMay/yaccount/commit/0123456789abcdef0123456789abcdef01234567",
    });
  });

  it("labels a local build without inventing deployment metadata", () => {
    const info = createBuildInfo({ version: "0.1.0" });
    expect(info).toMatchObject({
      version: "0.1.0",
      sha: "local",
      shortSha: "local",
      builtAt: "local",
      commitUrl: null,
    });
    expect(buildInfoFacts(info)["commit URL"]).toBe("local");
  });

  it("builds a continuous major.minor.<commit-count> version string", () => {
    expect(buildVersionString("0.1.0", 290)).toBe("0.1.290");
    expect(buildVersionString("1.2.3", 0)).toBe("1.2.0");
    expect(buildVersionString("2.10.4-beta.1", 42)).toBe("2.10.42");
  });

  it("rejects malformed package versions or invalid commit counts", () => {
    expect(() => buildVersionString("invalid", 10)).toThrow(/Invalid package version/);
    expect(() => buildVersionString("0.1.0", -1)).toThrow(/Invalid commit count/);
    expect(() => buildVersionString("0.1.0", 1.5)).toThrow(/Invalid commit count/);
    expect(() => buildVersionString("0.1.0", Number.NaN)).toThrow(/Invalid commit count/);
  });

  it("formats a quiet build label for local and deployed builds", () => {
    const local = createBuildInfo({ version: "0.1.0" });
    expect(formatBuildLabel(local)).toBe("v0.1.0 · local");

    const deployed = createBuildInfo({
      version: "0.1.290",
      sha: "0123456789abcdef0123456789abcdef01234567",
      repositoryUrl: "https://github.com/SomewhatMay/yaccount",
      builtAt: "2026-08-27T08:09:10Z",
    });
    expect(formatBuildLabel(deployed)).toBe("v0.1.290 · 0123456");
  });
});

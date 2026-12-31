import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ShortcutPanel } from "@/features/settings/ShortcutPanel";

const mockAuth = vi.hoisted(() => ({
  workerUrl: "",
  deviceToken: null as string | null,
  getWorkerUrlSpy: vi.fn<() => string>(),
  getStoredDeviceTokenSpy: vi.fn<() => string | null>(),
}));

vi.mock("@/auth/worker", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/auth/worker")>();
  return {
    ...actual,
    getWorkerUrl: () => {
      mockAuth.getWorkerUrlSpy();
      return mockAuth.workerUrl;
    },
    getStoredDeviceToken: () => {
      mockAuth.getStoredDeviceTokenSpy();
      return mockAuth.deviceToken;
    },
  };
});

describe("ShortcutPanel", () => {
  beforeEach(() => {
    mockAuth.workerUrl = "";
    mockAuth.deviceToken = null;
    mockAuth.getWorkerUrlSpy.mockClear();
    mockAuth.getStoredDeviceTokenSpy.mockClear();
  });

  it("shows a crisp setup note when the auth worker URL is not configured", () => {
    const html = renderToStaticMarkup(<ShortcutPanel />);
    expect(html).toContain("iOS Shortcut Bridge");
    expect(html).toContain("NEXT_PUBLIC_YACCOUNT_AUTH_WORKER_URL");
  });

  it("does not read deviceToken or globalThis worker URL synchronously during SSR render (prevents hydration mismatch)", () => {
    const unconfiguredHtml = renderToStaticMarkup(<ShortcutPanel />);

    mockAuth.workerUrl = "https://yaccount-auth.example.workers.dev";
    mockAuth.deviceToken = "pwa-token-abc";
    mockAuth.getWorkerUrlSpy.mockClear();
    mockAuth.getStoredDeviceTokenSpy.mockClear();

    const withClientStateHtml = renderToStaticMarkup(<ShortcutPanel />);

    expect(mockAuth.getStoredDeviceTokenSpy).not.toHaveBeenCalled();
    expect(mockAuth.getWorkerUrlSpy).not.toHaveBeenCalled();
    expect(withClientStateHtml).toBe(unconfiguredHtml);
  });

  it("re-syncs client auth state inside useEffect when syncStatusAtom changes", () => {
    const source = readFileSync(new URL("./ShortcutPanel.tsx", import.meta.url), "utf8");
    expect(source).toContain("syncStatusAtom");
    expect(source).toContain("useAtomValue(syncStatusAtom)");
    expect(source).toContain("getStoredDeviceToken()");
    expect(source).toContain("getWorkerUrl()");
  });

  it("is wired into SettingsView", () => {
    const settings = readFileSync(new URL("./SettingsView.tsx", import.meta.url), "utf8");
    expect(settings).toContain("ShortcutPanel");
  });
});

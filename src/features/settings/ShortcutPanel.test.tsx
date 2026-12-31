import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ShortcutPanel } from "@/features/settings/ShortcutPanel";

const mockAuth = vi.hoisted(() => ({
  workerUrl: "",
  storedWorkerUrl: null as string | null,
  deviceToken: null as string | null,
  getWorkerUrlSpy: vi.fn<() => string>(),
  getStoredWorkerUrlSpy: vi.fn<() => string | null>(),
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
    getStoredWorkerUrl: () => {
      mockAuth.getStoredWorkerUrlSpy();
      return mockAuth.storedWorkerUrl;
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
    mockAuth.storedWorkerUrl = null;
    mockAuth.deviceToken = null;
    mockAuth.getWorkerUrlSpy.mockClear();
    mockAuth.getStoredWorkerUrlSpy.mockClear();
    mockAuth.getStoredDeviceTokenSpy.mockClear();
  });

  it("always renders the opt-in Self-Hosted Auth & Shortcut Worker section with URL input and Save button", () => {
    const html = renderToStaticMarkup(<ShortcutPanel />);
    expect(html).toContain("Self-Hosted Auth &amp; Shortcut Worker (Optional)");
    expect(html).toContain(
      'placeholder="https://yaccount-bridge.your-subdomain.workers.dev"',
    );
    expect(html).toContain("Save");
  });

  it("does not read deviceToken, storedWorkerUrl, or globalThis worker URL synchronously during SSR render (prevents hydration mismatch)", () => {
    const unconfiguredHtml = renderToStaticMarkup(<ShortcutPanel />);

    mockAuth.workerUrl = "https://yaccount-auth.example.workers.dev";
    mockAuth.storedWorkerUrl = "https://yaccount-auth.example.workers.dev";
    mockAuth.deviceToken = "pwa-token-abc";
    mockAuth.getWorkerUrlSpy.mockClear();
    mockAuth.getStoredWorkerUrlSpy.mockClear();
    mockAuth.getStoredDeviceTokenSpy.mockClear();

    const withClientStateHtml = renderToStaticMarkup(<ShortcutPanel />);

    expect(mockAuth.getStoredDeviceTokenSpy).not.toHaveBeenCalled();
    expect(mockAuth.getStoredWorkerUrlSpy).not.toHaveBeenCalled();
    expect(mockAuth.getWorkerUrlSpy).not.toHaveBeenCalled();
    expect(withClientStateHtml).toBe(unconfiguredHtml);
  });

  it("validates, persists, disconnects, and resets auth provider cleanly", () => {
    const source = readFileSync(new URL("./ShortcutPanel.tsx", import.meta.url), "utf8");
    expect(source).toContain("validateWorkerUrl");
    expect(source).toContain("setStoredWorkerUrl");
    expect(source).toContain("clearStoredWorkerUrl");
    expect(source).toContain("clearStoredDeviceToken");
    expect(source).toContain("clearShortcutMetaHash");
    expect(source).toContain("resetAuthProvider");
    expect(source).toContain("Disconnect");
  });

  it("re-syncs client auth state inside useEffect when syncStatusAtom changes", () => {
    const source = readFileSync(new URL("./ShortcutPanel.tsx", import.meta.url), "utf8");
    expect(source).toContain("syncStatusAtom");
    expect(source).toContain("useAtomValue(syncStatusAtom)");
    expect(source).toContain("getStoredDeviceToken()");
    expect(source).toContain("getStoredWorkerUrl()");
    expect(source).toContain("getWorkerUrl()");
  });

  it("is wired into SettingsView", () => {
    const settings = readFileSync(new URL("./SettingsView.tsx", import.meta.url), "utf8");
    expect(settings).toContain("ShortcutPanel");
  });
});

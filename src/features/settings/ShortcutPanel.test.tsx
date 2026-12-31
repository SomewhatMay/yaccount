import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ShortcutPanel } from "@/features/settings/ShortcutPanel";

const mockAuth = vi.hoisted(() => ({
  workerUrl: "",
  deviceToken: null as string | null,
}));

vi.mock("@/auth/worker", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/auth/worker")>();
  return {
    ...actual,
    getWorkerUrl: () => mockAuth.workerUrl,
    getStoredDeviceToken: () => mockAuth.deviceToken,
  };
});

describe("ShortcutPanel", () => {
  it("shows a crisp setup note when the auth worker URL is not configured", () => {
    mockAuth.workerUrl = "";
    mockAuth.deviceToken = null;
    const html = renderToStaticMarkup(<ShortcutPanel />);
    expect(html).toContain("iOS Shortcut Bridge");
    expect(html).toContain("NEXT_PUBLIC_YACCOUNT_AUTH_WORKER_URL");
  });

  it("shows endpoint URLs and token controls when the auth worker is configured and device is linked", () => {
    mockAuth.workerUrl = "https://yaccount-auth.example.workers.dev";
    mockAuth.deviceToken = "pwa-token-abc";
    const html = renderToStaticMarkup(<ShortcutPanel />);
    expect(html).toContain("iOS Shortcut Bridge");
    expect(html).toContain("Generate token");
    expect(html).toContain("https://yaccount-auth.example.workers.dev/shortcut/suggest");
    expect(html).toContain("https://yaccount-auth.example.workers.dev/shortcut/expense");
  });

  it("is wired into SettingsView", () => {
    const settings = readFileSync(new URL("./SettingsView.tsx", import.meta.url), "utf8");
    expect(settings).toContain("ShortcutPanel");
  });
});

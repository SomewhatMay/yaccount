"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useAtomValue } from "jotai";
import { toast } from "sonner";
import {
  CheckIcon,
  CopyIcon,
  KeyRoundIcon,
  RefreshCwIcon,
  ShieldAlertIcon,
  Trash2Icon,
  UnplugIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { syncStatusAtom } from "@/features/store";
import { ConfirmDestructive } from "@/features/ui";
import { resetAuthProvider } from "@/auth/web";
import {
  clearStoredDeviceToken,
  clearStoredWorkerUrl,
  getShortcutTokenStatus,
  getStoredDeviceToken,
  getStoredWorkerUrl,
  getWorkerUrl,
  revokeShortcutToken,
  rotateShortcutToken,
  setStoredWorkerUrl,
  validateWorkerUrl,
  type ShortcutTokenStatus,
} from "@/auth/worker";
import { clearShortcutMetaHash } from "@/sync/shortcut-meta";

function formatDateTime(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

/**
 * Opt-in self-hosted Cloudflare Worker configuration and iOS Shortcut Bridge
 * token management directly from Settings — zero CLI or Cloudflare dashboard
 * needed to connect, generate, rotate, or revoke.
 */
export function ShortcutPanel() {
  const syncStatus = useAtomValue(syncStatusAtom);
  const [workerUrl, setWorkerUrl] = useState("");
  const [storedWorkerUrl, setStoredWorkerUrlState] = useState<string | null>(null);
  const [urlInput, setUrlInput] = useState("");
  const [urlError, setUrlError] = useState<string | null>(null);
  const [deviceToken, setDeviceToken] = useState<string | null>(null);
  const lastSyncedStoredUrlRef = useRef<string | null>(null);

  const [status, setStatus] = useState<ShortcutTokenStatus>({
    active: false,
    createdAt: null,
  });
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [revealedToken, setRevealedToken] = useState<string | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState(false);

  const sessionKey = workerUrl && deviceToken ? `${workerUrl}|${deviceToken}` : null;
  const loading = sessionKey !== null && loadedKey !== sessionKey;

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const nextStoredWorkerUrl = getStoredWorkerUrl();
      const nextWorkerUrl = getWorkerUrl();
      const nextDeviceToken = getStoredDeviceToken();
      if (cancelled) return;
      setStoredWorkerUrlState(nextStoredWorkerUrl);
      setWorkerUrl(nextWorkerUrl);
      setDeviceToken(nextDeviceToken);

      if (nextStoredWorkerUrl !== lastSyncedStoredUrlRef.current) {
        lastSyncedStoredUrlRef.current = nextStoredWorkerUrl;
        setUrlInput(nextStoredWorkerUrl ?? "");
      }

      const nextKey =
        nextWorkerUrl && nextDeviceToken ? `${nextWorkerUrl}|${nextDeviceToken}` : null;
      if (!nextKey || !nextWorkerUrl) {
        setStatus({ active: false, createdAt: null });
        setLoadedKey(null);
        return;
      }
      try {
        const nextStatus = await getShortcutTokenStatus(nextWorkerUrl);
        if (!cancelled) setStatus(nextStatus);
      } catch {
        if (!cancelled) setStatus({ active: false, createdAt: null });
      } finally {
        if (!cancelled) setLoadedKey(nextKey);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [syncStatus]);

  function handleSaveWorkerUrl(e: FormEvent<HTMLFormElement>): void {
    e.preventDefault();
    const normalized = validateWorkerUrl(urlInput);
    if (!normalized) {
      setUrlError(
        "Enter a valid https:// Worker URL (or http://localhost / http://127.0.0.1 for local dev).",
      );
      return;
    }

    setUrlError(null);
    const switchingWorker = Boolean(workerUrl && workerUrl !== normalized);
    setStoredWorkerUrl(normalized);
    if (switchingWorker) {
      clearStoredDeviceToken();
      clearShortcutMetaHash();
      setDeviceToken(null);
      setStatus({ active: false, createdAt: null });
      setLoadedKey(null);
    }
    resetAuthProvider();

    lastSyncedStoredUrlRef.current = normalized;
    setStoredWorkerUrlState(normalized);
    setWorkerUrl(normalized);
    setUrlInput(normalized);
    setRevealedToken(null);
    toast.success("Worker URL saved");
  }

  function handleDisconnectWorker(): void {
    clearStoredWorkerUrl();
    clearStoredDeviceToken();
    clearShortcutMetaHash();
    resetAuthProvider();

    const fallbackUrl = getWorkerUrl();
    lastSyncedStoredUrlRef.current = null;
    setStoredWorkerUrlState(null);
    setWorkerUrl(fallbackUrl);
    setUrlInput("");
    setUrlError(null);
    setDeviceToken(null);
    setStatus({ active: false, createdAt: null });
    setLoadedKey(null);
    setRevealedToken(null);
    toast.success("Disconnected from self-hosted Worker");
  }

  async function copyValue(label: string, value: string, field: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      toast.success(`Copied ${label}`);
      setTimeout(() => {
        setCopiedField((cur) => (cur === field ? null : cur));
      }, 1500);
    } catch {
      toast.error(`Couldn't copy ${label}`);
    }
  }

  async function handleRotate(): Promise<void> {
    setBusy(true);
    try {
      const result = await rotateShortcutToken(workerUrl);
      setStatus({ active: true, createdAt: result.createdAt });
      setRevealedToken(result.token);
      toast.success(
        status.active ? "Shortcut token regenerated" : "Shortcut token generated",
        {
          description: "Copy it now — it is only shown once.",
        },
      );
    } catch (err) {
      toast.error("Couldn't generate shortcut token", {
        description: err instanceof Error ? err.message : "Request failed",
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleRevoke(): Promise<void> {
    setBusy(true);
    try {
      await revokeShortcutToken(workerUrl);
      setStatus({ active: false, createdAt: null });
      setRevealedToken(null);
      setConfirmRevoke(false);
      toast.success("Shortcut token revoked", {
        description:
          "Any iOS Shortcut using the old token will stop working immediately.",
      });
    } catch (err) {
      toast.error("Couldn't revoke shortcut token", {
        description: err instanceof Error ? err.message : "Request failed",
      });
    } finally {
      setBusy(false);
    }
  }

  const suggestUrl = workerUrl ? `${workerUrl}/shortcut/suggest` : "";
  const expenseUrl = workerUrl ? `${workerUrl}/shortcut/expense` : "";

  return (
    <section className="space-y-4" data-testid="shortcut-panel">
      <div>
        <h2 className="font-display text-lg tracking-tight">
          Self-Hosted Auth &amp; Shortcut Worker (Optional)
        </h2>
        <p className="text-muted-foreground mt-1 text-sm">
          By default, Yaccount syncs directly from your browser to Google Drive. Paste
          your own Cloudflare Worker URL to enable continuous sign-in and iOS Shortcut
          expense logging.
        </p>
      </div>

      <div className="bg-card space-y-4 rounded-2xl border p-5">
        <form onSubmit={handleSaveWorkerUrl} noValidate className="space-y-2.5">
          <label htmlFor="worker-url-input" className="block text-sm font-medium">
            Worker URL
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              id="worker-url-input"
              type="text"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              placeholder="https://yaccount-bridge.your-subdomain.workers.dev"
              value={urlInput}
              onChange={(e) => {
                setUrlInput(e.target.value);
                if (urlError) setUrlError(null);
              }}
              aria-invalid={Boolean(urlError)}
              className="min-w-[16rem] flex-1 font-mono text-xs"
            />
            <Button type="submit" size="sm" className="rounded-full">
              Save
            </Button>
            {storedWorkerUrl && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="rounded-full"
                onClick={handleDisconnectWorker}
              >
                <UnplugIcon className="size-4" aria-hidden />
                Disconnect
              </Button>
            )}
          </div>
          {urlError && (
            <p
              role="alert"
              data-testid="worker-url-error"
              className="text-destructive text-xs"
            >
              {urlError}
            </p>
          )}
          <p className="text-muted-foreground text-xs">
            Stored only on this device. Deploy your own free Worker with{" "}
            <code className="font-mono">worker/README.md</code>.
          </p>
        </form>

        {workerUrl && !deviceToken && (
          <div className="border-t pt-4 text-sm">
            <p className="font-medium">Sign in with your Worker</p>
            <p className="text-muted-foreground mt-1 text-xs">
              Use the Sign in button to authenticate through{" "}
              <code className="font-mono break-all">{workerUrl}</code> and manage
              revocable iOS Shortcut tokens.
            </p>
          </div>
        )}

        {workerUrl && deviceToken && (
          <div className="space-y-4 border-t pt-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <KeyRoundIcon className="text-muted-foreground size-4" aria-hidden />
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium">Shortcut token</span>
                    <span
                      data-testid="shortcut-status-badge"
                      className={
                        status.active
                          ? "bg-positive/15 text-positive inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium"
                          : "bg-muted text-muted-foreground inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium"
                      }
                    >
                      {loading ? "Checking…" : status.active ? "Active" : "Not active"}
                    </span>
                  </div>
                  {status.active && status.createdAt && (
                    <p className="text-muted-foreground mt-0.5 text-xs">
                      Created {formatDateTime(status.createdAt)}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant={status.active ? "outline" : "default"}
                  className="rounded-full"
                  disabled={busy || loading}
                  onClick={handleRotate}
                >
                  <RefreshCwIcon className="size-4" aria-hidden />
                  {status.active ? "Regenerate token" : "Generate token"}
                </Button>
                {status.active && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-muted-foreground hover:text-destructive rounded-full"
                    disabled={busy}
                    onClick={() => setConfirmRevoke(true)}
                  >
                    <Trash2Icon className="size-4" aria-hidden />
                    Revoke token
                  </Button>
                )}
              </div>
            </div>

            {revealedToken && (
              <div
                data-testid="shortcut-revealed-token"
                className="border-primary/25 bg-primary/[0.04] space-y-2 rounded-xl border p-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-medium">
                    <ShieldAlertIcon className="text-primary size-3.5" aria-hidden />
                    Copy this token now — it won&apos;t be shown again
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 rounded-full px-2.5 text-xs"
                    onClick={() => copyValue("shortcut token", revealedToken, "token")}
                  >
                    {copiedField === "token" ? (
                      <CheckIcon className="size-3.5" aria-hidden />
                    ) : (
                      <CopyIcon className="size-3.5" aria-hidden />
                    )}
                    {copiedField === "token" ? "Copied" : "Copy token"}
                  </Button>
                </div>
                <code className="bg-background block overflow-x-auto rounded-lg border px-2.5 py-2 font-mono text-xs break-all select-all">
                  {revealedToken}
                </code>
              </div>
            )}

            <div className="space-y-2 border-t pt-3.5">
              <p className="text-xs font-medium">Shortcut endpoints</p>
              <div className="space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-muted-foreground mr-1.5 font-mono">GET</span>
                    <code className="font-mono break-all">{suggestUrl}</code>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 shrink-0 rounded-full px-2 text-xs"
                    onClick={() => copyValue("suggest URL", suggestUrl, "suggest")}
                    aria-label="Copy suggest URL"
                  >
                    {copiedField === "suggest" ? (
                      <CheckIcon className="size-3.5" aria-hidden />
                    ) : (
                      <CopyIcon className="size-3.5" aria-hidden />
                    )}
                  </Button>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-muted-foreground mr-1.5 font-mono">POST</span>
                    <code className="font-mono break-all">{expenseUrl}</code>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 shrink-0 rounded-full px-2 text-xs"
                    onClick={() => copyValue("expense URL", expenseUrl, "expense")}
                    aria-label="Copy expense URL"
                  >
                    {copiedField === "expense" ? (
                      <CheckIcon className="size-3.5" aria-hidden />
                    ) : (
                      <CopyIcon className="size-3.5" aria-hidden />
                    )}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      <ConfirmDestructive
        open={confirmRevoke}
        onOpenChange={setConfirmRevoke}
        title="Revoke Shortcut token?"
        phrase="revoke"
        confirmLabel="Revoke token"
        disabled={busy}
        onConfirm={() => void handleRevoke()}
      >
        <p>
          Any iOS Shortcut using this token will immediately lose permission to log new
          expenses. Existing transactions in your ledger are not affected.
        </p>
      </ConfirmDestructive>
    </section>
  );
}

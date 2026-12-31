import { describe, expect, it } from "vitest";
import { appendShortcutOp } from "./drive";
import type { ShortcutOp } from "./shortcut";

function makeOp(id: string): ShortcutOp {
  return {
    id,
    ts: "2026-07-15T18:30:00.000Z",
    type: "transaction.create",
    payload: {
      row: {
        id: `tx-${id}`,
        date: "2026-07-15",
        amount: -1250,
        vendor_source: "Blue Bottle",
        category_id: "cat-coffee",
        container_id: "general",
        to_container_id: null,
        is_template: false,
        template_name: null,
        inbox_status: "approved",
        recurring_rule_id: null,
        recurring_occurrence_date: null,
        notes: null,
        reverses_id: null,
        entered_at: "2026-07-15T18:30:00.000Z",
        distribution_preset_id: null,
        distribution_parent_id: null,
        yearMonth: "2026-07",
      },
    },
  };
}

class FakeDriveApi {
  folderId: string | null = "folder-yaccount";
  files = new Map<string, { id: string; content: string }>();
  createdCount = 0;
  updatedCount = 0;

  fetch: typeof fetch = async (input, init) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const method = (init?.method ?? "GET").toUpperCase();

    // List files in Drive
    if (
      method === "GET" &&
      url.startsWith("https://www.googleapis.com/drive/v3/files?")
    ) {
      const q = new URL(url).searchParams.get("q") ?? "";
      if (q.includes("mimeType = 'application/vnd.google-apps.folder'")) {
        return new Response(
          JSON.stringify({
            files: this.folderId ? [{ id: this.folderId, name: "yaccount" }] : [],
          }),
          { status: 200 },
        );
      }
      const files = [...this.files.entries()].map(([name, f]) => ({ id: f.id, name }));
      return new Response(JSON.stringify({ files }), { status: 200 });
    }

    // Create folder
    if (method === "POST" && url === "https://www.googleapis.com/drive/v3/files") {
      this.folderId = "folder-created";
      return new Response(JSON.stringify({ id: this.folderId }), { status: 200 });
    }

    // Download file content
    if (method === "GET" && url.includes("alt=media")) {
      const id = url.split("/files/")[1]?.split("?")[0];
      for (const file of this.files.values()) {
        if (file.id === id) return new Response(file.content, { status: 200 });
      }
      return new Response("Not found", { status: 404 });
    }

    // Create file (multipart)
    if (
      method === "POST" &&
      url.startsWith(
        "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart",
      )
    ) {
      const body = String(init?.body ?? "");
      const nameMatch = body.match(/"name"\s*:\s*"([^"]+)"/);
      const name = nameMatch?.[1] ?? "unknown";
      const parts = body.split(/\r?\n\r?\n/);
      // parts[0] = metadata headers, parts[1] = metadata json + media headers, parts[2] = media content + closing boundary
      const rawContent = parts
        .slice(2)
        .join("\n\n")
        .replace(/\r?\n--[^-\r\n]+--\s*$/, "");
      this.createdCount++;
      this.files.set(name, { id: `file-${name}`, content: rawContent });
      return new Response(JSON.stringify({ id: `file-${name}` }), { status: 200 });
    }

    // Update file media
    if (
      method === "PATCH" &&
      url.startsWith("https://www.googleapis.com/upload/drive/v3/files/")
    ) {
      const id = url.split("/files/")[1]?.split("?")[0];
      for (const [name, file] of this.files.entries()) {
        if (file.id === id) {
          this.updatedCount++;
          this.files.set(name, { id, content: String(init?.body ?? "") });
          return new Response(JSON.stringify({ id }), { status: 200 });
        }
      }
      return new Response("Not found", { status: 404 });
    }

    return new Response("Unexpected request: " + method + " " + url, { status: 500 });
  };
}

describe("worker/drive", () => {
  it("creates ledger_shortcut.json when missing", async () => {
    const drive = new FakeDriveApi();
    const op = makeOp("op-1");

    await appendShortcutOp("access-token", op, drive.fetch);

    expect(drive.createdCount).toBe(1);
    const saved = drive.files.get("ledger_shortcut.json")?.content ?? "";
    const lines = saved
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(lines).toEqual([op]);
  });

  it("appends JSONL op to existing ledger_shortcut.json", async () => {
    const drive = new FakeDriveApi();
    const op1 = makeOp("op-1");
    const op2 = makeOp("op-2");
    drive.files.set("ledger_shortcut.json", {
      id: "file-ledger",
      content: `${JSON.stringify(op1)}\n`,
    });

    await appendShortcutOp("access-token", op2, drive.fetch);

    expect(drive.updatedCount).toBe(1);
    const saved = drive.files.get("ledger_shortcut.json")?.content ?? "";
    const lines = saved
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(lines).toEqual([op1, op2]);
  });

  it("self-truncates ops already folded into snapshot.json before appending", async () => {
    const drive = new FakeDriveApi();
    const op1 = makeOp("op-1");
    const op2 = makeOp("op-2");
    const op3 = makeOp("op-3");
    drive.files.set("ledger_shortcut.json", {
      id: "file-ledger",
      content: `${JSON.stringify(op1)}\n${JSON.stringify(op2)}\n`,
    });
    drive.files.set("snapshot.json", {
      id: "file-snapshot",
      content: JSON.stringify({ v: 1, ops: [op1] }),
    });

    await appendShortcutOp("access-token", op3, drive.fetch);

    const saved = drive.files.get("ledger_shortcut.json")?.content ?? "";
    const lines = saved
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(lines).toEqual([op2, op3]); // op1 dropped because it's already in snapshot.json
  });
});

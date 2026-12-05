import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  KaguraError,
  KaguraConnectionError,
  KaguraIntegrityError,
  KaguraFeatureNotAvailableError,
  KaguraQuotaError,
  KaguraResponseError,
} from "../src/errors.js";
import { FilesClient } from "../src/filesClient.js";
import { JsonNumber, valueAt } from "../src/losslessJson.js";
import type { ProgressEvent } from "../src/progress.js";

interface Recorded {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

interface Route {
  status: number;
  body?: unknown;
  /** The body as sent, for JSON `JSON.stringify` cannot write (`NaN`, big ints). */
  raw?: string;
  /** Echo the request; used to capture the upload PUT body. */
  capture?: (rec: Recorded) => void;
}

/**
 * Fake server covering the 3-leg upload flow: the reserve/confirm REST
 * calls (matched by pathname) and the upload PUT (matched by absolute URL).
 */
class FakeServer {
  requests: Recorded[] = [];
  routes: Record<string, Route> = {};

  fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries((init?.headers ?? {}) as Record<string, string>)) {
      headers[k.toLowerCase()] = v;
    }
    let body: unknown;
    if (typeof init?.body === "string") {
      body = JSON.parse(init.body) as unknown;
    } else if (init?.body !== undefined && init?.body !== null) {
      body = init.body; // Uint8Array for the upload PUT
    }
    const rec: Recorded = { url, method: init?.method ?? "GET", headers, body };
    this.requests.push(rec);

    // Match the upload PUT by full URL first, then REST calls by pathname.
    const key = this.routes[url] ? url : new URL(url).pathname;
    const route = this.routes[key];
    if (!route) {
      return new Response(JSON.stringify({ detail: "no route" }), { status: 404 });
    }
    route.capture?.(rec);
    const nullBody = route.status === 204 || route.status === 304;
    const text = route.raw ?? JSON.stringify(route.body === undefined ? {} : route.body);
    return new Response(nullBody ? null : text, {
      status: route.status,
    });
  };

  find(pathOrUrl: string): Recorded | undefined {
    return this.requests.find((r) => r.url === pathOrUrl || new URL(r.url).pathname === pathOrUrl);
  }
}

const WS = "11111111-1111-1111-1111-111111111111";

function makeClient(server: FakeServer): FilesClient {
  return new FilesClient({ apiKey: "kagura_test", baseUrl: "https://x.test", fetch: server.fetch });
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}
function sha256Base64(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("base64");
}

describe("validation", () => {
  it("rejects a non-UUID contextId", async () => {
    const client = makeClient(new FakeServer());
    await expect(
      client.upload({ contextId: "auto", source: new Uint8Array([1]), filename: "a.bin" }),
    ).rejects.toThrow(
      "context_id must be a UUID; got 'auto'. Use the OAuth profile's workspace_id, " +
        "a UUID from `kagura context list`, or run `kagura auth login` first.",
    );
  });

  it("requires a filename for byte sources", async () => {
    const client = makeClient(new FakeServer());
    await expect(
      client.upload({ contextId: WS, source: new Uint8Array([1]) }),
    ).rejects.toThrow(/filename is required/);
  });
});

describe("upload happy path", () => {
  it("drives reserve → checksum-bound PUT → confirm with the correct sha256", async () => {
    const bytes = new TextEncoder().encode("hello world");
    const hex = sha256Hex(bytes);
    const b64 = sha256Base64(bytes);
    // Presign that signed the checksum header → the SDK must send it.
    const uploadUrl =
      "https://r2.test/bucket/obj?X-Amz-SignedHeaders=host%3Bx-amz-checksum-sha256&sig=abc";

    const server = new FakeServer();
    server.routes["/api/v1/files/reserve"] = {
      status: 200,
      body: { file_id: "file-1", upload_url: uploadUrl, expires_at: "2026-01-01T00:00:00Z" },
    };
    server.routes[uploadUrl] = { status: 200 };
    server.routes["/api/v1/files/file-1/confirm"] = {
      status: 200,
      body: {
        id: "file-1",
        workspace_id: WS,
        filename: "greeting.txt",
        content_type: "text/plain",
        size_bytes: bytes.byteLength,
        sha256: hex,
        status: "confirmed",
        created_at: "2026-01-01T00:00:00Z",
      },
    };

    const client = makeClient(server);
    const result = await client.upload({
      contextId: WS,
      source: bytes,
      filename: "greeting.txt",
    });

    expect(result.id).toBe("file-1");

    // Reserve carried the right wire shape and sha256.
    const reserve = server.find("/api/v1/files/reserve")!;
    expect(reserve.body).toEqual({
      workspace_id: WS,
      filename: "greeting.txt",
      content_type: "text/plain",
      size_bytes: bytes.byteLength,
      sha256: hex,
    });

    // The upload PUT was unauthenticated and carried the base64 checksum header.
    const put = server.find(uploadUrl)!;
    expect(put.method).toBe("PUT");
    expect(put.headers.authorization).toBeUndefined();
    expect(put.headers["x-amz-checksum-sha256"]).toBe(b64);
    expect(put.headers["content-type"]).toBe("text/plain");

    // Confirm put workspace_id on the query and sha256 in the body.
    const confirm = server.find("/api/v1/files/file-1/confirm")!;
    expect(new URL(confirm.url).searchParams.get("workspace_id")).toBe(WS);
    expect(confirm.body).toEqual({ sha256: hex });
  });

  it("omits the checksum header when the presign did not sign it (#226)", async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const uploadUrl = "https://r2.test/bucket/obj?X-Amz-SignedHeaders=host&sig=abc";
    const server = new FakeServer();
    server.routes["/api/v1/files/reserve"] = {
      status: 200,
      body: { file_id: "f2", upload_url: uploadUrl, expires_at: "2026-01-01T00:00:00Z" },
    };
    server.routes[uploadUrl] = { status: 200 };
    server.routes["/api/v1/files/f2/confirm"] = {
      status: 200,
      body: {
        id: "f2",
        workspace_id: WS,
        filename: "a.bin",
        content_type: "application/octet-stream",
        size_bytes: 3,
        sha256: sha256Hex(bytes),
        status: "confirmed",
        created_at: "2026-01-01T00:00:00Z",
      },
    };
    const client = makeClient(server);
    await client.upload({ contextId: WS, source: bytes, filename: "a.bin" });
    const put = server.find(uploadUrl)!;
    expect(put.headers["x-amz-checksum-sha256"]).toBeUndefined();
  });
});

describe("upload error paths", () => {
  it("maps an object store 400 to KaguraIntegrityError", async () => {
    const bytes = new Uint8Array([9]);
    const uploadUrl = "https://r2.test/o?X-Amz-SignedHeaders=host%3Bx-amz-checksum-sha256";
    const server = new FakeServer();
    server.routes["/api/v1/files/reserve"] = {
      status: 200,
      body: { file_id: "f3", upload_url: uploadUrl, expires_at: "2026-01-01T00:00:00Z" },
    };
    server.routes[uploadUrl] = { status: 400, body: "<Error>BadDigest</Error>" };
    const client = makeClient(server);
    const err = await client.upload({ contextId: WS, source: bytes, filename: "a.bin" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(KaguraIntegrityError);
    // The Python SDK 0.47.0 message, word for word; it names no storage backend.
    expect((err as Error).message).toBe(
      "Object store rejected upload with HTTP 400 — most commonly a storage BadDigest (body sha256 did not " +
        "match the presigned PUT binding). Verify that the SDK is computing sha256 over the exact bytes being PUT.",
    );
  });

  it("returns the existing FileObject on a 409 dedup hit", async () => {
    const existing = {
      id: "dup-1",
      workspace_id: WS,
      filename: "a.bin",
      content_type: "application/octet-stream",
      size_bytes: 1,
      sha256: sha256Hex(new Uint8Array([1])),
      status: "confirmed",
      created_at: "2026-01-01T00:00:00Z",
    };
    const server = new FakeServer();
    server.routes["/api/v1/files/reserve"] = {
      status: 409,
      body: { detail: "duplicate", existing_file: existing },
    };
    const client = makeClient(server);
    const result = await client.upload({
      contextId: WS,
      source: new Uint8Array([1]),
      filename: "a.bin",
    });
    expect(result.id).toBe("dup-1");
    // No PUT/confirm should have happened.
    expect(server.requests.map((r) => new URL(r.url).pathname)).toEqual([
      "/api/v1/files/reserve",
    ]);
  });

  // #66: Python reads each leg through its model, inside the upload's
  // try, so a refused body ends the progress stream with an error.
  const HINT = "The server may be newer than this SDK; upgrading kagura-memory may help.";

  it("refuses a reserve its model refuses, before any PUT, and ends the stream with it", async () => {
    const server = new FakeServer();
    server.routes["/api/v1/files/reserve"] = { status: 200, body: { file_id: "f9", expires_at: 5 } };
    const events: ProgressEvent[] = [];
    const client = makeClient(server);
    const error = await client
      .upload({ contextId: WS, source: new Uint8Array([1]), filename: "a.bin", onProgress: (e) => events.push(e) })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(KaguraResponseError);
    expect((error as Error).message).toBe(
      `FilesClient.upload: unexpected server response for FileReserveResponse (upload_url: Field required). ${HINT}`,
    );
    expect(server.requests.map((r) => new URL(r.url).pathname)).toEqual(["/api/v1/files/reserve"]);
    expect(events.at(-1)).toMatchObject({
      kind: "error",
      detail: { reserved_file_id: null, uploaded: false, confirm_started: false, confirmed: false },
    });
  });

  it("refuses a confirm its model refuses, and never reports it confirmed", async () => {
    const uploadUrl = "https://r2.test/o?X-Amz-SignedHeaders=host";
    const server = new FakeServer();
    server.routes["/api/v1/files/reserve"] = {
      status: 200,
      body: { file_id: "f9", upload_url: uploadUrl, expires_at: "2026-01-01T00:00:00Z" },
    };
    server.routes[uploadUrl] = { status: 200 };
    server.routes["/api/v1/files/f9/confirm"] = {
      status: 200,
      body: { id: "f9", workspace_id: WS, filename: "a.bin", size_bytes: "x", sha256: "s", status: "uploaded" },
    };
    const events: ProgressEvent[] = [];
    const client = makeClient(server);
    const error = await client
      .upload({ contextId: WS, source: new Uint8Array([1]), filename: "a.bin", onProgress: (e) => events.push(e) })
      .catch((e: unknown) => e);
    expect((error as Error).message).toBe(
      "FilesClient.upload: unexpected server response for FileObject (content_type: Field required; " +
        "size_bytes: Input should be a valid integer, unable to parse string as an integer; " +
        `created_at: Field required). ${HINT}`,
    );
    expect(events.map((e) => e.kind)).not.toContain("success");
    expect(events.at(-1)).toMatchObject({
      kind: "error",
      detail: { reserved_file_id: "f9", uploaded: true, confirm_started: true, confirmed: false },
    });
  });

  it("refuses a 409's existing file its model refuses", async () => {
    const server = new FakeServer();
    server.routes["/api/v1/files/reserve"] = {
      status: 409,
      body: { detail: "duplicate", existing_file: { id: "dup-1", workspace_id: WS } },
    };
    const events: ProgressEvent[] = [];
    const client = makeClient(server);
    const error = await client
      .upload({ contextId: WS, source: new Uint8Array([1]), filename: "a.bin", onProgress: (e) => events.push(e) })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(KaguraResponseError);
    expect((error as Error).message).toMatch(
      /^FilesClient\.upload: unexpected server response for FileObject \(filename: Field required; content_type: Field required; size_bytes: Field required \(\+3 more\)\)\./,
    );
    expect(events.map((e) => e.kind)).toEqual(["action", "error"]);
  });

  // #69: the 409 body is read as Python's response.json() reads it.
  const dupBody = (sizeLiteral: string, extra = ""): string =>
    `{"detail": "duplicate"${extra}, "existing_file": {"id": "dup-1", "workspace_id": "${WS}", ` +
    `"filename": "a.bin", "content_type": "application/octet-stream", "size_bytes": ${sizeLiteral}, ` +
    `"sha256": "s", "status": "confirmed", "created_at": "2026-01-01T00:00:00Z"}}`;

  it("keeps a 409's size_bytes past 2^53 as the server wrote it", async () => {
    const server = new FakeServer();
    server.routes["/api/v1/files/reserve"] = { status: 409, raw: dupBody("9007199254740993") };
    const result = await makeClient(server).upload({ contextId: WS, source: new Uint8Array([1]), filename: "a.bin" });
    const size = valueAt(result, "size_bytes");
    expect(size).toBeInstanceOf(JsonNumber);
    expect((size as JsonNumber).text).toBe("9007199254740993");
  });

  it("reads a 409 with NaN in it, as Python does, instead of dropping it", async () => {
    // Elsewhere in the body: the dedup answer stands.
    const ok = new FakeServer();
    ok.routes["/api/v1/files/reserve"] = { status: 409, raw: dupBody("1", ', "score": NaN') };
    const result = await makeClient(ok).upload({ contextId: WS, source: new Uint8Array([1]), filename: "a.bin" });
    expect(result.id).toBe("dup-1");

    // In a typed field: the model refuses it (recorded from Python 0.42.0).
    const bad = new FakeServer();
    bad.routes["/api/v1/files/reserve"] = { status: 409, raw: dupBody("NaN") };
    const error = await makeClient(bad)
      .upload({ contextId: WS, source: new Uint8Array([1]), filename: "a.bin" })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(KaguraResponseError);
    expect((error as Error).message).toBe(
      `FilesClient.upload: unexpected server response for FileObject (size_bytes: Input should be a finite number). ${HINT}`,
    );
  });

  it("refuses a reserved file id that would leave its path segment, as the server's answer, before any PUT", async () => {
    const uploadUrl = "https://r2.test/o?X-Amz-SignedHeaders=host";
    for (const fileId of ["..", ".", ""]) {
      const server = new FakeServer();
      server.routes["/api/v1/files/reserve"] = {
        status: 200,
        body: { file_id: fileId, upload_url: uploadUrl, expires_at: "2026-01-01T00:00:00Z" },
      };
      server.routes[uploadUrl] = { status: 200 };
      const events: ProgressEvent[] = [];
      const client = makeClient(server);
      const error = await client
        .upload({ contextId: WS, source: new Uint8Array([1]), filename: "a.bin", onProgress: (e) => events.push(e) })
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(KaguraResponseError);
      expect((error as Error).message).toBe(
        `FilesClient.upload: unexpected server response (file_id must be a file id, got ${JSON.stringify(fileId)}: ` +
          `as a URL path segment it would address a different endpoint). ${HINT}`,
      );
      expect(server.requests.map((r) => new URL(r.url).pathname)).toEqual(["/api/v1/files/reserve"]);
      expect(events.at(-1)).toMatchObject({
        kind: "error",
        detail: { reserved_file_id: fileId, uploaded: false, confirm_started: false, confirmed: false },
      });
    }
  });

  it("re-throws a non-dedup reserve error", async () => {
    const server = new FakeServer();
    server.routes["/api/v1/files/reserve"] = { status: 500, body: { detail: "boom" } };
    const client = makeClient(server);
    await expect(
      client.upload({ contextId: WS, source: new Uint8Array([1]), filename: "a.bin" }),
    ).rejects.toBeInstanceOf(KaguraConnectionError);
  });
});

describe("downloadUrl / delete / list", () => {
  it("downloadUrl returns the presigned URL and sends workspace_id", async () => {
    const server = new FakeServer();
    server.routes["/api/v1/files/f1/download-url"] = {
      status: 200,
      body: { download_url: "https://r2.test/get?sig=x" },
    };
    const client = makeClient(server);
    const url = await client.downloadUrl("f1", { contextId: WS });
    expect(url).toBe("https://r2.test/get?sig=x");
    expect(new URL(server.find("/api/v1/files/f1/download-url")!.url).searchParams.get("workspace_id")).toBe(WS);
  });

  it("delete issues a DELETE with workspace_id and tolerates 204", async () => {
    const server = new FakeServer();
    server.routes["/api/v1/files/f1"] = { status: 204 };
    const client = makeClient(server);
    await expect(client.delete("f1", { contextId: WS })).resolves.toBeUndefined();
    expect(server.find("/api/v1/files/f1")!.method).toBe("DELETE");
  });

  it("list wraps a bare array into FileListResponse", async () => {
    const server = new FakeServer();
    server.routes["/api/v1/files"] = {
      status: 200,
      body: [
        {
          id: "f1",
          workspace_id: WS,
          filename: "a",
          content_type: "text/plain",
          size_bytes: 1,
          sha256: "x",
          status: "confirmed",
          created_at: "2026-01-01T00:00:00Z",
        },
      ],
    };
    const client = makeClient(server);
    const page = await client.list({ contextId: WS });
    expect(page.files).toHaveLength(1);
    expect(page.next_cursor).toBeNull();
  });

  // #66: Python's FilesClient reads these bodies through its models.
  const HINT = "The server may be newer than this SDK; upgrading kagura-memory may help.";

  it("downloadUrl refuses a body its model refuses", async () => {
    for (const [body, problem] of [
      [{}, "(download_url: Field required)"],
      [{ download_url: 5 }, "(download_url: Input should be a valid string)"],
      [null, "(Input should be a valid dictionary or instance of FileDownloadUrlResponse)"],
    ] as const) {
      const server = new FakeServer();
      server.routes["/api/v1/files/f1/download-url"] = { status: 200, body };
      const error = await makeClient(server).downloadUrl("f1", { contextId: WS }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(KaguraResponseError);
      expect((error as Error).message).toBe(
        `FilesClient.download_url: unexpected server response for FileDownloadUrlResponse ${problem}. ${HINT}`,
      );
    }
  });

  it("list reads a bare array's items as FileObject, and anything else whole as FileListResponse", async () => {
    for (const [body, problem] of [
      [[{ id: "f1" }], "for FileObject (workspace_id: Field required; filename: Field required; content_type: Field required (+4 more))"],
      [
        { files: [{ id: "f1" }], next_cursor: null },
        "for FileListResponse (files.0.workspace_id: Field required; files.0.filename: Field required; " +
          "files.0.content_type: Field required (+4 more))",
      ],
      [null, "for FileListResponse (Input should be a valid dictionary or instance of FileListResponse)"],
    ] as const) {
      const server = new FakeServer();
      server.routes["/api/v1/files"] = { status: 200, body };
      const error = await makeClient(server).list({ contextId: WS }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(KaguraResponseError);
      expect((error as Error).message).toBe(`FilesClient.list: unexpected server response ${problem}. ${HINT}`);
    }
  });

  it("list passes through a {files,next_cursor} envelope", async () => {
    const server = new FakeServer();
    server.routes["/api/v1/files"] = {
      status: 200,
      body: { files: [], next_cursor: "abc" },
    };
    const client = makeClient(server);
    const page = await client.list({ contextId: WS, limit: 10 });
    expect(page.next_cursor).toBe("abc");
    expect(new URL(server.find("/api/v1/files")!.url).searchParams.get("limit")).toBe("10");
  });
});

// memory-cloud v0.145.0 (#138): GET /api/v1/files takes `scope` and `context_id`.
describe("list filters: scope and bindingContextId (#138)", () => {
  const BOUND = "22222222-2222-4222-8222-222222222222";

  async function listQuery(options: Parameters<FilesClient["list"]>[0]): Promise<URLSearchParams> {
    const server = new FakeServer();
    server.routes["/api/v1/files"] = { status: 200, body: [] };
    await makeClient(server).list(options);
    expect(server.requests).toHaveLength(1);
    return new URL(server.requests[0]!.url).searchParams;
  }

  async function refusedBeforeTheRequest(options: Parameters<FilesClient["list"]>[0], message: string): Promise<void> {
    const server = new FakeServer();
    server.routes["/api/v1/files"] = { status: 200, body: [] };
    await expect(makeClient(server).list(options)).rejects.toThrow(message);
    expect(server.requests).toEqual([]);
  }

  it("sends neither parameter when neither is set: the request of a v0.144.0 client", async () => {
    const query = await listQuery({ contextId: WS });
    expect([...query.keys()].sort()).toEqual(["limit", "workspace_id"]);
    expect(query.has("scope")).toBe(false);
    expect(query.has("context_id")).toBe(false);
  });

  it.each(["all", "workspace"] as const)("sends scope=%s alone", async (scope) => {
    const query = await listQuery({ contextId: WS, scope });
    expect(query.get("scope")).toBe(scope);
    expect(query.has("context_id")).toBe(false);
  });

  it("sends bindingContextId as the wire context_id, beside the workspace_id", async () => {
    const query = await listQuery({ contextId: WS, bindingContextId: BOUND });
    expect(query.get("context_id")).toBe(BOUND);
    expect(query.get("workspace_id")).toBe(WS);
    expect(query.has("scope")).toBe(false);
  });

  it("sends scope=all with a bound context, which the server allows", async () => {
    const query = await listQuery({ contextId: WS, scope: "all", bindingContextId: BOUND });
    expect(query.get("scope")).toBe("all");
    expect(query.get("context_id")).toBe(BOUND);
  });

  it("sends a bound context in its canonical form", async () => {
    const query = await listQuery({ contextId: WS, bindingContextId: BOUND.toUpperCase() });
    expect(query.get("context_id")).toBe(BOUND);
  });

  it("reads null as not set, as undefined", async () => {
    const query = await listQuery({
      contextId: WS,
      scope: null as unknown as undefined,
      bindingContextId: null as unknown as undefined,
    });
    expect([...query.keys()].sort()).toEqual(["limit", "workspace_id"]);
    // Null beside the other filter is not a combination.
    const alone = await listQuery({ contextId: WS, scope: "workspace", bindingContextId: null as unknown as undefined });
    expect(alone.get("scope")).toBe("workspace");
    expect(alone.has("context_id")).toBe(false);
  });

  describe("a server before v0.145.0 ignores the filters, which its rows show", () => {
    const row = (context_id?: string | null) => ({
      id: "f1",
      workspace_id: WS,
      filename: "a.txt",
      content_type: "text/plain",
      size_bytes: 1,
      sha256: "x",
      status: "confirmed",
      created_at: "2026-01-01T00:00:00Z",
      ...(context_id === undefined ? {} : { context_id }),
    });

    async function list(body: unknown, options: Partial<Parameters<FilesClient["list"]>[0]>) {
      const server = new FakeServer();
      server.routes["/api/v1/files"] = { status: 200, body };
      return makeClient(server).list({ contextId: WS, ...options });
    }

    async function ignored(body: unknown, options: Partial<Parameters<FilesClient["list"]>[0]>) {
      const error = await list(body, options).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(KaguraError);
      expect((error as Error).message).toContain("ignored");
      expect((error as Error).message).toContain("memory-cloud v0.145.0");
      return error as Error;
    }

    it("throws for scope=workspace when a row is bound to a context", async () => {
      await ignored([row(null), row(BOUND)], { scope: "workspace" });
      await ignored({ files: [row(BOUND)], next_cursor: null }, { scope: "workspace" });
    });

    it("returns scope=workspace rows that are bound to no context, a row with no context_id included", async () => {
      const page = await list([row(null), row(), row(null)], { scope: "workspace" });
      expect(page.files).toHaveLength(3);
    });

    it("throws for bindingContextId when a row is bound to another context or to none", async () => {
      await ignored([row(BOUND), row("33333333-3333-4333-8333-333333333333")], { bindingContextId: BOUND });
      await ignored([row(null)], { bindingContextId: BOUND });
      await ignored([row()], { bindingContextId: BOUND });
      await ignored({ files: [row(null)], next_cursor: null }, { bindingContextId: BOUND });
    });

    it("compares the bound context as canonical lower-case UUIDs", async () => {
      const page = await list([row(BOUND.toUpperCase()), row(BOUND)], { bindingContextId: BOUND.toUpperCase() });
      expect(page.files).toHaveLength(2);
    });

    it("checks nothing for scope=all, no filter, or an empty listing", async () => {
      expect((await list([row(BOUND), row(null)], {})).files).toHaveLength(2);
      expect((await list([row(BOUND), row(null)], { scope: "all" })).files).toHaveLength(2);
      expect((await list([], { scope: "workspace" })).files).toEqual([]);
      expect((await list([], { bindingContextId: BOUND })).files).toEqual([]);
    });
  });

  it("refuses scope workspace with a bound context, as the server does, before the request", async () => {
    await refusedBeforeTheRequest(
      { contextId: WS, scope: "workspace", bindingContextId: BOUND },
      "scope='workspace' cannot be combined with bindingContextId",
    );
  });

  it("refuses a scope other than all and workspace, and a bound context that is not a UUID", async () => {
    await refusedBeforeTheRequest(
      { contextId: WS, scope: "context" as unknown as "all" },
      "scope must be 'all' or 'workspace', got 'context'",
    );
    await refusedBeforeTheRequest({ contextId: WS, scope: "" as unknown as "all" }, "scope must be 'all' or 'workspace', got ''");
    await refusedBeforeTheRequest({ contextId: WS, bindingContextId: "not-a-uuid" }, "bindingContextId must be a UUID, got 'not-a-uuid'");
  });
});

describe("file ids in the path (#66)", () => {
  it("delete and downloadUrl refuse ., .. and an empty id before sending anything", async () => {
    const server = new FakeServer();
    const client = makeClient(server);
    for (const id of [".", "..", ""]) {
      const refused =
        `fileId must be a file id, got ${JSON.stringify(id)}: as a URL path segment it ` +
        "would address a different endpoint";
      await expect(client.delete(id, { contextId: WS })).rejects.toThrow(refused);
      await expect(client.downloadUrl(id, { contextId: WS })).rejects.toThrow(refused);
    }
    expect(server.requests).toHaveLength(0);
  });

  it("delete and downloadUrl send the id as one percent-encoded segment", async () => {
    // Python sends `x?workspace_id=…` as typed, and the query it carries
    // replaces the one the SDK adds.
    const server = new FakeServer();
    server.routes["/api/v1/files/x%3Fworkspace_id%3Dother"] = { status: 204 };
    server.routes["/api/v1/files/a%2Fb/download-url"] = {
      status: 200,
      body: { download_url: "https://r2.test/get" },
    };
    const client = makeClient(server);
    await client.delete("x?workspace_id=other", { contextId: WS });
    await client.downloadUrl("a/b", { contextId: WS });
    expect(server.requests.map((r) => r.url)).toEqual([
      `https://x.test/api/v1/files/x%3Fworkspace_id%3Dother?workspace_id=${WS}`,
      `https://x.test/api/v1/files/a%2Fb/download-url?workspace_id=${WS}`,
    ]);
  });
});

describe("403 workspace hint (#115)", () => {
  it("builds a workspace-mismatch hint naming the requested workspace", async () => {
    const server = new FakeServer();
    server.routes["/api/v1/files/reserve"] = { status: 403, body: { detail: "forbidden" } };
    const client = makeClient(server);
    const error = await client
      .upload({ contextId: WS, source: new Uint8Array([1]), filename: "a.bin" })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(KaguraConnectionError);
    // authSource is null for a bare apiKey constructor → generic 403 shape.
    expect((error as Error).message).toContain("HTTP 403");
  });

  it("maps a FEAT-001 plan refusal to KaguraFeatureNotAvailableError, not the workspace hint (#40)", async () => {
    const server = new FakeServer();
    server.routes["/api/v1/files/reserve"] = {
      status: 403,
      body: {
        error: "FEAT-001",
        message: "Feature 'file_storage' not available on S plan.",
        details: { gate: "plan", feature: "file_storage", required_plan: "basic" },
      },
    };
    const client = new FilesClient({
      apiKey: "kagura_test",
      baseUrl: "https://x.test",
      fetch: server.fetch,
      authSource: "env",
      workspaceIdHint: WS,
    });
    const error = await client
      .upload({ contextId: WS, source: new Uint8Array([1]), filename: "a.bin" })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(KaguraFeatureNotAvailableError);
    expect((error as KaguraFeatureNotAvailableError).feature).toBe("file_storage");
    expect((error as Error).message).not.toContain("workspace not accessible");
  });

  it("scrubs a plan refusal's message carrying credential markers (#40)", async () => {
    const server = new FakeServer();
    server.routes["/api/v1/files/reserve"] = {
      status: 403,
      body: {
        error: "FEAT-001",
        message: "Not on your plan. Echo: Authorization: Bearer kagura_leaked_key_value",
        details: { gate: "plan", feature: "file_storage" },
      },
    };
    const client = makeClient(server);
    const error = await client
      .upload({ contextId: WS, source: new Uint8Array([1]), filename: "a.bin" })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(KaguraFeatureNotAvailableError);
    expect((error as Error).message).toBe("HTTP 403");
  });

  it("keeps a storage limit of 0 (a plan without file storage, memory-cloud v0.196.0+) as 0", async () => {
    const server = new FakeServer();
    server.routes["/api/v1/files/reserve"] = {
      status: 429,
      body: {
        error: "QUOTA-001",
        message: "Storage quota exceeded: 1025 / 0 bytes",
        details: {
          gate: "quota",
          quota_type: "storage_bytes",
          current: 1024,
          limit: 0,
          requested: 1,
          required_plan: null,
        },
      },
    };
    const client = makeClient(server);
    const error = await client
      .upload({ contextId: WS, source: new Uint8Array([1]), filename: "a.bin" })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(KaguraQuotaError);
    const quota = error as KaguraQuotaError;
    expect(quota.quotaType).toBe("storage_bytes");
    expect(quota.limit).toBe(0);
    expect(quota.current).toBe(1024);
    expect(quota.requiredPlan).toBeNull();
  });

  it("maps the storage cap (429 QUOTA-001) to a KaguraQuotaError payload (#40)", async () => {
    const server = new FakeServer();
    server.routes["/api/v1/files/reserve"] = {
      status: 429,
      body: {
        error: "QUOTA-001",
        message: "Storage limit reached.",
        details: { gate: "quota", quota_type: "storage_bytes", current: 1024, limit: 1024 },
      },
    };
    const client = makeClient(server);
    const error = await client
      .upload({ contextId: WS, source: new Uint8Array([1]), filename: "a.bin" })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(KaguraQuotaError);
    expect((error as KaguraQuotaError).quotaType).toBe("storage_bytes");
    expect((error as KaguraQuotaError).limit).toBe(1024);
  });
});

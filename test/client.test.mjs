import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { after, before, test } from "node:test";
import { Nsfw, NsfwCategories, NsfwError } from "nsfwhub";

const payload = { status: "OK", image: { type: "gif", url: "https://example.com/sample.gif" }, extra: true };
const sockets = new Set();
let server;
let endpoint;

before(async () => {
  server = createServer((request, response) => {
    const url = new URL(request.url, "http://localhost");
    switch (url.pathname) {
      case "/nsfw":
        if (
          request.method !== "GET" ||
          request.headers.accept !== "application/json" ||
          url.searchParams.get("ref") !== "test" ||
          url.searchParams.get("type") !== "gif&extra=value" ||
          url.searchParams.has("extra")
        ) {
          response.writeHead(400).end();
          return;
        }
        response.end(JSON.stringify(payload));
        return;
      case "/category":
        response.end(JSON.stringify({
          ...payload,
          image: { ...payload.image, type: url.searchParams.get("type") },
        }));
        return;
      case "/http-error":
        response.writeHead(429).end("Rate limited");
        return;
      case "/api-error":
        response.end(JSON.stringify({ status: "ERROR" }));
        return;
      case "/invalid-json":
        response.end("Bad JSON");
        return;
      case "/invalid-shape":
        response.end(JSON.stringify({ status: "OK", image: { type: "gif" } }));
        return;
      case "/slow-body":
        response.flushHeaders();
        return;
      default:
        response.writeHead(404).end();
    }
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  endpoint = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  return new Promise((resolve) => {
    server.close(resolve);
    for (const socket of sockets) socket.destroy();
  });
});

test("ESM and CommonJS share the client and category methods", () => {
  const commonjs = createRequire(import.meta.url)("nsfwhub");
  assert.equal(commonjs.Nsfw, Nsfw);
  assert.equal(commonjs.NsfwError, NsfwError);
  assert.equal(commonjs.NsfwCategories, NsfwCategories);
  assert.equal(new Set(NsfwCategories).size, NsfwCategories.length);
  assert.equal(Object.isFrozen(NsfwCategories), true);
  assert.equal(Nsfw.categories, NsfwCategories);
  for (const category of Nsfw.categories) {
    assert.equal(typeof Nsfw[category], "function");
  }
  assert.throws(() => new Nsfw(), TypeError);
});

test("keeps the response payload and encodes the category as a single query parameter", async () => {
  const url = new URL(`${endpoint}/nsfw?ref=test&type=stale`);
  const client = Nsfw.create({ endpoint: url });
  assert.deepEqual(await client.fetch("gif&extra=value"), payload);
  assert.equal(url.searchParams.get("type"), "stale");
});

test("category methods send their own category using the configured client", async () => {
  const client = Nsfw.create({ endpoint: endpoint + "/category" });
  const { gif } = client;
  assert.deepEqual(await gif(), payload);
  assert.equal((await client.hentai()).image.type, "hentai");
  assert.deepEqual(await client.fetch("gif"), payload);
});

test("the default category methods forward cancellation options", async () => {
  const signal = AbortSignal.abort(new Error("Cancelled before sending"));
  await assert.rejects(Nsfw.gif({ signal }), { code: "ABORTED", cause: signal.reason });
});

const failures = [
  ["/http-error", "HTTP_ERROR", 429],
  ["/api-error", "API_ERROR", 200],
  ["/invalid-json", "INVALID_RESPONSE", 200],
  ["/invalid-shape", "INVALID_RESPONSE", 200],
];

for (const [path, code, status] of failures) {
  test(`classifies ${path} as ${code}`, async () => {
    const client = Nsfw.create({ endpoint: endpoint + path });
    await assert.rejects(client.fetch("gif"), (error) =>
      error instanceof NsfwError && error.code === code && error.status === status,
    );
  });
}

test("classifies a refused connection as NETWORK_ERROR", async () => {
  const closedServer = createServer();
  await new Promise((resolve) => closedServer.listen(0, "127.0.0.1", resolve));
  const { port } = closedServer.address();
  await new Promise((resolve) => closedServer.close(resolve));

  const client = Nsfw.create({ endpoint: `http://127.0.0.1:${port}/nsfw` });
  await assert.rejects(client.fetch("gif"), { name: "NsfwError", code: "NETWORK_ERROR" });
});

test("applies the timeout while reading the response body", async () => {
  const client = Nsfw.create({ endpoint: endpoint + "/slow-body", timeoutMs: 100 });
  await assert.rejects(client.fetch("gif"), { name: "NsfwError", code: "TIMEOUT" });
});

test("honors caller cancellation and preserves the reason", async () => {
  const client = Nsfw.create({ endpoint: endpoint + "/slow-body" });
  const controller = new AbortController();
  const reason = new Error("Cancelled by caller");
  const pending = client.fetch("gif", { signal: controller.signal });
  controller.abort(reason);

  await assert.rejects(pending, { name: "NsfwError", code: "ABORTED", cause: reason });
  await assert.rejects(client.fetch("gif", { signal: controller.signal }), { code: "ABORTED", cause: reason });
});

test("rejects invalid options and empty categories", async () => {
  assert.throws(() => Nsfw.create({ endpoint: "file:///nsfw" }), TypeError);
  assert.throws(() => Nsfw.create({ timeoutMs: 0 }), RangeError);
  await assert.rejects(Nsfw.fetch(" "), TypeError);
});

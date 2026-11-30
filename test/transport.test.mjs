import assert from "node:assert/strict";
import { createServer as createHttp1Server } from "node:http";
import { createServer as createHttp2Server } from "node:http2";
import { test } from "node:test";
import { Nsfw } from "nsfwhub";

function handleRequest(request, response) {
  const url = new URL(request.url, "http://localhost");

  if (url.pathname === "/redirect") {
    response.writeHead(302, { location: "/nsfw?type=gif" }).end();
    return;
  }

  if (url.pathname === "/slow") {
    response.writeHead(200);
    response.write('{"status":');
    return;
  }

  if (url.pathname === "/rate-limited") {
    response.writeHead(429).end();
    return;
  }

  response.end(JSON.stringify({
    status: "OK",
    image: { type: url.searchParams.get("type"), url: "https://example.com/sample.gif" },
    protocol: request.httpVersion,
  }));
}

for (const [version, createServer] of [["1.1", createHttp1Server], ["2", createHttp2Server]]) {
  test(`HTTP/${version} uses the selected protocol, including per-request overrides`, async (t) => {
    const server = createServer(handleRequest);
    const connections = new Set();
    server.on(version === "2" ? "session" : "connection", (connection) => {
      connections.add(connection);
      connection.once("close", () => connections.delete(connection));
    });
    t.after(() => new Promise((resolve) => {
      server.close(resolve);
      for (const connection of connections) connection.destroy();
    }));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

    const origin = `http://127.0.0.1:${server.address().port}`;
    const client = Nsfw.create({ endpoint: origin + "/nsfw", httpVersion: version });
    const expected = version === "2" ? "2.0" : version;
    const unconfigured = Nsfw.create({ endpoint: origin + "/nsfw" });

    assert.equal((await client.gif()).protocol, expected);
    assert.equal((await unconfigured.fetch("gif", { httpVersion: version })).protocol, expected);
    assert.equal((await unconfigured.gif({ httpVersion: version })).protocol, expected);
    assert.equal((await Nsfw.create({ endpoint: origin + "/redirect", httpVersion: version }).gif()).protocol, expected);
    await assert.rejects(
      Nsfw.create({ endpoint: origin + "/rate-limited", httpVersion: version }).gif(),
      { code: "HTTP_ERROR", status: 429 },
    );
    const slow = Nsfw.create({ endpoint: origin + "/slow", httpVersion: version, timeoutMs: 150 });
    await assert.rejects(slow.gif(), { code: "TIMEOUT" });
    const signal = AbortSignal.timeout(30);
    await assert.rejects(slow.gif({ signal }), (error) => error.code === "ABORTED" && error.cause === signal.reason);

    const wrongVersion = version === "2" ? "1.1" : "2";
    await assert.rejects(unconfigured.gif({ httpVersion: wrongVersion }), { code: "NETWORK_ERROR" });
  });
}

test("rejects invalid HTTP versions", async () => {
  assert.throws(() => Nsfw.create({ httpVersion: "3" }), TypeError);
  await assert.rejects(Nsfw.gif({ httpVersion: "3" }), TypeError);
});

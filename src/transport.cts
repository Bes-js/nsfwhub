import { get as getHttp } from "node:http";
import { get as getHttps } from "node:https";
import type { Readable } from "node:stream";

/**
 * Transport selection. `"auto"` uses the runtime's built-in fetch, `"1.1"` uses HTTP/1.1,
 * and `"2"` requires HTTP/2, including cleartext HTTP/2 for an `http:` endpoint.
 */
export type HttpVersion = "auto" | "1.1" | "2";

/** Response details shared by the built-in fetch and explicit HTTP transports. */
interface ApiResponse {
  /** HTTP status returned by the server. */
  status: number;
  /** Decoded response body for successful responses. */
  body?: string;
  /** Redirect target returned by an explicit HTTP transport. */
  location?: string;
}

const ACCEPT_JSON = { accept: "application/json" };
/** Explicit transports ask for an uncompressed body because they decode it as UTF-8. */
const EXPLICIT_HEADERS = { ...ACCEPT_JSON, "accept-encoding": "identity" };
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
/** Redirect limit for explicitly selected HTTP versions. */
const MAX_REDIRECTS = 20;

/** Checks whether an HTTP status is in the successful 2xx range. */
export function isSuccess(status: number): boolean {
  return status >= 200 && status < 300;
}

/**
 * Sends a GET request using the selected transport.
 * @param url - Endpoint URL with the category query parameter.
 * @param version - HTTP version to use for the initial request and any redirects.
 * @param signal - Signal shared across the request, redirects, and response body.
 * @returns The HTTP status and decoded body when the response succeeds.
 */
export async function request(url: URL, version: HttpVersion, signal: AbortSignal): Promise<ApiResponse> {
  if (version === "auto") {
    const response = await fetch(url, { headers: ACCEPT_JSON, signal });
    if (response.ok) {
      return { status: response.status, body: await response.text() };
    }

    void response.body?.cancel().catch(() => {});
    return { status: response.status };
  }

  for (let redirects = 0; ; redirects++) {
    signal.throwIfAborted();
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
      throw new TypeError("Request URLs must use HTTP or HTTPS without embedded credentials.");
    }

    const response = await (version === "2" ? requestHttp2(url, signal) : requestHttp1(url, signal));
    if (!REDIRECT_STATUSES.has(response.status) || response.location === undefined) {
      return response;
    }
    if (redirects === MAX_REDIRECTS) {
      throw new Error("Too many HTTP redirects.");
    }
    url = new URL(response.location, url);
  }
}

/** Sends a GET request over HTTP/1.1 and verifies the response protocol. */
function requestHttp1(url: URL, signal: AbortSignal): Promise<ApiResponse> {
  const get = url.protocol === "https:" ? getHttps : getHttp;

  return new Promise((resolve, reject) => {
    const request = get(url, { headers: EXPLICIT_HEADERS, signal }, (response) => {
      if (response.httpVersion !== "1.1") {
        response.destroy();
        reject(new Error(`Expected HTTP/1.1, received HTTP/${response.httpVersion}.`));
        return;
      }

      collect(response, response.statusCode ?? 0, response.headers.location).then(resolve, reject);
    });
    request.once("error", reject);
  });
}

/** Sends a GET request on an HTTP/2 session scoped to this request. */
async function requestHttp2(url: URL, signal: AbortSignal): Promise<ApiResponse> {
  const { connect } = await import("node:http2");
  signal.throwIfAborted();
  const session = connect(url.origin);
  const abort = () => session.destroy();
  signal.addEventListener("abort", abort, { once: true });

  try {
    return await new Promise((resolve, reject) => {
      session.on("error", reject);
      session.once("close", () => reject(new Error("The HTTP/2 session closed before the response completed.")));

      const stream = session.request(
        { ...EXPLICIT_HEADERS, ":method": "GET", ":path": url.pathname + url.search },
        { endStream: true },
      );
      stream.on("error", reject);
      stream.once("response", (headers) => {
        collect(stream, headers[":status"] ?? 0, headers.location).then(resolve, reject);
      });
    });
  } finally {
    signal.removeEventListener("abort", abort);
    session.destroy();
  }
}

/**
 * Reads a successful response as UTF-8 and discards the body of other responses.
 * @param stream - Response stream from the selected explicit transport.
 * @param status - HTTP status returned by the server.
 * @param location - Redirect target, if present.
 */
async function collect(stream: Readable, status: number, location?: string): Promise<ApiResponse> {
  if (!isSuccess(status)) {
    stream.destroy();
    return { status, location };
  }

  stream.setEncoding("utf8");
  const chunks: string[] = [];
  for await (const chunk of stream) {
    chunks.push(chunk);
  }
  return { status, body: chunks.join("") };
}

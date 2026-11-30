import { isSuccess, request, type HttpVersion } from "./transport.cjs";

export type { HttpVersion } from "./transport.cjs";

const DEFAULT_ENDPOINT = "https://nsfwhub.onrender.com/nsfw";
const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_TIMEOUT_MS = 2_147_483_647;

/**
 * Category identifiers recognized by the client.
 * Each identifier also names a method on {@link Nsfw}. Availability is determined by the upstream API.
 */
export const NsfwCategories = Object.freeze([
  "anal", "ass", "bdsm", "black", "blowjub", "boobs", "bottomless",
  "collared", "cum", "cumsluts", "dick", "dom", "dp", "easter", "extreme",
  "feet", "finger", "fuck", "futa", "gay", "gif", "group", "hentai",
  "kiss", "lesbian", "lick", "pegged", "phgif", "puffies", "pussy", "real",
  "sixtynine", "suck", "tattoo", "tiny", "toys", "xmas",
] as const);

/** Category identifier accepted by `Nsfw.fetch()`. */
export type NsfwCategory = (typeof NsfwCategories)[number];

/** Image or GIF metadata returned by the API. */
export interface NsfwImage {
  /** Media type reported by the upstream API. */
  type: string;
  /** URL of the image or GIF. */
  url: string;
}

/**
 * Successful API payload. The client also preserves any additional fields returned by the server.
 */
export interface NsfwResponse {
  /** Status string reported by the API. */
  status: string;
  /** Metadata for the media returned for the requested category. */
  image: NsfwImage;
}

/** Default request settings for a client created with `Nsfw.create()`. */
export interface NsfwOptions {
  /**
   * Full HTTP or HTTPS URL of the category lookup endpoint.
   * @defaultValue `"https://nsfwhub.onrender.com/nsfw"`
   */
  endpoint?: string | URL;
  /**
   * Deadline in milliseconds for the request, including redirects and the response body.
   * Must be an integer from 1 to 2,147,483,647.
   * @defaultValue `15000`
   */
  timeoutMs?: number;
  /**
   * Default HTTP version for this client. A request can override it.
   * @defaultValue `"auto"`
   */
  httpVersion?: HttpVersion;
}

/** Overrides for an individual request, including direct category methods. */
export interface FetchOptions {
  /** Signal used to cancel the request and response body. */
  signal?: AbortSignal;
  /** Overrides the HTTP version for this request. */
  httpVersion?: HttpVersion;
}

/**
 * Machine-readable request failure codes.
 * - `ABORTED`: the caller cancelled the request.
 * - `API_ERROR`: the API returned `status: "ERROR"`.
 * - `HTTP_ERROR`: the endpoint returned a non-success HTTP status.
 * - `INVALID_RESPONSE`: the body was malformed JSON or lacked required fields.
 * - `NETWORK_ERROR`: the connection, selected protocol, or response stream failed.
 * - `TIMEOUT`: the request exceeded the configured deadline.
 */
export type NsfwErrorCode =
  | "ABORTED"
  | "API_ERROR"
  | "HTTP_ERROR"
  | "INVALID_RESPONSE"
  | "NETWORK_ERROR"
  | "TIMEOUT";

/** Error used to reject failed requests. Inspect {@link NsfwError.code} to handle specific failures. */
export class NsfwError extends Error {
  /** The reason the request failed. */
  readonly code: NsfwErrorCode;
  /** HTTP status when the failure can be tied to a response. */
  readonly status?: number;

  /**
   * Creates a request error.
   * @param code - Machine-readable reason for the failure.
   * @param message - Human-readable description of the failure.
   * @param options - HTTP status and original error or cancellation reason, if available.
   */
  constructor(
    code: NsfwErrorCode,
    message: string,
    options?: ErrorOptions & { status?: number },
  ) {
    super(message, options);
    this.name = "NsfwError";
    this.code = code;
    this.status = options?.status;
  }
}

/** Validates client settings and runs category requests through the selected transport. */
class NsfwClient {
  readonly #endpoint: URL;
  readonly #timeoutMs: number;
  readonly #httpVersion: HttpVersion;

  /**
   * @param options - Endpoint, timeout, and default HTTP version.
   * @throws {TypeError} If the endpoint or HTTP version is invalid.
   * @throws {RangeError} If the timeout falls outside the supported range.
   */
  constructor({
    endpoint = DEFAULT_ENDPOINT,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    httpVersion = "auto",
  }: NsfwOptions = {}) {
    this.#endpoint = new URL(endpoint);
    if (this.#endpoint.protocol !== "https:" && this.#endpoint.protocol !== "http:") {
      throw new TypeError("The NSFW API endpoint must use HTTP or HTTPS.");
    }

    if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS) {
      throw new RangeError(`timeoutMs must be an integer between 1 and ${MAX_TIMEOUT_MS}.`);
    }
    this.#timeoutMs = timeoutMs;
    this.#httpVersion = validateHttpVersion(httpVersion);
  }

  /**
   * Requests a category and validates the upstream response.
   * @param type - Category sent as the `type` query parameter.
   * @param options - Cancellation signal and HTTP version override.
   * @returns A promise for the validated API payload.
   * @throws {NsfwError} If the request fails, is cancelled, or produces an invalid response.
   * @throws {TypeError} If the category is empty or the HTTP version is invalid.
   */
  async fetch(
    type: NsfwCategory,
    { signal, httpVersion = this.#httpVersion }: FetchOptions = {},
  ): Promise<NsfwResponse> {
    if (typeof type !== "string" || type.trim() === "") {
      throw new TypeError("The NSFW category must be a non-empty string.");
    }

    const version = validateHttpVersion(httpVersion);
    const url = new URL(this.#endpoint);
    url.searchParams.set("type", type);

    const timeout = AbortSignal.timeout(this.#timeoutMs);
    const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;

    try {
      requestSignal.throwIfAborted();
      const { status, body } = await request(url, version, requestSignal);

      if (!isSuccess(status)) {
        throw new NsfwError("HTTP_ERROR", `The NSFW API returned HTTP ${status}.`, { status });
      }

      return readResponse(body ?? "", status);
    } catch (cause) {
      if (requestSignal.aborted) {
        // The combined signal retains the reason from whichever signal aborted first.
        if (timeout.aborted && requestSignal.reason === timeout.reason) {
          throw new NsfwError("TIMEOUT", `The NSFW API request exceeded ${this.#timeoutMs} ms.`, { cause });
        }
        throw new NsfwError("ABORTED", "The NSFW API request was aborted.", { cause: requestSignal.reason });
      }

      if (cause instanceof NsfwError) {
        throw cause;
      }

      throw new NsfwError("NETWORK_ERROR", "The NSFW API request failed.", { cause });
    }
  }
}

/** Callable signature shared by the category methods. */
interface CategoryMethod {
  /**
   * Requests media for the category named by the method.
   * @param options - Cancellation signal and HTTP version override.
   * @returns A promise for the successful API payload.
   * @throws {NsfwError} If the request fails, is cancelled, or produces an invalid response.
   */
  (options?: FetchOptions): Promise<NsfwResponse>;
}

/** Category methods generated from the package's category list. */
type CategoryMethods = Readonly<Record<NsfwCategory, CategoryMethod>>;

/** Client returned by `Nsfw.create()` and shared by the package entry points. */
type Client = Readonly<CategoryMethods & {
  /** Read-only list of category identifiers and matching method names. */
  categories: typeof NsfwCategories;
  /**
   * Requests a category chosen at runtime.
   * @param type - Category to request.
   * @param options - Cancellation signal and HTTP version override.
   * @returns A promise for the successful API payload.
   * @throws {NsfwError} If the request fails, is cancelled, or produces an invalid response.
   */
  fetch: (type: NsfwCategory, options?: FetchOptions) => Promise<NsfwResponse>;
}>;

/**
 * Creates a client with its own endpoint, timeout, and default HTTP version.
 * @param options - Defaults for requests made through the new client.
 * @returns A client with the same category methods and `fetch()` API as {@link Nsfw}.
 * @throws {TypeError} If the endpoint or HTTP version is invalid.
 * @throws {RangeError} If the timeout falls outside the supported range.
 */
function createClient(options?: NsfwOptions): Client {
  const client = new NsfwClient(options);
  const categoryMethods = Object.fromEntries(
    NsfwCategories.map((category) => [
      category,
      (options?: FetchOptions) => client.fetch(category, options),
    ]),
  ) as Record<NsfwCategory, CategoryMethod>;

  return Object.freeze({
    ...categoryMethods,
    categories: NsfwCategories,
    fetch: client.fetch.bind(client),
  });
}

/**
 * Default NSFW Hub client. Call a category method directly or use `fetch()` for a category variable.
 * @example
 * ```ts
 * import { Nsfw } from "nsfwhub";
 *
 * const { image } = await Nsfw.gif();
 * console.log(image.url);
 * ```
 */
export const Nsfw: Client & {
  /** Creates a client with independent request defaults. */
  readonly create: typeof createClient;
} = Object.freeze({
  ...createClient(),
  create: createClient,
});

/**
 * Checks the protocol option at runtime for calls from JavaScript.
 * @throws {TypeError} If the value is outside the supported protocol options.
 */
function validateHttpVersion(value: HttpVersion): HttpVersion {
  if (value !== "auto" && value !== "1.1" && value !== "2") {
    throw new TypeError('httpVersion must be "auto", "1.1", or "2".');
  }
  return value;
}

/**
 * Parses JSON and checks the fields required by the public response type.
 * @param body - Decoded response body.
 * @param httpStatus - HTTP status attached to response errors.
 * @throws {NsfwError} If the API reports an error or the body has an invalid format.
 */
function readResponse(body: string, httpStatus: number): NsfwResponse {
  let data: unknown;
  try {
    data = JSON.parse(body.replace(/^\uFEFF/, ""));
  } catch (cause) {
    throw new NsfwError("INVALID_RESPONSE", "The NSFW API returned invalid JSON.", {
      cause,
      status: httpStatus,
    });
  }

  if (isRecord(data)) {
    const { status, image } = data;
    if (status === "ERROR") {
      throw new NsfwError("API_ERROR", "The NSFW API could not serve the requested category.", {
        status: httpStatus,
      });
    }
    if (typeof status === "string" && isNsfwImage(image)) {
      return { ...data, status, image };
    }
  }

  throw new NsfwError("INVALID_RESPONSE", "The NSFW API response is missing image data.", {
    status: httpStatus,
  });
}

/** Narrows a decoded JSON value before accessing its fields. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Checks that image metadata contains the two string fields required by the public API. */
function isNsfwImage(value: unknown): value is NsfwImage {
  return isRecord(value) && typeof value.type === "string" && typeof value.url === "string";
}

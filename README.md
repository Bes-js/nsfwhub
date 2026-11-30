<p align="center">
  <img src="./nsfwhub-logo.png" width="420" alt="NSFW Hub">
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/nsfwhub"><img src="https://img.shields.io/npm/v/nsfwhub?logo=npm&amp;label=npm" alt="npm version"></a>
  <a href="https://www.npmjs.com/package/nsfwhub"><img src="https://img.shields.io/npm/dm/nsfwhub" alt="Monthly npm downloads"></a>
  <a href="#install"><img src="https://img.shields.io/badge/Node.js-20.19%2B-339933?logo=nodedotjs&amp;logoColor=white" alt="Node.js 20.19 or later"></a>
  <a href="#typescript"><img src="https://img.shields.io/badge/TypeScript-included-3178C6?logo=typescript&amp;logoColor=white" alt="TypeScript declarations included"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0-blue" alt="GPL 3.0 license"></a>
</p>

<p align="center">
  A dependency-free JavaScript and TypeScript client for the NSFW Hub image and GIF API.
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#api">API</a> ·
  <a href="#categories">Categories</a>
</p>

The upstream API serves explicit adult content.

## Install

```sh
npm install nsfwhub
pnpm add nsfwhub
yarn add nsfwhub
bun add nsfwhub
```

Use one of the commands above with Node.js 20.19+ or Bun 1.1.29+. Deno 2 uses an `npm:` import. The examples on this branch target `0.1.0`.

## Quick start

```js
import { Nsfw } from "nsfwhub";

const { image } = await Nsfw.gif();
console.log(image.url);
```

This example works in JavaScript ES modules and TypeScript.

<details>
<summary>CommonJS</summary>

```js
const { Nsfw } = require("nsfwhub");

Nsfw.gif()
  .then(({ image }) => console.log(image.url))
  .catch((error) => console.error(error.message));
```

</details>

<details>
<summary>Deno</summary>

```ts
import { Nsfw } from "npm:nsfwhub";

const { image } = await Nsfw.gif();
console.log(image.url);
```

Run it with `deno run --allow-net=nsfwhub.onrender.com example.ts`.

</details>

## API

| Call | Use |
| --- | --- |
| `Nsfw.gif(options?)` | Request a known category by method name. |
| `Nsfw.fetch(category, options?)` | Request a category selected at runtime. |
| `Nsfw.create(options?)` | Create a client with its own request defaults. |
| `Nsfw.categories` | List the category names and matching methods. |

### TypeScript

The package includes declarations and editor documentation for its category methods, options, responses, and errors.

```ts
import { Nsfw, type NsfwCategory, type NsfwResponse } from "nsfwhub";

const category: NsfwCategory = "gif";
const result: NsfwResponse = await Nsfw.fetch(category);

console.log(result.status, result.image.type, result.image.url);
```

Category methods and `fetch()` return the same API payload. The package also exports `NsfwOptions`, `FetchOptions`, `HttpVersion`, `NsfwImage`, and `NsfwErrorCode`.

### Client settings

```js
const client = Nsfw.create({ timeoutMs: 5_000, httpVersion: "2" });

const { image } = await client.gif();
```

| Option | Default | Description |
| --- | --- | --- |
| `endpoint` | `https://nsfwhub.onrender.com/nsfw` | Full HTTP or HTTPS endpoint as a string or `URL`. |
| `timeoutMs` | `15000` | Deadline for the request, redirects, and response body in milliseconds. |
| `httpVersion` | `"auto"` | Default HTTP transport for this client. |

### Per-request options

Pass an `AbortSignal` to cancel a request, or set `httpVersion` to override the client's default.

```js
const controller = new AbortController();
const request = Nsfw.gif({
  httpVersion: "1.1",
  signal: controller.signal,
});

// Call controller.abort() to cancel the request.
const { image } = await request;
```

| HTTP version | Behavior |
| --- | --- |
| `"auto"` | Uses the runtime's built-in `fetch`. |
| `"1.1"` | Uses HTTP/1.1 over HTTP or HTTPS. |
| `"2"` | Requires HTTP/2. Uses ALPN over HTTPS or cleartext HTTP/2 (h2c) over HTTP. |

If the server cannot use the selected protocol, the request rejects with `NETWORK_ERROR`. [Node.js HTTP/2 documentation](https://nodejs.org/api/http2.html)

### Errors

Request failures reject with `NsfwError`. Use `error.code` to handle specific failures and `error.status` to read the HTTP status when available.

| Code | Meaning |
| --- | --- |
| `HTTP_ERROR` | The server returned a non-2xx status, such as 429 for rate limiting. |
| `API_ERROR` | The upstream API returned `status: "ERROR"`. |
| `INVALID_RESPONSE` | The response was malformed JSON or lacked required fields. |
| `NETWORK_ERROR` | The connection, protocol negotiation, or response stream failed. |
| `TIMEOUT` | The request exceeded `timeoutMs`. |
| `ABORTED` | The caller cancelled the request. |

```ts
import { Nsfw, NsfwError } from "nsfwhub";

try {
  const { image } = await Nsfw.gif();
  console.log(image.url);
} catch (error) {
  if (error instanceof NsfwError && error.status === 429) {
    console.error("The NSFW Hub API rate limit was reached.");
  } else {
    throw error;
  }
}
```

## Categories

Read `Nsfw.categories` or import `NsfwCategories` for the full list. Each name is also a callable method on `Nsfw`.

<details>
<summary>View all categories</summary>

`anal`, `ass`, `bdsm`, `black`, `blowjub`, `boobs`, `bottomless`, `collared`, `cum`, `cumsluts`, `dick`, `dom`, `dp`, `easter`, `extreme`, `feet`, `finger`, `fuck`, `futa`, `gay`, `gif`, `group`, `hentai`, `kiss`, `lesbian`, `lick`, `pegged`, `phgif`, `puffies`, `pussy`, `real`, `sixtynine`, `suck`, `tattoo`, `tiny`, `toys`, `xmas`.

</details>

Availability depends on the upstream API. The client retains category names from earlier releases, including `blowjub`, which the live API may reject.

## Upgrading from 0.0.2

Import `Nsfw` and replace `new NSFW().fetch(category)` with `Nsfw.fetch(category)` or a category method such as `Nsfw.gif()`. Catch rejected promises to handle request failures. The successful response still includes `data.image.url`.

## License

[GNU General Public License v3.0](LICENSE)

## Community

Maintained by [Bes-js](https://github.com/Bes-js). Find the source on [GitHub](https://github.com/Bes-js/nsfwhub) or report bugs and request features in [Issues](https://github.com/Bes-js/nsfwhub/issues).

[![Join Luppux on Discord](https://api.weblutions.com/discord/invite/luppux/)](https://discord.gg/luppux)

[Join the Luppux Discord](https://discord.gg/luppux)

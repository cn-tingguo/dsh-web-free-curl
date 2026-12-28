# dsh-web-free-curl

Free `ctx.web` search and fetch providers backed by local `curl`: Bing RSS search with HTML fallback, and HTML/text fetch with charset decoding. No paid Search API quota is used when `dsh-web` selects `bing-curl` / `curl-http`.

## What it does

- `bing-curl` search: requests Bing's `format=rss` XML endpoint first, falls back to HTML `b_algo` parsing, decodes `bing.com/ck/a` redirect links, strips ad/tracking duplicates, and flags anti-bot challenge pages with a coded error.
- `curl-http` fetch: follows redirects up to a limit, decodes UTF-8 / GBK / GB18030 via header, BOM, or HTML meta, returns `kind: "html"` or `"text"` (JSON is passed through untouched), passes non-2xx status codes through as results, and strips scripts/styles only for HTML.
- Transport safety: shared per-call timeout budget, process-level abort kill, `--max-filesize` plus stream cap (status still preserved on truncation), and machine-routable `WebProviderError` codes (`WEB_FETCH_TIMEOUT`, `WEB_FETCH_TOO_LARGE`, `WEB_ABORTED`, `WEB_UNSUPPORTED_CONTENT_TYPE`, ...).
- Routing: foreign hosts go through `proxyUrl` first and fall back to direct; loopback / RFC1918 / `.local` and common mainland Chinese domains connect directly.

## Configuration

```yaml
- id: web-free-curl
  name: dsh-web-free-curl
  config:
    searchProviderId: bing-curl
    fetchProviderId: curl-http
    proxyUrl: http://127.0.0.1:6152
    timeoutMs: 20000
    maxResponseBytes: 5000000
    maxBodyChars: 100000
    maxRedirects: 5
    useProxy: true
    searchBaseUrl: https://www.bing.com
- id: web
  name: "@deepseek-ai/dsh-web"
  config:
    searchProvider: bing-curl
    fetchProvider: curl-http
```

`proxyUrl` may be empty to force direct connections. Set `useProxy: false` to disable proxy routing without removing the URL.

## Install from GitHub

Compiled `lib/` is committed, so installing from the repository needs no build step:

```bash
# In a DSH profile directory (or via the Plugins UI with the repo URL)
dsh plugin --profile desktop add github:cn-tingguo/dsh-web-free-curl
```

Or in the DSH desktop app: **Plugins** → **Add plugin** → paste `https://github.com/cn-tingguo/dsh-web-free-curl`.

## Releases and versioning

Releases are tagged on GitHub with a changelog entry ([CHANGELOG.md](./CHANGELOG.md)).
Versions follow SemVer: breaking changes bump MAJOR, features MINOR, fixes PATCH.

DSH git-installed bundles update to a commit pinned spec; the GitHub Release and tag mark
which commit is the published version, so install or update with:

```bash
dsh plugin --profile desktop add github:cn-tingguo/dsh-web-free-curl#v0.2.0
```

### Cutting a new release

1. Update `version` in `package.json` and add a `CHANGELOG.md` section.
2. Run `pnpm verify` (typecheck + tests + build) and commit **including `lib/`**.
3. Tag and push: `git tag -a vX.Y.Z -m "vX.Y.Z: ..." && git push origin main vX.Y.Z`.
4. Create the GitHub Release: `gh release create vX.Y.Z --title vX.Y.Z --notes-file -`.
5. Optionally install or update with `github:cn-tingguo/dsh-web-free-curl#vX.Y.Z`.

## Development



```bash
pnpm install
pnpm verify
```

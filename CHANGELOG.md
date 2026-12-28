# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.0] - 2026-12-28

### Added

- RSS-first Bing search (`format=rss`) with HTML `b_algo` fallback and anti-bot challenge detection.
- Typed `WebProviderError` codes (`WEB_FETCH_TIMEOUT`, `WEB_FETCH_TOO_LARGE`, `WEB_ABORTED`, `WEB_UNSUPPORTED_CONTENT_TYPE`, ...).
- Shared timeout budget, process-level abort kill, stream size caps that keep the real HTTP status, and redirect control.
- Charset decoding via BOM / Content-Type / HTML meta / XML declaration (GBK, GB18030, UTF-16, ...).
- Proxy routing: foreign hosts via local proxy with direct fallback; loopback, private ranges, `.local` and common Chinese domains direct.
- Configurable `timeoutMs`, `maxResponseBytes`, `maxBodyChars`, `maxRedirects`, `useProxy`, `searchBaseUrl`, `proxyUrl`.
- Local HTTP integration tests and parser/encoding unit tests (39 tests).

### Changed

- Non-2xx responses are returned as fetch results instead of being reported as 200.
- JSON and other non-HTML bodies are passed through without HTML stripping.
- `@deepseek-ai/schemastery` moved to runtime `dependencies`; compiled `lib/` is committed so GitHub installs need no build step.

### Fixed

- Domestic brand domains with subdomains (e.g. `www.baidu.com`) now match the direct-routing rule.
- Oversized responses no longer lose their HTTP status metadata when the body is truncated.

## [0.1.0] - 2026-12-28

### Added

- Initial free curl-backed `bing-curl` search and `curl-http` fetch providers for DSH `ctx.web`.

[0.2.0]: https://github.com/cn-tingguo/dsh-web-free-curl/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/cn-tingguo/dsh-web-free-curl/releases/tag/v0.1.0

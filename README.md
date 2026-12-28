# dsh-web-free-curl

Free `ctx.web` search and fetch providers backed by `curl` (Bing HTML search with Surge proxy fallback, and HTML-to-text fetch). No paid Search API quota is used when `dsh-web` selects `bing-curl` / `curl-http`.

## Configuration

```yaml
- id: web-free-curl
  name: dsh-web-free-curl
  config:
    searchProviderId: bing-curl
    fetchProviderId: curl-http
    proxyUrl: http://127.0.0.1:6152
    timeoutMs: 20000
- id: web
  name: "@deepseek-ai/dsh-web"
  config:
    searchProvider: bing-curl
    fetchProvider: curl-http
```

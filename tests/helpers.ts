import http from 'node:http'
import type { AddressInfo } from 'node:net'
import type { WebFetchRequest, WebFetchResult, WebSearchRequest, WebSearchResult } from '@deepseek-ai/dsh-web'

/** Captured provider registration for direct invocation in tests. */
export interface RegisteredProviders {
  search?: { search: (req: WebSearchRequest, signal?: AbortSignal) => Promise<WebSearchResult> }
  fetch?: { fetch: (req: WebFetchRequest, signal?: AbortSignal) => Promise<WebFetchResult> }
}

/** Minimal ctx.web double that records the registered providers. */
export function fakeWebContext(registry: RegisteredProviders): { web: unknown } {
  return {
    web: {
      registerSearchProvider(provider: RegisteredProviders['search']) { registry.search = provider; return () => {} },
      registerFetchProvider(provider: RegisteredProviders['fetch']) { registry.fetch = provider; return () => {} },
    },
  }
}

/** Start a throwaway local HTTP server and return its base URL. */
export async function startServer(handler: http.RequestListener): Promise<{ base: string; close: () => Promise<void> }> {
  const server = http.createServer(handler)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    base: 'http://127.0.0.1:' + port,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

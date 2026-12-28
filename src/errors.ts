/** Failure codes matching DSH web tool vocabulary. */
export type WebProviderErrorCode =
  | 'WEB_ABORTED'
  | 'WEB_INVALID_URL'
  | 'WEB_BLOCKED_URL'
  | 'WEB_UNSUPPORTED_CONTENT_TYPE'
  | 'WEB_FETCH_TOO_LARGE'
  | 'WEB_FETCH_TIMEOUT'
  | 'WEB_FETCH_DNS_FAILED'
  | 'WEB_FETCH_CONNECTION_REFUSED'
  | 'WEB_FETCH_CONNECTION_TIMEOUT'
  | 'WEB_FETCH_CERTIFICATE_INVALID'
  | 'WEB_FETCH_CONNECTION_INTERRUPTED'
  | 'WEB_FETCH_NETWORK_ERROR'
  | 'WEB_FETCH_NETWORK_UNREACHABLE'
  | 'WEB_REDIRECT_BLOCKED'
  | 'WEB_PROVIDER_ERROR'

/** Provider failure that keeps a stable code and a readable detail. */
export class WebProviderError extends Error {
  readonly code: WebProviderErrorCode
  readonly detail: string
  constructor(code: WebProviderErrorCode, detail: string, options?: ErrorOptions) {
    super('[' + code + '] ' + detail, options)
    this.name = 'WebProviderError'
    this.code = code
    this.detail = detail
  }
}

/** Wrap an unknown thrown value as a provider error when needed. */
export function asWebProviderError(error: unknown, fallbackDetail: string): WebProviderError {
  if (error instanceof WebProviderError) return error
  const detail = error instanceof Error ? error.message : String(error)
  return new WebProviderError('WEB_PROVIDER_ERROR', detail || fallbackDetail, { cause: error })
}

/** Render one thrown value as a short message. */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

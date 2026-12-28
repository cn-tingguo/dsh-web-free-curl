/** Provider failure that keeps a stable code and a readable detail. */
export class WebProviderError extends Error {
    code;
    detail;
    constructor(code, detail, options) {
        super('[' + code + '] ' + detail, options);
        this.name = 'WebProviderError';
        this.code = code;
        this.detail = detail;
    }
}
/** Wrap an unknown thrown value as a provider error when needed. */
export function asWebProviderError(error, fallbackDetail) {
    if (error instanceof WebProviderError)
        return error;
    const detail = error instanceof Error ? error.message : String(error);
    return new WebProviderError('WEB_PROVIDER_ERROR', detail || fallbackDetail, { cause: error });
}
/** Render one thrown value as a short message. */
export function messageOf(error) {
    return error instanceof Error ? error.message : String(error);
}

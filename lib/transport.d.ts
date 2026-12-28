/** Configuration shared by every curl invocation. */
export interface TransportOptions {
    timeoutMs: number;
    maxResponseBytes: number;
    maxRedirects: number;
    maxBodyChars: number;
    proxyUrl?: string;
    userAgent?: string;
    /** Set false to force direct connections without a proxy. */
    useProxy?: boolean;
}
/** Metadata parsed from curl's stderr JSON write-out. */
export interface CurlMeta {
    httpCode: number;
    contentType?: string | undefined;
    effectiveUrl: string;
    sizeDownload: number;
    numRedirects: number;
    exitcode: number;
    errormsg?: string | undefined;
}
/** Raw curl outcome before HTTP semantics are applied. */
export interface CurlResponse {
    meta: CurlMeta;
    body: Uint8Array;
    /** True when the body hit maxResponseBytes and was cut short. */
    sizeTruncated: boolean;
    usedProxy: boolean;
}
/** Parse the curl write-out JSON emitted to stderr. */
export declare function parseCurlMeta(stderr: string, fallbackUrl: string): CurlMeta | undefined;
/** Build the curl argv for one GET request. */
export declare function buildCurlArgs(url: string, options: TransportOptions): string[];
/** Run one curl request, rejecting with a coded provider error. */
export declare function runCurl(url: string, options: TransportOptions, signal?: AbortSignal): Promise<CurlResponse>;
/** Reject non-http(s) URLs and credentials before network work. */
export declare function validateUrl(url: string): URL;
/** Hosts that should never be sent through an outbound proxy. */
export declare function isDirectHost(hostname: string): boolean;
/** Common mainland Chinese domains that work better without a proxy. */
export declare function isChineseDomain(hostname: string): boolean;
/** Whether a request should use the configured local proxy. */
export declare function shouldUseProxy(url: string, options: TransportOptions): boolean;
/** Fetch foreign hosts via proxy first, then direct fallback. */
export declare function fetchWithFallback(url: string, options: TransportOptions, signal?: AbortSignal): Promise<CurlResponse>;

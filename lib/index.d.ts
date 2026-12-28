/** DSH web providers backed by local curl: Bing search and page fetch. */
import z from '@deepseek-ai/schemastery';
import type { Context } from '@deepseek-ai/cordis';
export { decodeEntities, htmlToText, looksLikeBingChallenge, parseBingResults, parseBingRss, stripTags, unwrapBingUrl } from './bing.ts';
export declare const name = "web-free-curl";
export declare const inject: string[];
export interface Config {
    searchProviderId?: string;
    fetchProviderId?: string;
    proxyUrl?: string;
    timeoutMs?: number;
    maxResponseBytes?: number;
    maxBodyChars?: number;
    maxRedirects?: number;
    useProxy?: boolean;
    searchBaseUrl?: string;
}
export declare const Config: z<Config>;
/** Register the free curl-backed search and fetch providers. */
export declare function apply(ctx: Context, config: Config): void;

/** Bing result parsing: RSS primary channel and HTML fallback. */
import type { WebSearchSource } from '@deepseek-ai/dsh-web';
/** Decode numeric and common named HTML entities without throwing. */
export declare function decodeEntities(text: string): string;
/** Decode Bing a1 base64 redirect links to the underlying target URL. */
export declare function unwrapBingUrl(url: string): string;
/** Strip markup, decode entities, and collapse whitespace. */
export declare function stripTags(fragment: string): string;
/** Parse Bing RSS items into search sources. */
export declare function parseBingRss(xml: string, limit: number): WebSearchSource[];
/** Parse Bing HTML result blocks into sources. */
export declare function parseBingResults(html: string, limit: number): WebSearchSource[];
/** Heuristic detector for a Bing challenge or consent page. */
export declare function looksLikeBingChallenge(html: string): boolean;
/** Convert HTML into readable plain text while keeping block breaks. */
export declare function htmlToText(raw: string, maxChars: number): {
    text: string;
    truncated: boolean;
};

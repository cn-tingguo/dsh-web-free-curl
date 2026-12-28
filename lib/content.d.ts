/** Text decoding and content-type rules for curl responses. */
export type ContentKind = 'html' | 'text';
/** Lower-cased charset parameter of a Content-Type header. */
export declare function parseCharset(contentType: string | undefined): string | undefined;
/** Normalize common charset labels onto TextDecoder-supported names. */
export declare function normalizeCharset(label: string): string;
/** Lower-cased MIME type with parameters stripped. */
export declare function mimeOf(contentType: string | undefined): string;
/** Charset named by a BOM, when the response carries one. */
export declare function sniffBomCharset(bytes: Uint8Array): string | undefined;
/** Charset declared in an HTML meta tag or XML declaration. */
export declare function sniffDeclaredCharset(bytes: Uint8Array): string | undefined;
/** Decode response bytes using BOM, header charset, or document meta. */
export declare function decodeBytes(bytes: Uint8Array, contentType: string | undefined): string;
/** Heuristic binary detector for responses without a content type. */
export declare function looksBinary(bytes: Uint8Array): boolean;
/** Classify a response as html, text, or unsupported binary. */
export declare function classifyContentKind(contentType: string | undefined, bytes: Uint8Array): ContentKind | undefined;

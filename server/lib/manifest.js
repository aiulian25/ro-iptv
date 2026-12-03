// HLS manifest rewriting for the stream proxy.
//
// Every .m3u8 the proxy serves passes through here: nested playlists, segments and
// AES keys are pointed back at /api/proxy so the browser never talks to the origin
// directly. Extracted from index.js so the hot path of every HLS stream is testable.

// Query suffix that carries the same UA/Referer onto rewritten manifest URLs so
// nested playlists, keys and segments are fetched with the same headers.
export function proxyExtra(ua, ref) {
  return (ua ? `&ua=${encodeURIComponent(ua)}` : '') + (ref ? `&ref=${encodeURIComponent(ref)}` : '');
}

export function rewriteManifest(text, manifestUrl, extra = '', maxBytes = Infinity) {
  const base = new URL(manifestUrl);
  // Relative proxy URL: the browser resolves it against the manifest's own URL,
  // so it inherits the page scheme (https) — no mixed content behind a TLS proxy,
  // and no dependency on req.protocol (which is http inside the container).
  // `extra` re-attaches the UA/Referer so segments inherit the same headers.
  const proxyBase = `/api/proxy?url=`;
  // A URL that cannot be resolved (e.g. "http://") must cost one segment, not the
  // whole stream, so it yields null and each caller decides what to keep.
  const proxied = (value) => {
    try {
      return proxyBase + encodeURIComponent(new URL(value, base).toString()) + extra;
    } catch {
      return null;
    }
  };
  let bytes = 0;
  return text
    .split('\n')
    .map((line) => {
      const budget = (value) => {
        bytes += Buffer.byteLength(value) + 1;
        if (bytes > maxBytes) throw new Error('Rewritten manifest too large');
        return value;
      };
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) {
        // Rewrite URI="..." inside tags (keys, media, etc.). An unresolvable one is left
        // as it is: dropping the tag would change how the segments after it decode.
        let lineBytes = Buffer.byteLength(line);
        return budget(line.replace(/URI="([^"]+)"/g, (full, uri) => {
          const target = proxied(uri);
          if (!target) return full;
          const replacement = `URI="${target}"`;
          lineBytes += Buffer.byteLength(replacement) - Buffer.byteLength(full);
          if (bytes + lineBytes + 1 > maxBytes) throw new Error('Rewritten manifest too large');
          return replacement;
        }));
      }
      // An unresolvable segment is dropped; players ignore the blank line left behind.
      return budget(proxied(trimmed) ?? '');
    })
    .join('\n');
}

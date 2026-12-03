// The strict-mode recording relay (server/lib/recording-input.js).
//
// The relay skips segments at or below the highest media sequence it has written.
// When a provider's encoder restarts, #EXT-X-MEDIA-SEQUENCE drops back toward 0 and
// every new segment fell below that mark: the recording silently stopped growing and
// was then filed as completed (with ENDLIST) or as a stalled input (without).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { PassThrough } from 'node:stream';
import { createCipheriv } from 'node:crypto';
import { relayRecording } from '../lib/recording-input.js';

const RELAY_TIMEOUT_MS = 10000;

async function serve(t, handler) {
  const server = http.createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${server.address().port}/live.m3u8`;
}

// Serve one playlist per request (the last one repeats); every segment's body is its name.
function startOrigin(t, playlists) {
  let requests = 0;
  return serve(t, (req, res) => {
    if (req.url !== '/live.m3u8') return res.end(`[${req.url.slice(1)}]`);
    res.setHeader('content-type', 'application/vnd.apple.mpegurl');
    res.end(playlists[Math.min(requests++, playlists.length - 1)]);
  });
}

function playlist(sequence, segments, { ended = false, tags = '' } = {}) {
  const body = segments.map((name) => `#EXTINF:1,\n${name}\n`).join('');
  return `#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXT-X-MEDIA-SEQUENCE:${sequence}\n${tags}${body}${ended ? '#EXT-X-ENDLIST\n' : ''}`;
}

async function record(url) {
  const output = new PassThrough();
  const chunks = [];
  output.on('data', (chunk) => chunks.push(chunk));
  await relayRecording(url, output, { signal: AbortSignal.timeout(RELAY_TIMEOUT_MS) });
  return Buffer.concat(chunks).toString();
}

test('an encoder restart that resets the media sequence keeps recording the new timeline', async (t) => {
  const url = await startOrigin(t, [
    playlist(100, ['a', 'b', 'c']),
    playlist(0, ['d', 'e', 'f'], { ended: true }),
  ]);
  assert.equal(await record(url), '[a][b][c][d][e][f]');
});

test('after a restart, reloads of the new timeline are deduplicated as before', async (t) => {
  const url = await startOrigin(t, [
    playlist(100, ['a', 'b', 'c']),
    playlist(0, ['d', 'e']),
    playlist(1, ['e', 'f'], { ended: true }),
  ]);
  assert.equal(await record(url), '[a][b][c][d][e][f]');
});

// A lagging CDN edge can serve an older copy of the same timeline. It goes backwards
// too, but still overlaps what was written; treating it as a restart duplicates media.
test('a stale playlist copy one segment behind is not mistaken for a restart', async (t) => {
  const url = await startOrigin(t, [
    playlist(100, ['a', 'b', 'c']),
    playlist(99, ['z', 'a', 'b']),
    playlist(101, ['b', 'c', 'd'], { ended: true }),
  ]);
  assert.equal(await record(url), '[a][b][c][d]');
});

// #EXT-X-DISCONTINUITY-SEQUENCE rises whenever a discontinuity (an ad break, say) slides
// out of the live window, so it is not a restart signal: resetting on it re-records the
// segments still in the window.
test('a discontinuity sequence rising in normal live playback is not mistaken for a restart', async (t) => {
  const url = await startOrigin(t, [
    playlist(100, ['a', 'b', 'c'], { tags: '#EXT-X-DISCONTINUITY-SEQUENCE:4\n' }),
    playlist(101, ['b', 'c', 'd'], { tags: '#EXT-X-DISCONTINUITY-SEQUENCE:5\n', ended: true }),
  ]);
  assert.equal(await record(url), '[a][b][c][d]');
});

// `new URL` throws on a line like "http://"; unguarded, one such line ended the whole
// recording as "input refused or unavailable".
test('a segment line that is not a valid URL costs only that segment', async (t) => {
  const url = await startOrigin(t, [playlist(0, ['a', 'http://', 'b'], { ended: true })]);
  assert.equal(await record(url), '[a][b]');
});

// The key was re-downloaded for every segment: an encrypted two-hour recording asked
// the provider for the same 16 bytes well over a thousand times.
test('a key shared by every segment is fetched once', async (t) => {
  const key = Buffer.alloc(16, 7);
  const segments = ['a', 'b', 'c'];
  let keyRequests = 0;
  const url = await serve(t, (req, res) => {
    if (req.url === '/key') { keyRequests++; return res.end(key); }
    if (req.url === '/live.m3u8') return res.end(playlist(0, segments, { ended: true, tags: '#EXT-X-KEY:METHOD=AES-128,URI="key"\n' }));
    const name = req.url.slice(1);
    const iv = Buffer.alloc(16);
    iv.writeBigUInt64BE(BigInt(segments.indexOf(name)), 8);
    const cipher = createCipheriv('aes-128-cbc', key, iv);
    res.end(Buffer.concat([cipher.update(`[${name}]`), cipher.final()]));
  });
  assert.equal(await record(url), '[a][b][c]');
  assert.equal(keyRequests, 1);
});

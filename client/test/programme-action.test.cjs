const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { buildSync } = require('esbuild');
const client = path.resolve(__dirname, '..');
const code = buildSync({ stdin: { contents: fs.readFileSync(path.join(client, 'src/lib/epg.js'), 'utf8'), resolveDir: path.join(client, 'src/lib') }, bundle: true, write: false, format: 'cjs', platform: 'node', alias: { '@shared': path.resolve(client, '../shared') } }).outputFiles[0].text;
const context = { module: { exports: {} }, exports: {}, require }; vm.runInNewContext(code, context);
const epg = context.module.exports;
const { WATCH_LIVE, WATCH_ARCHIVE, SHOW_DETAILS } = epg.PROGRAMME_ACTION;

const channel = { id: 'c', name: 'Channel', url: 'http://stream.invalid/live', logo: 'logo.png', httpUserAgent: 'Agent', httpReferrer: 'http://referrer.invalid/' };
const archived = { ...channel, catchup: 'default' };
const programme = { title: 'Show', start: '2026-07-01T12:00:00.000Z', stop: '2026-07-01T13:00:00.000Z' };
const at = (iso) => Date.parse(iso);

test('an airing programme is watched live; an upcoming one opens its details', () => {
  assert.equal(epg.programmeAction(channel, programme, at('2026-07-01T12:30:00Z')), WATCH_LIVE);
  assert.equal(epg.programmeAction(channel, programme, at('2026-07-01T11:59:00Z')), SHOW_DETAILS);
});

test('an ended programme replays only from a channel that keeps an archive', () => {
  assert.equal(epg.programmeAction(archived, programme, at('2026-07-01T13:00:00Z')), WATCH_ARCHIVE);
  assert.equal(epg.programmeAction(channel, programme, at('2026-07-01T13:00:00Z')), SHOW_DETAILS);
});

test('an imprecise or open-ended airing is never on now', () => {
  assert.equal(epg.programmeAction(channel, { ...programme, timeUncertain: true }, at('2026-07-01T12:30:00Z')), SHOW_DETAILS);
  assert.equal(epg.programmeAction(archived, { ...programme, stop: null }, at('2026-07-01T12:30:00Z')), SHOW_DETAILS);
});

test('each action is announced for what it does', () => {
  assert.equal(epg.programmeActionLabel(WATCH_LIVE, channel, programme), 'Watch Channel live: Show');
  assert.equal(epg.programmeActionLabel(WATCH_ARCHIVE, channel, programme), 'Play Show from the archive');
  assert.equal(epg.programmeActionLabel(SHOW_DETAILS, channel, programme), 'Details: Show on Channel');
});

test('a recording request pads the airing on both sides and carries the stream headers', () => {
  const request = epg.recordingRequest(channel, programme, { before: 2, after: 10 });
  assert.deepEqual({ ...request }, {
    channelId: 'c', channelName: 'Channel', channelLogo: 'logo.png', url: 'http://stream.invalid/live', title: 'Show',
    httpUserAgent: 'Agent', httpReferrer: 'http://referrer.invalid/',
    start: '2026-07-01T11:58:00.000Z', end: '2026-07-01T13:10:00.000Z',
  });
});

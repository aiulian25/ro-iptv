import { useGuideTime } from '../hooks/useGuideTime';
import { useProgrammeChoice } from '../hooks/useProgrammeChoice';
import { useState } from 'react';
import { useStore, epgSources } from '../store/useStore';
import {
  programmesForChannel,
  findNowNext,
  progressPct,
  epgIconFor,
  isProgrammeScheduled,
  programmeInWindow,
  canScheduleProgramme,
  fmtProgrammeTime,
  PROGRAMME_ACTION,
  programmeAction,
  programmeActionLabel,
} from '../lib/epg';
import ChannelLogo from './ChannelLogo';
import ProgrammeModal from './ProgrammeModal';
import EpgLinkButton from './EpgLinkButton';
import Icon from './Icon';

const PAGE = 60;

// Scrollable per-channel programme guide with Now/Next + record markers.
export default function EpgGuide({ channels, onSelect }) {
  const at = new Date(useGuideTime());
  const epg = useStore((s) => s.epg);
  const epgLoading = useStore((s) => s.epgLoading);
  const sources = useStore((s) => epgSources(s.settings));
  const recordings = useStore((s) => s.recordings);
  const overrides = useStore((s) => s.settings.epgOverrides || {});
  const [limit, setLimit] = useState(PAGE);
  const { choose, schedule, details } = useProgrammeChoice(onSelect);

  if (!epg) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-on-surface-variant gap-3 text-center px-6">
        <Icon aria-hidden="true" name="calendar_month" className="text-5xl opacity-60" />
        {epgLoading ? (
          <p>Loading guide…</p>
        ) : sources.length ? (
          <>
            <p>No programmes for these channels.</p>
            <p className="text-sm">The guide loaded but none of its channel IDs matched. Check the EPG covers this country.</p>
          </>
        ) : (
          <>
            <p>No EPG loaded.</p>
            <p className="text-sm">Add an XMLTV guide in Settings (e.g. from iptv-org/epg) to see the schedule.</p>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {channels.slice(0, limit).map((c) => {
        const progs = programmesForChannel(epg, c, overrides);
        const { now } = findNowNext(progs, at);
        const upcoming = progs
          .filter((p) => programmeInWindow(p, at.getTime() - 3 * 3600000, Infinity) && (!p.stop || Date.parse(p.stop) > at.getTime()))
          .slice(0, 6);
        return (
          <div key={c.id} className="glass rounded-xl p-3">
            <button type="button" aria-label={`Play ${c.name}`} className="flex items-center gap-3 mb-2 text-left rounded-lg min-h-11" onClick={() => onSelect(c)}>
              <ChannelLogo src={c.logo || epgIconFor(epg, c)} kind={c.kind} className="w-12 h-9" />
              <span className="min-w-0">
                <span className="block font-semibold truncate">{c.name}</span>
                {now && (
                  <span className="block h-1 w-40 max-w-full bg-surface-variant rounded-full overflow-hidden mt-1">
                    <span className="block bg-primary h-full" style={{ width: `${progressPct(now, at)}%` }} />
                  </span>
                )}
              </span>
            </button>
            {upcoming.length ? (
              <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
                {upcoming.map((p, i) => {
                  const isNow = now && p.start === now.start;
                  const isScheduled = isProgrammeScheduled(recordings, c.name, p);
                  const action = programmeAction(c, p, at.getTime());
                  return (
                    <div
                      key={i}
                      className={`shrink-0 relative w-44 rounded-lg border transition-colors hover:border-white/30 ${
                        isNow ? 'border-primary bg-primary/10' : 'border-white/10 bg-white/5'
                      }`}
                    >
                      <button type="button" onClick={() => choose(c, p, at.getTime())} aria-label={programmeActionLabel(action, c, p)} className="block w-full h-full p-2.5 pr-10 text-left rounded-lg">
                        <span className="block font-mono text-[11px] text-on-surface-variant">{fmtProgrammeTime(p)}</span>
                        <span className="block text-sm font-medium mt-1 line-clamp-2">{p.title}</span>
                        {action === PROGRAMME_ACTION.WATCH_LIVE && (
                          <Icon aria-hidden="true" name="play_circle" fill className="absolute bottom-1.5 right-2 text-xl leading-none text-primary" />
                        )}
                      </button>
                      <div className="absolute top-1 right-1">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            schedule(c, p);
                          }}
                          className={`min-w-8 min-h-8 rounded ${isScheduled ? 'text-error' : 'text-on-surface-variant hover:text-error'}`}
                          disabled={!canScheduleProgramme(p)}
                          title={canScheduleProgramme(p) ? 'Schedule recording' : 'Recording unavailable: end time unknown or time imprecise'}
                          aria-label={`Schedule ${p.title}`}
                        >
                          <Icon aria-hidden="true" name="fiber_manual_record" className="text-base" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="flex items-center gap-3 flex-wrap py-2">
                <p className="text-sm text-on-surface-variant">No schedule for this channel.</p>
                <EpgLinkButton channel={c} />
              </div>
            )}
          </div>
        );
      })}
      {limit < channels.length && (
        <button
          onClick={() => setLimit((l) => l + PAGE)}
          className="glass rounded-xl py-3 text-sm text-on-surface-variant hover:text-on-surface hover:bg-white/5 transition-colors"
        >
          Show more ({limit}/{channels.length})
        </button>
      )}
      <ProgrammeModal {...details} />
    </div>
  );
}

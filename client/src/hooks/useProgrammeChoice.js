import { useState } from 'react';
import { useStore } from '../store/useStore';
import { DEFAULT_SETTINGS } from '../lib/privacy';
import { PROGRAMME_ACTION, programmeAction, recordingRequest, canScheduleProgramme } from '../lib/epg';

// Choosing a programme in a guide: watch it when it can be watched, otherwise open its
// details, where the channel can still be tuned or the airing scheduled.
export function useProgrammeChoice(onSelect) {
  const playCatchup = useStore((s) => s.playCatchup);
  const scheduleRecording = useStore((s) => s.scheduleRecording);
  const padding = useStore((s) => s.settings.recordingPadding) || DEFAULT_SETTINGS.recordingPadding;
  const [selected, setSelected] = useState(null);

  const close = () => setSelected(null);
  const schedule = (channel, programme) => {
    if (!canScheduleProgramme(programme)) return;
    scheduleRecording(recordingRequest(channel, programme, padding));
  };
  const actions = {
    [PROGRAMME_ACTION.WATCH_LIVE]: (channel) => onSelect(channel),
    [PROGRAMME_ACTION.WATCH_ARCHIVE]: (channel, programme) => playCatchup(channel, programme),
    [PROGRAMME_ACTION.SHOW_DETAILS]: (channel, programme) => setSelected({ channel, programme }),
  };
  const choose = (channel, programme, atMs) => actions[programmeAction(channel, programme, atMs)](channel, programme);

  const recordable = selected && canScheduleProgramme(selected.programme) && Date.parse(selected.programme.stop) > Date.now();
  const details = {
    programme: selected?.programme,
    channel: selected?.channel,
    onClose: close,
    onPlay: selected ? () => { onSelect(selected.channel); close(); } : undefined,
    onRecord: recordable ? () => { schedule(selected.channel, selected.programme); close(); } : undefined,
  };
  return { choose, schedule, details };
}

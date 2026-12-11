import {digest} from './evaluate.mjs';

function visitRow(visit, state) {
  return {
    id: visit.id, title: visit.title, state,
    start: visit.start ?? visit.proposedStart ?? null,
    end: visit.start == null || visit.durationMinutes == null ? null : visit.start + visit.durationMinutes,
    placeName: visit.place?.name ?? null, address: visit.place?.address ?? null,
    kind: visit.kind ?? null, availability: visit.availability ?? null,
    price: visit.price ?? null, note: visit.note ?? null,
  };
}

export function referenceSnapshot(plan) {
  return {
    days: plan.days.map(day => ({
      date: day.date, zone: day.zone, start: day.start, end: day.end,
      activities: [
        ...day.visits.map(visit => visitRow(visit, 'scheduled')),
        ...day.preliminaryOptions.map(option => visitRow(option, 'preliminary')),
      ],
    })),
    claims: [], protected: [], protectedComplete: false,
  };
}

export function madridReplayStages(rawReport, replay) {
  const original = JSON.parse(rawReport);
  if (original.caseId !== 'MAD22-REFERENCE-01' || original.runId !== replay.runId ||
      replay.caseId !== original.caseId || replay.reportSha256 !== digest(rawReport) ||
      replay.networkExecuted !== false) throw new Error('Replay must match the original Madrid report');
  return {
    stages: {model: referenceSnapshot(original.plan)},
    replayProjection: referenceSnapshot(replay.plan),
    reportSha256: replay.reportSha256,
  };
}

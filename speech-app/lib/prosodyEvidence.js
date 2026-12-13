// Observability of the user's own utterance, never similarity to a model speaker.
export function actualProsodyEvidence({observations = {}, words = [], transcript = ''}) {
  const timed = words.filter(w => (!w.type || w.type === 'word') && String(w.word || '').trim() && Number.isFinite(w.start) && Number.isFinite(w.end) && w.start >= 0 && w.end > w.start);
  const pitch = observations.pitch;
  const intensity = observations.intensityPraat;
  const valid = Boolean(transcript.trim() && timed.length >= 2 && pitch?.status === 'valid' && pitch.f0?.n >= 4 && Number.isFinite(pitch.f0.mean) && intensity?.status === 'valid' && Number.isFinite(intensity.intensity?.mean) && observations.fluency?.status === 'valid');
  return {status:valid ? 'valid' : 'held', basis:'actual_transcript',
    reason:valid ? null : '실제 전사·단어 시각·음높이·강도·쉼의 유효 측정이 함께 필요해요.',
    timedWordCount:timed.length, referenceRequired:false,
    note:'내 발화의 운율을 관찰할 근거예요. 모범 음성 유사도나 말하기 점수가 아니에요.'};
}

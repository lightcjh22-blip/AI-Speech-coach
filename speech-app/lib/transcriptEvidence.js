// ASR is an inspection aid, never a phoneme-accuracy score.
export function transcriptEvidence(take) {
  const timed = (take?.words || []).filter(w => (w.type == null || w.type === 'word') && String(w.word || '').trim() && Number.isFinite(w.start) && Number.isFinite(w.end) && w.end > w.start && w.start >= 0);
  const valid = take?.status !== 'failed' && ['elevenlabs','openai'].includes(take?.sttProvider) && Boolean(take?.transcript?.trim()) && timed.length > 0 && Boolean(take?.alignment);
  return {status:valid?'valid':'held',basis:'transcript_review',timedWordCount:timed.length,
    limitation:'전사에서 다르게 인식된 부분을 녹음으로 확인하는 참고 분석입니다. 음소별 발음 정확도나 명료도 점수가 아닙니다.',
    differences:take?.alignment?.textComparison?.edits || [],
    summary:take?.alignment?.textComparison?.summary || '실제 전사와 녹음을 함께 확인해요.'};
}

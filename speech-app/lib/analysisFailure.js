import { pronunciationFailureCode } from './pronunciationStatus.js';

const MESSAGES = {
  audio: '서버에서 녹음 파일을 분석용 음성으로 변환하지 못했습니다.',
  stt: '서버의 음성 인식 서비스에서 실제 녹음의 전사 결과를 받지 못했습니다.',
  acoustics: '서버의 음향 분석을 완료하지 못했습니다.',
  etri_authentication: '서버에 등록된 ETRI 인증 정보가 발음평가 서비스에서 승인되지 않았습니다.',
  etri_ip_restricted: 'ETRI가 서버 IP 또는 같은 IP의 키 사용 제한으로 요청을 거절했습니다.',
  etri_service_restricted: 'ETRI가 한국어 발음평가 API 경로의 사용을 허용하지 않았습니다.',
  etri_key_blocked: 'ETRI 관리자가 등록된 API 키를 차단한 상태입니다.',
  etri_missing_key: '서버에 ETRI 발음평가 연결 설정이 없습니다.',
  etri_rate_limit: 'ETRI 발음평가 서비스의 요청 한도에 도달했습니다.',
  etri_timeout: 'ETRI 발음평가 서비스의 응답 시간이 초과되었습니다.',
  etri_connection: '서버가 ETRI 발음평가 서비스에 연결하지 못했습니다.',
  etri: '서버가 ETRI 발음평가 결과를 정상적으로 받지 못했습니다.',
  gemini: '서버의 목소리 인상 분석을 완료하지 못했거나 판단할 음성 근거가 부족합니다.',
  coach: '서버에서 코칭 결과를 정상적으로 생성하지 못했습니다.',
  unknown: '서버에서 음성 분석을 완료하지 못했습니다.',
};

export function analysisFailure(code = 'unknown') {
  const safeCode = Object.hasOwn(MESSAGES, code) ? code : code.startsWith('etri_') ? 'etri' : 'unknown';
  return { code: safeCode, message: `${MESSAGES[safeCode]} 이번 녹음의 평가와 다음 연습 안내를 중단했습니다. 잠시 후 다시 시도해 주세요.` };
}

export class AnalysisError extends Error {
  constructor(code) { super(analysisFailure(code).message); this.failure = analysisFailure(code); }
}

// Validate required stages only. Free answers intentionally do not use scripted ETRI.
export function requireAnalysisStage(stage, result, practiceMode = 'read') {
  let ok = false;
  let code = stage;
  if (stage === 'audio') ok = Boolean(result?.ok && result?.path);
  if (stage === 'stt') ok = result?.mode === 'live' && result?.provider !== 'mock' && Boolean(result?.text?.trim());
  if (stage === 'acoustics') ok = result?.valid === true;
  if (stage === 'etri') {
    ok = practiceMode === 'free' || (result?.status === 'skipped' && result.reasonCode === 'disabled_by_configuration') || (result?.status === 'valid' && Number.isFinite(result.rawScore) && result.rawScore >= 1 && result.rawScore <= 5);
    code = `etri_${pronunciationFailureCode(result) || 'unavailable'}`;
  }
  if (stage === 'gemini') ok = result?.status === 'valid' || (result?.status === 'disabled' && result.reasonCode === 'disabled_by_configuration') || (result?.status === 'skipped' && result.reasonCode === 'not_narration');
  if (stage === 'coach') ok = ['live','rules'].includes(result?.mode) && Boolean(result?.feedbackText?.trim());
  if (!ok) throw new AnalysisError(code);
}

export function storedAnalysisFailure(take) {
  if (take?.listenerRequired && take.listenerImpression?.status !== 'valid') return analysisFailure('gemini');
  if (take?.pipelineError) return analysisFailure(take.pipelineError.code);
  if (take?.status === 'failed') return analysisFailure('unknown');
  if (take?.transcriptIsMock || take?.sttProvider === 'mock') return analysisFailure('stt');
  if (take?.practiceMode !== 'free' && take?.etri && take.etri.status !== 'valid' && !(take.etri.status === 'skipped' && take.etri.reasonCode === 'disabled_by_configuration')) {
    return analysisFailure(`etri_${pronunciationFailureCode(take.etri)}`);
  }
  return null;
}

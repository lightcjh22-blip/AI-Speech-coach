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

export function listenerFailureExplanation(result) {
  const messages={
    timeout:'목소리 인상 분석 서버의 응답 제한 시간이 초과됐습니다.',
    invalid_response:'Gemini가 보낸 목소리 인상 결과가 앱의 응답 검증 기준을 통과하지 못했습니다. 녹음 자체의 문제로 확인된 것은 아닙니다.',
    daily_limit:'오늘의 목소리 인상 분석 호출 한도에 도달했습니다.',
    missing_key:'서버에 Gemini 연결 설정이 없습니다.',
    unsupported_audio:'목소리 인상 분석에 사용할 수 있는 음성 형식이나 파일 크기 범위를 벗어났습니다.',
    audio_quality:'녹음의 길이·발성 구간 또는 신호 품질이 목소리 인상 분석 조건을 충족하지 못했습니다.',
    processing_error:'서버에서 목소리 인상 분석 자료를 처리하거나 저장하지 못했습니다.',
    provider_busy:result?.httpStatus===429?'Google의 목소리 인상 분석 호출 한도에 걸렸습니다.':'목소리 인상 분석 서비스에 일시적인 오류가 발생했습니다.',
    provider_error:[401,403].includes(result?.httpStatus)?'Google이 서버의 목소리 인상 분석 요청 권한을 승인하지 않았습니다.':'Google이 목소리 인상 분석 요청을 정상 처리하지 못했습니다.',
  };
  return messages[result?.reasonCode] || (result?.status==='held'?'Gemini가 이번 녹음에서 목소리 인상을 판단할 충분한 근거를 확보하지 못했습니다.':MESSAGES.gemini);
}
export function analysisFailure(code = 'unknown', details = null) {
  const safeCode = Object.hasOwn(MESSAGES, code) ? code : code.startsWith('etri_') ? 'etri' : 'unknown';
  const explanation=safeCode==='gemini'?listenerFailureExplanation(details):MESSAGES[safeCode];
  const action=safeCode==='gemini'&&details?.reasonCode==='daily_limit'?'한도는 한국 시간 오전 9시에 갱신됩니다.':safeCode==='gemini'&&(details?.status==='held')?'녹음을 다시 들어 확인한 뒤 새로 녹음해 주세요.':'잠시 후 다시 시도해 주세요.';
  return { code: safeCode, message: `${explanation} 이번 녹음의 평가와 다음 연습 안내를 중단했습니다. ${action}` };
}

export class AnalysisError extends Error {
  constructor(code,details) { super(analysisFailure(code,details).message); this.failure = analysisFailure(code,details); }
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
  if (!ok) throw new AnalysisError(code,stage==='gemini'?result:null);
}

export function storedAnalysisFailure(take) {
  if (take?.listenerRequired && take.listenerImpression?.status !== 'valid') return analysisFailure('gemini',take.listenerImpression);
  if (take?.pipelineError) return analysisFailure(take.pipelineError.code,take.listenerImpression);
  if (take?.status === 'failed') return analysisFailure('unknown');
  if (take?.transcriptIsMock || take?.sttProvider === 'mock') return analysisFailure('stt');
  if (take?.practiceMode !== 'free' && take?.etri && take.etri.status !== 'valid' && !(take.etri.status === 'skipped' && take.etri.reasonCode === 'disabled_by_configuration')) {
    return analysisFailure(`etri_${pronunciationFailureCode(take.etri)}`);
  }
  return null;
}

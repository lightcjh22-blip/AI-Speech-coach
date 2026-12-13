// Only fixed categories reach UI/logs; vendor bodies may contain private data.
export function pronunciationFailureCode(result) {
  if (result?.status === 'valid') return null;
  if (result?.failureCode) return result.failureCode;
  const vendor = String(result?.detail || '');
  if (/Daily Limit Exceeded|Monthly Limit Exceeded|Yearly Limit Exceeded|Concurrent Limit Exceeded/i.test(vendor)) return 'rate_limit';
  if (/Too Many IPs|Too Many Keys|Not Allowed IP/i.test(vendor)) return 'ip_restricted';
  if (/Not Allowed Subpath|Invalid API/i.test(vendor)) return 'service_restricted';
  if (/Blocked KEY/i.test(vendor)) return 'key_blocked';
  const reason = String(result?.reason || '');
  if (/접속 키 없음/.test(reason)) return 'missing_key';
  if (/HTTP (401|403)\b/i.test(reason)) return 'authentication';
  if (/HTTP 429\b/.test(reason)) return 'rate_limit';
  if (/timeout|timed out|시간 초과/i.test(reason)) return 'timeout';
  if (/fetch failed|ECONN|ENOTFOUND|network/i.test(reason)) return 'connection';
  if (/PCM|WAV|오디오 비어/.test(reason)) return 'audio';
  if (/점수 없음/.test(reason)) return 'no_score';
  if (/HTTP 5\d\d/.test(reason)) return 'provider';
  return 'unavailable';
}

export function pronunciationUnavailableText(result) {
  const messages = {
    missing_key: '발음평가 연결 설정이 없어 평가를 보류했어요.',
    authentication: '발음평가 서비스에서 인증을 확인하지 못해 평가를 보류했어요.',
    ip_restricted: 'ETRI가 서버 IP 또는 같은 IP의 키 사용 제한으로 요청을 거절했어요.',
    service_restricted: 'ETRI가 이 API 경로의 사용을 허용하지 않았어요.',
    key_blocked: 'ETRI에서 API 키를 차단한 상태예요.',
    rate_limit: '발음평가 서비스의 요청 한도에 도달해 평가를 보류했어요.',
    timeout: '발음평가 서비스의 응답 시간이 초과되어 평가를 보류했어요.',
    connection: '발음평가 서버에 연결하지 못해 평가를 보류했어요.',
    audio: '발음평가에 필요한 음성을 준비하지 못해 평가를 보류했어요.',
    no_score: '발음평가 서비스가 점수를 반환하지 않아 평가를 보류했어요.',
    provider: '발음평가 서비스에서 오류가 발생해 평가를 보류했어요.',
    unavailable: '이번에는 발음 평가 결과를 받지 못했어요.',
  };
  return (messages[pronunciationFailureCode(result)] || messages.unavailable) + ' 발음이 나쁘다는 뜻은 아니며, 확인된 다른 항목으로 연습을 이어갈 수 있어요.';
}

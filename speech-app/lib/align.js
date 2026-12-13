/**
 * Script ↔ transcript alignment for scripted reading.
 * Number readings: 세 시 / 3시 treated as same; 세 시 vs 네 시 as difference.
 * Free-answer mode skips miss / match scoring.
 */

/** Digits → Korean reading (common clock/order forms). */
const DIGIT_KO = {
  "0": "영",
  "1": "일",
  "2": "이",
  "3": "삼",
  "4": "사",
  "5": "오",
  "6": "육",
  "7": "칠",
  "8": "팔",
  "9": "구",
};

const NATIVE_NUM = {
  "1": "한",
  "2": "두",
  "3": "세",
  "4": "네",
  "5": "다섯",
  "6": "여섯",
  "7": "일곱",
  "8": "여덟",
  "9": "아홉",
  "10": "열",
};

/**
 * Normalize for comparison: strip spaces/punct, expand digits to readings.
 * @param {string} text
 */
export function normalizeCompareText(text) {
  let s = String(text || "")
    .toLowerCase()
    .replace(/[.,!?…·"'“”‘’~\-_/\\()[\]{}]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // Clock-like: 3시 → 세시, 세 시 → 세시
  s = s.replace(/(\d+)\s*시/g, (_, n) => `${nativeOrSino(n)}시`);
  s = s.replace(/(세|네|한|두|다섯|여섯|일곱|여덟|아홉|열)\s*시/g, "$1시");

  // Remaining digits → sino Korean (approx for match, not pronunciation scoring)
  s = s.replace(/\d/g, (d) => DIGIT_KO[d] || d);

  return s.replace(/\s+/g, "");
}

function nativeOrSino(nStr) {
  if (NATIVE_NUM[nStr]) return NATIVE_NUM[nStr];
  return [...nStr].map((d) => DIGIT_KO[d] || d).join("");
}

/**
 * Rough syllable count for Korean (hangul syllables + latin words).
 * @param {string} text
 */
export function countSyllables(text) {
  const s = String(text || "");
  const hangul = s.match(/[\uAC00-\uD7A3]/g);
  const latin = s.match(/[A-Za-z]+/g);
  return (hangul?.length || 0) + (latin?.length || 0);
}

/**
 * Tokenize into words for surface diff (keeps original surface forms).
 * @param {string} text
 */
export function tokenizeWords(text) {
  return String(text || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Compare scripted reading. Free mode returns matchRate null and no misses.
 * @param {{
 *   script: string,
 *   transcript: string,
 *   mode: "read" | "free" | string,
 *   words?: Array<{ word: string, start: number, end: number }>
 * }} input
 */
export function compareTranscript(script, transcript, mode = 'read') {
  if (mode === 'free') return {status:'not_applicable', edits:[], summary:'자유 답변은 대본 누락을 판정하지 않아요. 실제 전사로 분석해요.'};
  if (normalizeCompareText(script) === normalizeCompareText(transcript)) return {status:'matched', edits:[], summary:'표기·띄어쓰기를 정리한 대본과 전사가 일치해요.'};
  const a = tokenizeWords(script), b = tokenizeWords(transcript);
  if (a.length > 600 || b.length > 600) return {status:'held', edits:[], summary:'대조 길이를 초과해 자동 대조를 보류했어요.'};
  const dp = Array.from({length:a.length+1}, () => new Uint16Array(b.length+1));
  for (let i=0;i<=a.length;i++) dp[i][0]=i;
  for (let j=0;j<=b.length;j++) dp[0][j]=j;
  const same = (i,j) => normalizeCompareText(a[i]) === normalizeCompareText(b[j]);
  for (let i=1;i<=a.length;i++) for (let j=1;j<=b.length;j++) dp[i][j]=Math.min(dp[i-1][j]+1,dp[i][j-1]+1,dp[i-1][j-1]+(same(i-1,j-1)?0:1));
  const edits=[];
  let i=a.length,j=b.length;
  while(i || j) {
    if(i && j && same(i-1,j-1) && dp[i][j]===dp[i-1][j-1]) {i--;j--;}
    else if(i && j && dp[i][j]===dp[i-1][j-1]+1) {edits.push({type:'changed',script:a[--i],transcript:b[--j],spokenIndex:j});}
    else if(i && dp[i][j]===dp[i-1][j]+1) {edits.push({type:'missing',script:a[--i],transcript:'',spokenIndex:j});}
    else {edits.push({type:'added',script:'',transcript:b[--j],spokenIndex:j});}
  }
  edits.reverse();
  return {status:'different', edits, summary:`대본과 다른 전사 ${edits.length}곳이 있어요. 실제 전사를 기준으로 측정하며, 음성 인식 오류 가능성은 녹음으로 확인해야 해요.`};
}

export function alignScript(input) {
  const { script, transcript, mode } = input;
  const rawScript = String(script || "");
  const rawTranscript = String(transcript || "");
  const scriptNorm = normalizeCompareText(rawScript);
  const transcriptNorm = normalizeCompareText(rawTranscript);

  if (mode === "free" || mode === "내말로" || mode === "내 말로 답하기") {
    return {
      mode: "free",
      matchRate: null,
      scriptSyllables: countSyllables(rawScript),
      spokenSyllables: countSyllables(rawTranscript),
      misses: [],
      diffs: [],
      note: "자유답변 — 예시 대본 일치율·누락 판정 없음",
      scriptNorm,
      transcriptNorm,
      rawScript,
      rawTranscript,
      textComparison: compareTranscript(rawScript, rawTranscript, 'free'),
    };
  }

  // Character-level coverage after normalization.
  const scriptTokens = tokenizeWords(rawScript);
  const spokenTokens = tokenizeWords(rawTranscript);
  const spokenNormSet = new Set(spokenTokens.map(normalizeCompareText).filter(Boolean));

  const misses = [];
  const matched = [];
  for (const tok of scriptTokens) {
    const n = normalizeCompareText(tok);
    if (!n) continue;
    if (spokenNormSet.has(n) || transcriptNorm.includes(n)) {
      matched.push(tok);
    } else {
      // Soft: substring of normalized full transcript
      const soft = [...spokenNormSet].some((s) => s.includes(n) || n.includes(s));
      if (soft) matched.push(tok);
      else misses.push({ surface: tok, normalized: n });
    }
  }

  const denom = scriptTokens.length || 1;
  const matchRate = matched.length / denom;

  const diffs = [];
  // Highlight number mismatches that survive normalization
  if (scriptNorm !== transcriptNorm) {
    const scriptNums = rawScript.match(/\d+|세\s*시|네\s*시|삼\s*시/g) || [];
    const spokenNums = rawTranscript.match(/\d+|세\s*시|네\s*시|삼\s*시/g) || [];
    if (scriptNums.length && spokenNums.length) {
      const a = normalizeCompareText(scriptNums.join(" "));
      const b = normalizeCompareText(spokenNums.join(" "));
      if (a !== b) {
        diffs.push({
          type: "number_or_time",
          script: scriptNums.join(" "),
          transcript: spokenNums.join(" "),
          sameAfterNorm: false,
        });
      }
    }
  }

  return {
    mode: "read",
    matchRate: +matchRate.toFixed(3),
    scriptSyllables: countSyllables(rawScript),
    spokenSyllables: countSyllables(rawTranscript),
    misses,
    diffs,
    note: null,
    scriptNorm,
    transcriptNorm,
    rawScript,
    rawTranscript,
    textComparison: compareTranscript(rawScript, rawTranscript, 'read'),
  };
}

/**
 * Approximate word span for a surface token from STT words (syllable_share fallback).
 * Uncertain boundaries → null (UI should offer full recording).
 */
export function findWordSpan(words, surface) {
  if (!words?.length || !surface) return null;
  const target = normalizeCompareText(surface);
  for (const w of words) {
    if (normalizeCompareText(w.word) === target) {
      if (!(w.end > w.start)) return null;
      return { start: w.start, end: w.end, approximate: false };
    }
  }
  // Partial contains
  for (const w of words) {
    const n = normalizeCompareText(w.word);
    if (n && (n.includes(target) || target.includes(n))) {
      if (!(w.end > w.start)) return null;
      return { start: w.start, end: w.end, approximate: true };
    }
  }
  return null;
}

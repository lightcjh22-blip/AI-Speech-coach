/**
 * AI Hub 71592 interview label index — local search only.
 * Raw corpus stays under SPEECH_DATA_DIR / AIHUB_INTERVIEW_DIR (gitignored).
 * Never send applicant CV/achievements as the user's personal history to GPT.
 */

import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";
import { createReadStream } from "node:fs";
import { resolveDataDir } from "./dataDir.js";
import { resolveAihubBundlePath } from "./bundlePaths.js";
import { extractTgz } from "./extractTgz.js";

export const AIHUB_CORPUS_ID = "aihub:71592";

/** Dataset occupation codes → Korean / English labels */
export const OCCUPATION_MAP = {
  BM: { code: "BM", en: "Management", ko: "경영·사무", aliases: ["경영", "사무", "관리", "인사", "management", "hr"] },
  SM: {
    code: "SM",
    en: "SalesMarketing",
    ko: "영업·마케팅",
    aliases: ["영업", "마케팅", "판매", "sales", "marketing"],
  },
  PS: {
    code: "PS",
    en: "PublicService",
    ko: "공공·행정",
    aliases: ["공공", "행정", "공무", "공기업", "public"],
  },
  RND: { code: "RND", en: "RND", ko: "연구개발", aliases: ["연구", "개발", "rnd", "r&d", "연구개발"] },
  ICT: { code: "ICT", en: "ICT", ko: "ICT·IT", aliases: ["ict", "it", "개발자", "소프트웨어", "프로그래밍", "컴퓨터"] },
  ARD: { code: "ARD", en: "Design", ko: "디자인", aliases: ["디자인", "design", "예술", "ux", "ui"] },
  MM: {
    code: "MM",
    en: "ProductionManufacturing",
    ko: "생산·제조",
    aliases: ["생산", "제조", "공장", "제조업", "production", "manufacturing"],
  },
};

const QUESTION_TYPE_RULES = [
  {
    type: "motivation",
    keywords: ["지원", "동기", "입사", "우리 회사", "왜.*선택", "장점", "강점", "포부", "십 년", "10년", "미래"],
  },
  {
    type: "experience",
    keywords: ["경험", "프로젝트", "사례", "맡으", "수행", "실무", "인턴", "했던", "해본"],
  },
  {
    type: "situational",
    keywords: ["어떻게 대처", "어떻게 대응", "갈등", "곤란", "문제", "상황", "항의", "불만", "의견이 갈"],
  },
  {
    type: "attitude",
    keywords: ["성격", "장단점", "스트레스", "협업", "팀워크", "소통", "거짓말", "후회", "가치관", "창의"],
  },
  {
    type: "job_knowledge",
    keywords: ["직무", "업무", "연봉", "성과", "알고 있", "무엇인가요", "정의", "이해"],
  },
];

/** @type {{ meta: object|null, shards: Map<string, object[]>, loading: Promise<void>|null }} */
const cache = { meta: null, shards: new Map(), loading: null };

export function resolveAihubDir() {
  if (process.env.AIHUB_INTERVIEW_DIR?.trim()) {
    return path.resolve(process.env.AIHUB_INTERVIEW_DIR.trim());
  }
  return path.join(resolveDataDir(), "aihub-interview");
}

/**
 * Extract bundled AI Hub index (speech-app/bundled/aihub-interview.tgz) into
 * resolveAihubDir() when meta.json is missing. Distinguishes index_missing
 * (no bundle/extract) from search miss after a ready index.
 * Uses system `tar` (with optional npm tar fallback) — no static import of `tar`.
 * @returns {Promise<{ ok: boolean, via?: string, reason?: string, dir?: string, bundle?: string|null }>}
 */
export async function ensureAihubIndexFromBundle() {
  const dir = resolveAihubDir();
  const metaPath = path.join(dir, "meta.json");
  try {
    await fsp.access(metaPath);
    return { ok: true, via: "existing", dir };
  } catch {
    /* need extract */
  }

  const bundle = resolveAihubBundlePath();
  if (!bundle) {
    return { ok: false, reason: "index_missing", dir, bundle: null };
  }

  await fsp.mkdir(path.dirname(dir), { recursive: true });
  const parent = path.dirname(dir);
  try {
    // tarball top-level folder is aihub-interview/
    await extractTgz(bundle, parent);
  } catch (err) {
    return {
      ok: false,
      reason: `bundle_extract_failed: ${err.message}`,
      dir,
      bundle,
    };
  }

  try {
    await fsp.access(metaPath);
    clearAihubCache();
    return { ok: true, via: "bundled_tgz", dir, bundle };
  } catch {
    return { ok: false, reason: "bundle_extract_incomplete", dir, bundle };
  }
}

export function classifyQuestionType(questionText = "") {
  const q = String(questionText);
  for (const rule of QUESTION_TYPE_RULES) {
    for (const kw of rule.keywords) {
      if (kw.includes(".*") ? new RegExp(kw).test(q) : q.includes(kw)) {
        return rule.type;
      }
    }
  }
  return "other";
}

/**
 * Map free-text job → occupation code(s). Empty / unknown custom → all (hint only).
 * Never rewrites the caller's jobTitle; this is search narrowing only.
 * @param {string} [job]
 * @param {string|null} [occupationHint] preset BM|SM|… when user picked a catalog id
 * @returns {string[]}
 */
export function resolveOccupationCodes(job = "", occupationHint = null) {
  const hint = String(occupationHint || "").trim().toUpperCase();
  if (hint && OCCUPATION_MAP[hint]) return [hint];

  const raw = String(job || "").trim().toLowerCase();
  if (!raw || raw === "일반" || raw === "기타") return Object.keys(OCCUPATION_MAP);

  const direct = Object.keys(OCCUPATION_MAP).find((c) => c.toLowerCase() === raw);
  if (direct) return [direct];

  const hits = [];
  for (const [code, info] of Object.entries(OCCUPATION_MAP)) {
    const bag = [code, info.en, info.ko, ...(info.aliases || [])].map((s) => s.toLowerCase());
    if (bag.some((a) => raw.includes(a) || a.includes(raw))) hits.push(code);
  }
  // Unknown custom title: search all codes as a hint, then score by title tokens
  return hits.length ? hits : Object.keys(OCCUPATION_MAP);
}

/**
 * Tokenize a hope-job / duties string for case scoring.
 * @param {string} text
 */
const JOB_STOPWORDS = new Set([
  "일반",
  "기타",
  "직무",
  "직업",
  "관련",
  "업무",
  "실무",
  "경험",
  "지원",
  "희망",
  "담당",
  "하는",
  "일하",
  "분야",
  "회사",
  "업무를",
  "합니다",
]);

/** Contexts where a job name is usually a side mention, not the practiced role. */
const SIDE_MENTION_CUES = [
  "아르바이트",
  "알바",
  "카페에서",
  "카페를",
  "예를 들면",
  "예를 들어",
  "예를들어서",
  "취미",
  "관심",
  "여행",
  "한번",
  "한때",
  "비유",
  "마트에서",
  "마트의",
];

/**
 * Domain / target nouns that show the case is about a real job context.
 * Generic action verbs alone are not enough (guideline §2).
 */
const DOMAIN_TARGET_CUES = [
  "업무",
  "직무",
  "담당",
  "고객",
  "환자",
  "학생",
  "수업",
  "강의",
  "교육",
  "학원",
  "응급",
  "구조",
  "소방",
  "구급",
  "제조",
  "생산",
  "공정",
  "설계",
  "개발",
  "코딩",
  "프로그램",
  "마케팅",
  "영업",
  "매출",
  "주문",
  "응대",
  "접수",
  "원무",
  "병원",
  "카페",
  "음료",
  "추출",
  "물류",
  "피킹",
  "출고",
  "분석",
  "데이터",
];

/** Common judgment/action verbs — supporting only, never sole evidence. */
const GENERIC_ACTION_CUES = [
  "판단",
  "대응",
  "조치",
  "우선",
  "먼저",
  "확인",
  "안내",
  "해결",
  "협업",
  "프로젝트",
  "목표",
  "성과",
];

/**
 * Tokens that appear in many jobs' duties and must not alone prove job fit
 * (e.g. 「고객」「응대」 matching a restaurant story for a barista search).
 */
const GENERIC_JOB_TOKENS = new Set([
  "고객",
  "응대",
  "업무",
  "서비스",
  "관련",
  "담당",
  "일반",
  "직원",
  "회사",
  "현장",
  "상담",
  "기획",
  "구조", // ambiguous: org chart vs rescue
  "문제",
  "경험",
]);

/** Short tokens that are still job-specific enough to count. */
const SHORT_SPECIALTY_TOKENS = new Set(["피킹", "구급", "원무", "출고", "학원", "패킹", "수업", "강의", "수리", "정비", "고장"]);

/** Strip common Korean case particles so 「바리스타나」「에스프레소를」 match 「바리스타」. */
const KO_PARTICLE_RE =
  /(으로서|로서|에서|에게|한테|부터|까지|으로|로는|이란|이나|든지|은|는|이|가|을|를|의|도|만|과|와|로|나)$/;

export function stemKoToken(token = "") {
  let s = String(token || "").toLowerCase().trim();
  if (s.length < 2) return s;
  for (let i = 0; i < 2; i++) {
    const next = s.replace(KO_PARTICLE_RE, "");
    if (next === s || next.length < 2) break;
    s = next;
  }
  return s;
}

export function jobMatchTokens(text = "") {
  const raw = String(text || "")
    .toLowerCase()
    .split(/[^0-9a-zA-Z가-힣+]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  const out = [];
  const seen = new Set();
  for (const t of raw) {
    // Prefer stemmed form only — keep 「기획과」 from becoming a false whole-token hit
    const stemmed = stemKoToken(t);
    if (stemmed.length < 2 || JOB_STOPWORDS.has(stemmed) || seen.has(stemmed)) continue;
    seen.add(stemmed);
    out.push(stemmed);
  }
  return out;
}

function isSpecificJobToken(t) {
  if (!t || GENERIC_JOB_TOKENS.has(t)) return false;
  if (t.length >= 3) return true;
  return SHORT_SPECIALTY_TOKENS.has(t);
}

/**
 * Related lexical expansions for search only (not UI labels / prompts).
 * Keeps runtime custom jobs working without per-job prompt files.
 */
export function expandRelatedJobTokens(jobTitle = "", jobDuties = "") {
  const blob = `${jobTitle} ${jobDuties}`;
  const base = jobMatchTokens(blob);
  const extra = [];
  if (/응급|구조사|구급/.test(blob)) extra.push("구급", "응급구조", "응급구조사", "구급대");
  if (/바리스타|카페|에스프레소|커피/.test(blob)) extra.push("바리스타", "에스프레소", "카페", "커피");
  if (/교육|강사|교사|학원|학습/.test(blob)) extra.push("학원", "학습자", "강의", "수업", "학생");
  if (/물류|피킹|출고/.test(blob)) extra.push("물류", "피킹", "물류센터", "출고", "패킹");
  if (/원무|병원\s*접수/.test(blob)) extra.push("원무", "병원", "접수");
  if (/수리|정비|서비스\s*센터|as\s*센터|a\/s/i.test(blob)) extra.push("수리", "정비", "고장", "서비스센터");
  const seen = new Set(base);
  for (const t of extra) {
    if (!seen.has(t)) {
      seen.add(t);
      base.push(t);
    }
  }
  return base;
}

function caseHaystack(row) {
  const raw = `${row.question || ""} ${row.answer || ""} ${row.answerSummary || ""}`.toLowerCase();
  // Transcripts sometimes split 「스피킹」→「스 피킹」, which false-hits duty token 「피킹」.
  return raw.replace(/스\s*피킹/g, "스피킹").replace(/스피\s*킹/g, "스피킹");
}

/** Whole-token set — avoids 「피킹」 matching inside 「스피킹」; stems particles. */
function hayTokenSet(hay) {
  return new Set(jobMatchTokens(hay));
}

function wholeTokenHits(tokens, haySet) {
  const seen = new Set();
  const hits = [];
  for (const t of tokens) {
    const key = String(t || "").toLowerCase();
    if (!key || seen.has(key)) continue;
    if (haySet.has(key)) {
      seen.add(key);
      hits.push(key);
    }
  }
  return hits;
}

/**
 * Guideline §2 search relevance: reject one-off side mentions / industry token
 * overlap without real work·target·judgment evidence.
 * @param {object} row
 * @param {string[]} tokens
 * @param {{ jobTitle?: string, jobDuties?: string }} [ctx]
 * @returns {{
 *   relevant: boolean,
 *   score: number,
 *   evidence: string[],
 *   rejectReason: string|null,
 *   tokenHits: string[]
 * }}
 */
export function assessCaseWorkRelevance(row, tokens = [], ctx = {}) {
  const hay = caseHaystack(row);
  const haySet = hayTokenSet(hay);
  const titleTokens = jobMatchTokens(ctx.jobTitle || "");
  const dutiesTokens = jobMatchTokens(ctx.jobDuties || "");
  const expanded = expandRelatedJobTokens(ctx.jobTitle || "", ctx.jobDuties || "");
  // Prefer title/duties (+ light synonym expansion); fall back to combined scorer tokens
  const focusTokens =
    titleTokens.length || dutiesTokens.length || expanded.length
      ? expanded.length
        ? expanded
        : [...titleTokens, ...dutiesTokens]
      : tokens;
  const tokenHits = wholeTokenHits(focusTokens, haySet);
  if (!focusTokens.length) {
    // Preset corpus bucket without title tokens: allow pool, soft score 0
    return { relevant: true, score: 0, evidence: [], rejectReason: null, tokenHits: [] };
  }
  if (!tokenHits.length) {
    return {
      relevant: false,
      score: 0,
      evidence: [],
      rejectReason: "no_title_token",
      tokenHits: [],
    };
  }

  const sideCue = SIDE_MENTION_CUES.find((c) => hay.includes(c));
  // Short domain cues must be whole tokens (avoid accidental substring noise)
  const domainCues = DOMAIN_TARGET_CUES.filter((c) =>
    c.length >= 3 ? hay.includes(c) : haySet.has(c)
  );
  const actionCues = GENERIC_ACTION_CUES.filter((c) => hay.includes(c));
  const titleHits = wholeTokenHits(titleTokens, haySet);
  const dutiesHits = wholeTokenHits(dutiesTokens, haySet);
  const expandedHits = wholeTokenHits(expanded, haySet);
  const specificTitleHits = titleHits.filter(isSpecificJobToken);
  const specificDutyHits = dutiesHits.filter(isSpecificJobToken);
  // Synonym hits beyond title/generic duties (e.g. 구급 for 응급구조사)
  const specificExpandedHits = expandedHits.filter(
    (t) =>
      isSpecificJobToken(t) &&
      !titleHits.includes(t) &&
      !dutiesHits.includes(t)
  );

  // Side-mention of job title (e.g. barista as cafe anecdote) without real duty → reject.
  // Expanded frame words like 「카페」 do not bypass this gate.
  if (sideCue) {
    const dutyBeyondFrame = specificDutyHits.filter((t) => t !== "카페" && t !== "마트");
    const q = String(row.question || "").toLowerCase();
    const titleInQuestionAsRole = specificTitleHits.some(
      (t) => q.includes(t) && /(직무|지원|업무|담당|역할)/.test(q)
    );
    if (!dutyBeyondFrame.length && !titleInQuestionAsRole) {
      return {
        relevant: false,
        score: 0,
        evidence: [`side_mention:${sideCue}`],
        rejectReason: "side_mention_only",
        tokenHits,
      };
    }
  }

  // Need a job-specific title/duty/synonym token — not only 「고객」「응대」「구조」
  const hasJobSpecificity =
    specificTitleHits.length > 0 ||
    specificDutyHits.length > 0 ||
    specificExpandedHits.length > 0;
  if ((titleTokens.length || dutiesTokens.length) && !hasJobSpecificity) {
    return {
      relevant: false,
      score: tokenHits.length,
      evidence: tokenHits.map((t) => `token:${t}`),
      rejectReason: "generic_token_overlap_only",
      tokenHits,
    };
  }

  const jobBlob = `${ctx.jobTitle || ""} ${ctx.jobDuties || ""}`;
  if (/수리|정비|서비스\s*센터|as\s*센터|a\/s/i.test(jobBlob)) {
    const repairContext = /(고장|수리|정비|수선)/.test(hay) && /(기계|기기|제품|장비|부품|점검|정비|전자|수리\s*기사)/.test(hay);
    if (!repairContext) return {relevant:false,score:0,evidence:[],rejectReason:'not_repair_work',tokenHits};
  }
  // Education hope-job: personal study at a 학원/강의 is not teaching work evidence
  if (/교육|강사|교사|학원|학습/.test(jobBlob)) {
    const teachingRole = /(학생|학습자|가르치|강사|교습|교육생|수강생|수업\s*진행)/.test(hay);
    const softOnly = [...specificDutyHits, ...specificExpandedHits, ...specificTitleHits].every((t) =>
      ["학원", "수업", "강의", "교육"].includes(t)
    );
    if (softOnly && !teachingRole) {
      return {
        relevant: false,
        score: tokenHits.length,
        evidence: tokenHits.map((t) => `token:${t}`),
        rejectReason: "learner_context_only",
        tokenHits,
      };
    }
  }
  // Barista: certificate / class anecdotes without cafe service work → reject
  if (/바리스타|에스프레소|카페/.test(jobBlob) && tokenHits.includes("바리스타")) {
    const cafeWork = /(에스프레소|추출|음료|주문|응대|제조|고객)/.test(hay);
    const studyFrame = /(자격|시험|공부|수업|학원|한때)/.test(hay);
    const roleQ =
      /바리스타/.test(String(row.question || "")) &&
      /(직무|지원|업무|담당|역할)/.test(String(row.question || ""));
    if (studyFrame && !cafeWork && !roleQ) {
      return {
        relevant: false,
        score: 0,
        evidence: ["study_or_class_frame"],
        rejectReason: "side_mention_only",
        tokenHits,
      };
    }
  }
  // Short specialty 「피킹」 needs warehouse context (not spaced 스피킹 leftovers)
  if (tokenHits.includes("피킹") && /피킹|물류/.test(jobBlob)) {
    if (!/(물류|출고|패킹|창고|센터|박스)/.test(hay)) {
      return {
        relevant: false,
        score: 0,
        evidence: ["token:피킹"],
        rejectReason: "token_without_work_evidence",
        tokenHits,
      };
    }
  }

  const evidence = [];
  for (const t of tokenHits.filter(isSpecificJobToken).slice(0, 8)) evidence.push(`token:${t}`);
  for (const c of domainCues.slice(0, 6)) evidence.push(`domain:${c}`);
  for (const c of actionCues.slice(0, 4)) evidence.push(`action:${c}`);
  for (const d of specificDutyHits.slice(0, 6)) evidence.push(`duty:${d}`);

  // Need domain/target evidence (or specific duty) — generic verbs alone are insufficient
  const hasWorkOrDuty =
    domainCues.length > 0 || specificDutyHits.length > 0 || specificExpandedHits.length > 0;
  if (!hasWorkOrDuty) {
    return {
      relevant: false,
      score: tokenHits.length,
      evidence,
      rejectReason: "token_without_work_evidence",
      tokenHits,
    };
  }

  let score = 0;
  for (const t of specificTitleHits) score += t.length >= 3 ? 3 : 2;
  for (const t of new Set([...specificDutyHits, ...specificExpandedHits])) {
    score += t.length >= 3 ? 2 : 1;
  }
  score += Math.min(3, domainCues.length);
  score += Math.min(1, actionCues.length); // tiny boost only
  // Prefer questions about the occupation itself over incidental mentions in long answers.
  const questionText = String(row.question || '').toLowerCase();
  const questionTerms = [...specificTitleHits, ...specificDutyHits, ...specificExpandedHits].filter(t=>questionText.includes(t));
  if(questionTerms.length && /(직무|업무|현장|담당|역할|고장|수리|개발자|간호|고객)/.test(questionText)) score += 6;
  if (sideCue) score -= 2;

  return {
    relevant: score >= 3,
    score: Math.max(0, score),
    evidence,
    rejectReason: score >= 3 ? null : "weak_work_relevance",
    tokenHits,
  };
}

/**
 * Score how well a corpus case matches the user's hope-job wording.
 * @param {object} row
 * @param {string[]} tokens
 * @param {{ jobTitle?: string, jobDuties?: string }} [ctx]
 */
export function scoreCaseForJob(row, tokens = [], ctx = {}) {
  return assessCaseWorkRelevance(row, tokens, ctx).score;
}

/**
 * @param {string} [experience]
 * @returns {"NEW"|"EXPERIENCED"|null} null = either
 */
export function resolveExperienceLevel(experience = "") {
  const raw = String(experience || "").trim().toLowerCase();
  if (!raw) return null;
  if (/신입|new|경력\s*없|졸업|인턴/.test(raw)) return "NEW";
  if (/경력|experienced|년차/.test(raw) || /\d+\s*년/.test(raw)) return "EXPERIENCED";
  if (raw === "new") return "NEW";
  if (raw === "experienced") return "EXPERIENCED";
  return null;
}

/**
 * Parse one label JSON object into a searchable case, or null + reason.
 * @param {object} data
 * @param {{ id?: string, zip?: string, entry?: string }} [ctx]
 */
export function parseLabelRecord(data, ctx = {}) {
  if (!data || typeof data !== "object") return { ok: false, reason: "not_object" };
  const ds = data.dataSet;
  if (!ds || typeof ds !== "object") return { ok: false, reason: "missing_dataSet" };

  const info = ds.info || {};
  const question = String(ds.question?.raw?.text || "").trim();
  const answer = String(ds.answer?.raw?.text || "").trim();
  if (!question) return { ok: false, reason: "empty_question" };
  if (!answer) return { ok: false, reason: "empty_answer" };

  const occupation = String(info.occupation || "").trim().toUpperCase();
  const experience = String(info.experience || "").trim().toUpperCase();
  if (!occupation || !OCCUPATION_MAP[occupation]) return { ok: false, reason: "invalid_occupation" };
  if (experience !== "NEW" && experience !== "EXPERIENCED") {
    return { ok: false, reason: "invalid_experience" };
  }

  const id =
    ctx.id ||
    deriveCaseId(ctx.entry) ||
    deriveCaseId(data.rawDataInfo?.answer?.audioPath) ||
    `case_${hashLite(question + "|" + answer)}`;

  const answerSummary = String(ds.answer?.summary?.text || "").trim();
  const questionType = classifyQuestionType(question);

  return {
    ok: true,
    case: {
      id,
      occupation,
      occupationLabel: OCCUPATION_MAP[occupation].en,
      experience,
      gender: info.gender || null,
      channel: info.channel || null,
      question,
      answer,
      answerSummary,
      questionType,
      zip: ctx.zip || null,
    },
  };
}

function deriveCaseId(entryPath) {
  if (!entryPath) return null;
  const base = path.basename(String(entryPath)).replace(/\.json$/i, "").replace(/\.wav$/i, "");
  // Normalize q_/a_ audio names to d_ label id when possible
  return base.replace(/_q_/, "_d_").replace(/_a_/, "_d_") || null;
}

function hashLite(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

function shardKey(occupation, experience) {
  return `${occupation}_${experience}`;
}

export async function readMeta(dir = resolveAihubDir()) {
  const metaPath = path.join(dir, "meta.json");
  try {
    return JSON.parse(await fsp.readFile(metaPath, "utf8"));
  } catch {
    return null;
  }
}

async function loadShard(dir, key) {
  if (cache.shards.has(key)) return cache.shards.get(key);
  const file = path.join(dir, "shards", `${key}.jsonl`);
  if (!fs.existsSync(file)) {
    cache.shards.set(key, []);
    return [];
  }
  const rows = [];
  const rl = readline.createInterface({ input: createReadStream(file, { encoding: "utf8" }), crlfDelay: Infinity });
  for await (const line of rl) {
    const t = line.trim();
    if (!t) continue;
    try {
      rows.push(JSON.parse(t));
    } catch {
      /* skip bad line */
    }
  }
  cache.shards.set(key, rows);
  return rows;
}

/** Drop in-memory shards (tests / reindex). */
export function clearAihubCache() {
  cache.meta = null;
  cache.shards.clear();
  cache.loading = null;
}

/**
 * Local search by job / experience / question type.
 * Occupation codes narrow candidates; detailed jobTitle/duties score relevance.
 * Custom titles without token overlap → miss (GPT uses hope-job instead).
 * @param {{
 *   job?: string,
 *   jobTitle?: string,
 *   jobDuties?: string,
 *   occupationHint?: string|null,
 *   jobSource?: string,
 *   experience?: string,
 *   questionType?: string,
 *   excludeIds?: string[],
 *   limit?: number,
 *   dir?: string,
 *   minScore?: number
 * }} query
 */
export async function searchInterviewCases(query = {}) {
  const dir = query.dir || resolveAihubDir();
  const meta = await readMeta(dir);
  if (!meta?.ready) {
    return {
      matches: [],
      reason: meta ? "index_not_ready" : "index_missing",
      meta,
      status: "miss",
    };
  }

  const jobLabel = query.jobTitle || query.job || "";
  const codes = resolveOccupationCodes(jobLabel, query.occupationHint);
  const exp = resolveExperienceLevel(query.experience);
  const qType = query.questionType || null;
  const exclude = new Set(query.excludeIds || []);
  const limit = Math.max(1, Math.min(query.limit || 5, 20));
  const tokens = jobMatchTokens(`${jobLabel} ${query.jobDuties || ""}`);
  const relevanceCtx = { jobTitle: jobLabel, jobDuties: query.jobDuties || "" };
  const hintInfo = query.occupationHint
    ? OCCUPATION_MAP[String(query.occupationHint).toUpperCase()]
    : null;
  // Browsing a corpus bucket by its Korean label alone is metadata search —
  // do not require every case to literally contain 「경영·사무」 tokens.
  const corpusBucketBrowse =
    Boolean(hintInfo) &&
    (query.jobSource === "corpusHint" ||
      jobLabel === hintInfo.ko ||
      jobLabel === hintInfo.en ||
      jobLabel === hintInfo.code);
  // Custom / free-text / product titles always require work-relevant match.
  const requireRelevance =
    query.requireRelevance === true ||
    query.jobSource === "custom" ||
    query.jobSource === "freeText" ||
    query.jobSource === "product" ||
    (Boolean(tokens.length) && !corpusBucketBrowse);

  const shardKeys = [];
  for (const code of codes) {
    if (exp) shardKeys.push(shardKey(code, exp));
    else {
      shardKeys.push(shardKey(code, "NEW"));
      shardKeys.push(shardKey(code, "EXPERIENCED"));
    }
  }

  /** @type {object[]} */
  let pool = [];
  for (const key of shardKeys) {
    const rows = await loadShard(dir, key);
    for (const row of rows) {
      if (exclude.has(row.id)) continue;
      if (qType && qType !== "other" && row.questionType !== qType) continue;
      pool.push(row);
    }
  }

  // If typed filter emptied the pool, relax question type
  if (!pool.length && qType) {
    for (const key of shardKeys) {
      const rows = await loadShard(dir, key);
      for (const row of rows) {
        if (exclude.has(row.id)) continue;
        pool.push(row);
      }
    }
  }

  if (!pool.length) {
    return { matches: [], reason: "no_match", meta, status: "miss" };
  }

  const scored = pool
    .map((row) => {
      const assessment = assessCaseWorkRelevance(row, tokens, relevanceCtx);
      return { row, ...assessment };
    })
    .sort((a, b) => b.score - a.score || a.row.id.localeCompare(b.row.id));

  const filtered = requireRelevance
    ? scored.filter((s) => s.relevant)
    : scored;

  if (!filtered.length) {
    const topReject = scored[0]?.rejectReason || "no_title_match";
    return {
      matches: [],
      reason: topReject,
      meta,
      status: "miss",
      codes,
      tokens,
      relevanceNote: scored[0]?.evidence || [],
    };
  }

  // Prefer higher scores; rotate among equal top band using exclude size
  const topScore = filtered[0].score;
  const topBand = filtered.filter((s) => s.score === topScore || s.score >= topScore - 1);
  const offset = (exclude.size * 17) % Math.max(1, topBand.length);
  const rotated = topBand.slice(offset).concat(topBand.slice(0, offset));
  return {
    matches: rotated.slice(0, limit).map((s) => s.row),
    reason: null,
    meta,
    status: "hit",
    codes,
    relevanceEvidence: rotated[0]?.evidence || [],
  };
}

/**
 * Non-identifying case summary for GPT — structure only, no CV copy.
 * @param {object} c
 */
export function summarizeCaseForLlm(c) {
  if (!c) return null;
  const answer = c.answerSummary || c.answer || "";
  const structure = inferAnswerStructure(answer);
  return {
    corpus: AIHUB_CORPUS_ID,
    caseId: c.id,
    occupation: c.occupationLabel || c.occupation,
    experienceLevel: c.experience === "EXPERIENCED" ? "경력" : "신입",
    questionType: c.questionType,
    questionIntent: trimText(c.question, 160),
    answerStructure: structure,
    answerLengthHint: answer.length > 180 ? "중장문" : "단문",
    note:
      "위 사례는 문답 구조 참고용이다. 사례 속 지원자 경력·성과·수치를 사용자 이력으로 옮기지 말 것. 사용자는 별도 제공 경험만 사실로 반영.",
  };
}

function inferAnswerStructure(answer) {
  const text = String(answer || "");
  const parts = [];
  if (/먼저|우선|처음에/.test(text)) parts.push("판단/우선순위");
  if (/그래서|때문에|이유는|생각/.test(text)) parts.push("이유");
  if (/하겠습니다|합니다|했어요|했습니다|확인|안내|조치|역할/.test(text)) parts.push("행동");
  if (/배우|개선|다음|앞으로는/.test(text)) parts.push("학습/다음행동");
  if (!parts.length) parts.push("주장→근거");
  // Dedup preserve order
  return [...new Set(parts)].join(" → ");
}

function trimText(s, n) {
  const t = String(s || "").replace(/\s+/g, " ").trim();
  return t.length <= n ? t : `${t.slice(0, n - 1)}…`;
}

/**
 * Build a short practice answer from case summary / raw (no LLM).
 * Keeps 1–2 sentences for read mode.
 */
export function practiceAnswerFromCase(c) {
  // Prefer raw answer — some label summaries are misaligned with the spoken Q/A.
  const answer = String(c.answer || "")
    .replace(/\s+/g, " ")
    .trim();
  const summary = String(c.answerSummary || "")
    .replace(/\s+/g, " ")
    .trim();
  let raw = answer;
  if (!raw) raw = summary;
  else if (summary) {
    const sumToks = jobMatchTokens(summary).slice(0, 6);
    const overlap = sumToks.filter((t) => answer.includes(t)).length;
    // Keep summary only when raw is empty; never substitute a non-overlapping summary.
    if (sumToks.length >= 3 && overlap === 0) raw = answer;
  }
  if (!raw) return "";
  const sentences = raw.split(/(?<=[.?!。？！])/).map((s) => s.trim()).filter(Boolean);
  if (!sentences.length) return raw.slice(0, 120);
  return sentences.slice(0, 2).join(" ").slice(0, 220);
}

/**
 * Provenance helpers for issued scripts.
 */
export function provenanceForCase(c, generationSource, extras = {}) {
  if (!c) {
    return {
      searchSource: { corpus: null, status: "none" },
      generationSource,
      source: generationSource === "gpt" ? "gpt" : "fallback",
    };
  }
  return {
    searchSource: {
      corpus: AIHUB_CORPUS_ID,
      caseId: c.id,
      occupation: c.occupation,
      experience: c.experience,
      questionType: c.questionType,
      status: "hit",
      relevanceEvidence: extras.relevanceEvidence || [],
    },
    generationSource,
    source: "aihub",
  };
}

export function provenanceNoHit(reason, generationSource, extras = {}) {
  return {
    searchSource: {
      corpus: null,
      status: "miss",
      reason: reason || "no_match",
      relevanceEvidence: extras.relevanceEvidence || [],
    },
    generationSource,
    source: generationSource === "gpt" ? "gpt" : "fallback",
  };
}

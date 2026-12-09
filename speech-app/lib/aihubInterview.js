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

export function jobMatchTokens(text = "") {
  return String(text || "")
    .toLowerCase()
    .split(/[^0-9a-zA-Z가-힣+]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !JOB_STOPWORDS.has(t));
}

/**
 * Score how well a corpus case matches the user's hope-job wording.
 * @param {object} row
 * @param {string[]} tokens
 */
export function scoreCaseForJob(row, tokens = []) {
  if (!tokens.length) return 0;
  const hay = `${row.question || ""} ${row.answer || ""} ${row.answerSummary || ""} ${
    row.occupationLabel || ""
  }`.toLowerCase();
  let score = 0;
  for (const t of tokens) {
    if (hay.includes(t)) score += t.length >= 3 ? 2 : 1;
  }
  return score;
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
  const requireTitleMatch =
    query.jobSource === "custom" ||
    (Boolean(tokens.length) && !query.occupationHint && codes.length === Object.keys(OCCUPATION_MAP).length);
  const minScore = query.minScore != null ? query.minScore : requireTitleMatch ? 1 : 0;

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
    .map((row) => ({ row, score: scoreCaseForJob(row, tokens) }))
    .sort((a, b) => b.score - a.score || a.row.id.localeCompare(b.row.id));

  const filtered = minScore > 0 ? scored.filter((s) => s.score >= minScore) : scored;
  if (!filtered.length) {
    return {
      matches: [],
      reason: "no_title_match",
      meta,
      status: "miss",
      codes,
      tokens,
    };
  }

  // Prefer higher scores; rotate among equal top band using exclude size
  const topScore = filtered[0].score;
  const topBand = filtered.filter((s) => s.score === topScore || s.score >= topScore - 1);
  const offset = (exclude.size * 17) % topBand.length;
  const rotated = topBand.slice(offset).concat(topBand.slice(0, offset));
  return {
    matches: rotated.slice(0, limit).map((s) => s.row),
    reason: null,
    meta,
    status: "hit",
    codes,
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
  const raw = String(c.answerSummary || c.answer || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!raw) return "";
  const sentences = raw.split(/(?<=[.?!。？！])/).map((s) => s.trim()).filter(Boolean);
  if (!sentences.length) return raw.slice(0, 120);
  return sentences.slice(0, 2).join(" ").slice(0, 220);
}

/**
 * Provenance helpers for issued scripts.
 */
export function provenanceForCase(c, generationSource) {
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
    },
    generationSource,
    source: "aihub",
  };
}

export function provenanceNoHit(reason, generationSource) {
  return {
    searchSource: { corpus: null, status: "miss", reason: reason || "no_match" },
    generationSource,
    source: generationSource === "gpt" ? "gpt" : "fallback",
  };
}

/**
 * Hope-job product options vs AI Hub corpus search metadata (guideline §2 / §7).
 *
 * Pre-change UI (commit f58666c / skeleton): free-text 「목표 직군」 only —
 * placeholders 「고객응대, 서비스」 and earlier 「연구직, 서비스직, 기획」.
 * Those are product suggestions to preserve — NOT the AI Hub 7 corpus codes.
 * Corpus BM/SM/… remain search-narrowing metadata only.
 */

import { OCCUPATION_MAP } from "./aihubInterview.js";

/** @typedef {{ id: string, label: string, kind: "product"|"corpusHint"|"custom" }} HopeJobOption */

/**
 * Pre-change free-text placeholders recovered from commits (do not drop).
 * These are product UI suggestions, not corpus occupation IDs.
 */
export const PRECHANGE_JOB_PLACEHOLDERS = [
  "고객응대",
  "서비스",
  "연구직",
  "서비스직",
  "기획",
];

/**
 * Product hope-job suggestions shown in UI (union of pre-change examples).
 * IDs are product-local — never confused with AI Hub BM/SM codes.
 * @returns {HopeJobOption[]}
 */
export function listProductHopeJobs() {
  return PRECHANGE_JOB_PLACEHOLDERS.map((label) => ({
    id: `product:${label}`,
    label,
    kind: "product",
  }));
}

/**
 * AI Hub 71592 occupation codes — search metadata / optional hint chips only.
 * @returns {HopeJobOption[]}
 */
export function listCorpusSearchHints() {
  return Object.values(OCCUPATION_MAP).map((info) => ({
    id: info.code,
    label: info.ko,
    labelEn: info.en,
    kind: "corpusHint",
    aliases: [...(info.aliases || [])],
  }));
}

/**
 * @deprecated Prefer listProductHopeJobs + listCorpusSearchHints.
 * Kept for older callers; returns product suggestions (not corpus-only).
 */
export function listOccupations() {
  return listProductHopeJobs().map((o) => ({
    id: o.id,
    label: o.label,
    labelEn: o.label,
    aliases: [],
  }));
}

export const CUSTOM_JOB_ID = "custom";

/**
 * Audit baseline: what the UI offered before guideline3 catalog swap.
 */
export function prechangeJobUiSnapshot() {
  return {
    commit: "f58666c",
    control: "free-text input #job",
    label: "목표 직군",
    placeholders: ["고객응대, 서비스", "연구직, 서비스직, 기획"],
    discreteSelectIds: [],
    note: "No discrete catalog existed — free-text was the product path.",
  };
}

/**
 * Diff product UI options vs pre-change. Corpus 7 codes are not the product list.
 */
export function hopeJobPreservationReport() {
  const pre = prechangeJobUiSnapshot();
  const product = listProductHopeJobs().map((o) => o.label);
  const missingPlaceholders = PRECHANGE_JOB_PLACEHOLDERS.filter((p) => !product.includes(p));
  const corpusIds = Object.keys(OCCUPATION_MAP).sort();
  return {
    prechange: pre,
    productLabelsNow: product,
    corpusSearchHintIds: corpusIds,
    missingProductSuggestions: missingPlaceholders,
    ok: missingPlaceholders.length === 0,
    note:
      "Corpus BM/SM/PS/RND/ICT/ARD/MM are search metadata only — not a substitute for pre-change free-text / placeholders.",
  };
}

/**
 * Resolve session job fields from UI / API input.
 * Free-text / product suggestion titles stay verbatim; never collapse to 「기타」.
 * occupationHint (BM|…) is optional search narrowing only.
 *
 * @param {{
 *   jobId?: string,
 *   job?: string,
 *   jobTitle?: string,
 *   jobDuties?: string,
 *   occupationHint?: string|null
 * }} input
 */
export function resolveJobSelection(input = {}) {
  const rawId = String(input.jobId || "").trim();
  const rawTitle = String(input.jobTitle || input.job || "").trim();
  const duties = String(input.jobDuties || "").trim().slice(0, 300);
  const hintRaw = String(input.occupationHint || "").trim().toUpperCase();
  const occupationHint = OCCUPATION_MAP[hintRaw] ? hintRaw : null;

  // Explicit corpus hint chip alone (no free title) → use Korean label as title but mark source
  if ((!rawTitle || rawTitle === "기타") && rawId && OCCUPATION_MAP[rawId.toUpperCase()]) {
    const code = rawId.toUpperCase();
    const info = OCCUPATION_MAP[code];
    return {
      jobId: code,
      jobTitle: info.ko.slice(0, 80),
      job: info.ko.slice(0, 80),
      jobSource: "corpusHint",
      jobDuties: duties || null,
      occupationHint: code,
    };
  }

  // Product suggestion id product:고객응대
  if (rawId.startsWith("product:")) {
    const label = rawId.slice("product:".length) || rawTitle;
    const title = (rawTitle || label).slice(0, 80);
    if (!title || title === "기타") {
      return {
        jobId: null,
        jobTitle: "",
        job: "",
        jobSource: "invalid",
        jobDuties: duties || null,
        occupationHint,
      };
    }
    return {
      jobId: CUSTOM_JOB_ID,
      jobTitle: title,
      job: title,
      jobSource: "product",
      jobDuties: duties || null,
      occupationHint,
    };
  }

  const title = (rawTitle || "").slice(0, 80);
  if (!title || title === "기타") {
    return {
      jobId: null,
      jobTitle: "",
      job: "",
      jobSource: "invalid",
      jobDuties: duties || null,
      occupationHint,
    };
  }

  // Corpus code selected as hint alongside a free title
  if (rawId && OCCUPATION_MAP[rawId.toUpperCase()]) {
    return {
      jobId: CUSTOM_JOB_ID,
      jobTitle: title,
      job: title,
      jobSource: "freeText",
      jobDuties: duties || null,
      occupationHint: rawId.toUpperCase(),
    };
  }

  return {
    jobId: CUSTOM_JOB_ID,
    jobTitle: title,
    job: title,
    jobSource: rawId === CUSTOM_JOB_ID ? "custom" : "freeText",
    jobDuties: duties || null,
    occupationHint,
  };
}

/**
 * Queue / store key fragment — exact title so custom jobs never mix.
 * @param {string} jobTitle
 */
export function jobQueueKey(jobTitle = "") {
  return String(jobTitle || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .slice(0, 80);
}

/**
 * Whether the job needs an optional duties clarification prompt.
 * @param {{ jobId?: string|null, jobTitle?: string, jobDuties?: string|null }} job
 */
export function needsJobDutiesHint(job = {}) {
  if (job.jobDuties?.trim()) return false;
  const t = String(job.jobTitle || "").trim();
  if (!t) return true;
  return t.length < 4 || /^(일|직업|직무|회사|일반|기타)$/.test(t);
}

/**
 * §7 audit IDs = product suggestions ∪ (optional) corpus hints for search tests.
 * Free-text / custom is a separate path.
 */
export function occupationAuditIds() {
  return listProductHopeJobs().map((o) => o.id).sort();
}

export function corpusOccupationIds() {
  return Object.keys(OCCUPATION_MAP).sort();
}

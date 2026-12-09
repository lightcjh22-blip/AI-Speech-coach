/**
 * Canonical hope-job choices for interview onboarding (§2).
 * IDs align with AI Hub 71592 occupation codes — do not shrink this list.
 * Custom titles stay verbatim; never collapse to 「기타」.
 */

import { OCCUPATION_MAP } from "./aihubInterview.js";

/** @typedef {{ id: string, label: string, labelEn: string, aliases: string[] }} OccupationOption */

/**
 * Selectable occupation IDs shown in UI (union of product + AI Hub codes).
 * @returns {OccupationOption[]}
 */
export function listOccupations() {
  return Object.values(OCCUPATION_MAP).map((info) => ({
    id: info.code,
    label: info.ko,
    labelEn: info.en,
    aliases: [...(info.aliases || [])],
  }));
}

export const CUSTOM_JOB_ID = "custom";

/**
 * Resolve session job fields from UI / API input.
 * Preset: jobId = BM|SM|…, jobTitle = Korean label (or override detail).
 * Custom: jobId = "custom", jobTitle = exact user string (never 「기타」).
 *
 * @param {{
 *   jobId?: string,
 *   job?: string,
 *   jobTitle?: string,
 *   jobDuties?: string
 * }} input
 */
export function resolveJobSelection(input = {}) {
  const rawId = String(input.jobId || "").trim();
  const rawTitle = String(input.jobTitle || input.job || "").trim();
  const duties = String(input.jobDuties || "").trim().slice(0, 300);

  if (rawId && rawId !== CUSTOM_JOB_ID && OCCUPATION_MAP[rawId.toUpperCase()]) {
    const code = rawId.toUpperCase();
    const info = OCCUPATION_MAP[code];
    // Allow a more specific title under a preset bucket without collapsing identity
    const title = rawTitle && rawTitle !== info.ko && rawTitle !== "기타" ? rawTitle : info.ko;
    return {
      jobId: code,
      jobTitle: title.slice(0, 80),
      job: title.slice(0, 80),
      jobSource: "preset",
      jobDuties: duties || null,
      occupationHint: code,
    };
  }

  // Direct custom entry — keep exact title; never rewrite to 기타 / nearest bucket label
  const title = (rawTitle || "").slice(0, 80);
  if (!title || title === "기타") {
    return {
      jobId: null,
      jobTitle: "",
      job: "",
      jobSource: "invalid",
      jobDuties: duties || null,
      occupationHint: null,
    };
  }

  return {
    jobId: CUSTOM_JOB_ID,
    jobTitle: title,
    job: title,
    jobSource: "custom",
    jobDuties: duties || null,
    // Search hint only — does not replace jobTitle in queue/GPT/take
    occupationHint: null,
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
  if (job.jobId && job.jobId !== CUSTOM_JOB_ID) return false;
  const t = String(job.jobTitle || "").trim();
  if (!t) return true;
  // Short / vague custom titles
  return t.length < 4 || /^(일|직업|직무|회사|일반|기타)$/.test(t);
}

/**
 * Snapshot of IDs for §7 acceptance (union of catalog vs UI).
 */
export function occupationAuditIds() {
  return listOccupations().map((o) => o.id).sort();
}

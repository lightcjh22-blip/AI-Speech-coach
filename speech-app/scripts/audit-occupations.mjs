#!/usr/bin/env node
/**
 * §7 occupation matrix — issues one interview Q/A per catalog id + custom samples.
 * Uses the same generateScripts path as UI refill (not a hardcoded name loop for ids).
 * Marks GPT live vs local/fallback honestly.
 *
 * Usage:
 *   AIHUB_INTERVIEW_DIR=... node scripts/audit-occupations.mjs
 *   npm run audit:occupations
 */

import { listOccupations, CUSTOM_JOB_ID } from "../lib/occupations.js";
import { generateScripts } from "../lib/scriptGen.js";
import { clearAihubCache } from "../lib/aihubInterview.js";

const CUSTOM_SAMPLES = [
  "바리스타",
  "병원 원무과 접수",
  "응급구조사",
  "물류센터 피킹 담당",
];

function hasLlm() {
  return Boolean(process.env.OPENAI_API_KEY?.trim());
}

function row(r) {
  return {
    jobId: r.jobId,
    inputTitle: r.inputTitle,
    hitMiss: r.hitMiss,
    caseId: r.caseId || "",
    generationSource: r.generationSource || "",
    question: r.question || "",
    answer: r.answer || "",
    jobTitlePreserved: r.jobTitlePreserved,
    notes: r.notes || "",
  };
}

async function issueOne(sel) {
  clearAihubCache();
  const items = await generateScripts({
    situation: "면접",
    mode: "read",
    jobId: sel.jobId,
    jobTitle: sel.jobTitle,
    jobSource: sel.jobSource,
    occupationHint: sel.occupationHint,
    jobDuties: sel.jobDuties || "",
    experience: "신입",
  });
  const first = items[0] || {};
  const hitMiss = first.searchSource?.status === "hit" ? "hit" : "miss";
  const titleOk = first.jobTitle === sel.jobTitle && first.jobTitle !== "기타";
  const specific =
    Boolean(first.question) &&
    Boolean(first.answer) &&
    !/오늘 말씀은 다른 상황|필요한 말은 뒤에서|몇 번째 예시로/.test(
      `${first.question} ${first.answer}`
    );
  return row({
    jobId: sel.jobId,
    inputTitle: sel.jobTitle,
    hitMiss,
    caseId: first.searchSource?.caseId || first.aihubCaseId || "",
    generationSource: first.generationSource || first.source || "",
    question: first.question,
    answer: first.answer,
    jobTitlePreserved: titleOk,
    notes: [
      hasLlm() ? "llm=live_key_present" : "llm=absent_local_or_fallback",
      first.commonPractice ? "common_practice" : "",
      specific ? "qa_present" : "qa_weak",
      first.corpus === "aihub:71592" ? "corpus=aihub:71592" : "corpus=none",
    ]
      .filter(Boolean)
      .join("; "),
  });
}

async function main() {
  const results = [];
  for (const occ of listOccupations()) {
    results.push(
      await issueOne({
        jobId: occ.id,
        jobTitle: occ.label,
        jobSource: "preset",
        occupationHint: occ.id,
      })
    );
  }
  for (const title of CUSTOM_SAMPLES) {
    results.push(
      await issueOne({
        jobId: CUSTOM_JOB_ID,
        jobTitle: title,
        jobSource: "custom",
        occupationHint: null,
        jobDuties: `${title} 관련 실무`,
      })
    );
  }

  const header = [
    "jobId",
    "inputTitle",
    "hit/miss",
    "caseId",
    "generationSource",
    "jobTitlePreserved",
    "question",
    "answer",
    "notes",
  ];
  console.log(header.join("\t"));
  for (const r of results) {
    console.log(
      [
        r.jobId,
        r.inputTitle,
        r.hitMiss,
        r.caseId,
        r.generationSource,
        r.jobTitlePreserved,
        r.question.replace(/\s+/g, " ").slice(0, 120),
        r.answer.replace(/\s+/g, " ").slice(0, 160),
        r.notes,
      ].join("\t")
    );
  }

  const payload = {
    generatedAt: new Date().toISOString(),
    llmKeyPresent: hasLlm(),
    aihubDir: process.env.AIHUB_INTERVIEW_DIR || "(default data/aihub-interview)",
    catalogIds: listOccupations().map((o) => o.id),
    results,
  };
  console.log("\n---JSON---");
  console.log(JSON.stringify(payload, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

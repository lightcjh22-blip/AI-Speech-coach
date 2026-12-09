#!/usr/bin/env node
/**
 * §7 occupation matrix with guideline4 classification.
 *
 * Usage:
 *   npm run audit:occupations
 *   node scripts/audit-occupations.mjs --job "바리스타" --duties "에스프레소 추출과 고객 응대"
 *   node scripts/audit-occupations.mjs --job "교육 직무" --duties "학원 수업 기획" --job "응급구조사" --duties "현장 응급 처치"
 *
 * Multiple --job / --duties pairs: duties attach to the preceding job.
 * Without --job flags, audits product hope-job suggestions + default customs.
 */

import {
  listProductHopeJobs,
  listCorpusSearchHints,
  hopeJobPreservationReport,
  CUSTOM_JOB_ID,
} from "../lib/occupations.js";
import { generateScripts } from "../lib/scriptGen.js";
import { clearAihubCache, assessCaseWorkRelevance, jobMatchTokens } from "../lib/aihubInterview.js";

function hasLlm() {
  return Boolean(process.env.OPENAI_API_KEY?.trim());
}

function parseArgs(argv) {
  const customs = [];
  let cur = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--job" && argv[i + 1]) {
      cur = { jobTitle: argv[++i], jobDuties: "" };
      customs.push(cur);
    } else if (a === "--duties" && argv[i + 1] && cur) {
      cur.jobDuties = argv[++i];
    } else if (a === "--skip-product") {
      customs.skipProduct = true;
    }
  }
  return customs;
}

function classifyRow(first, { llm }) {
  const gen = first.generationSource || first.source || "";
  if (llm && (gen === "gpt" || gen === "gpt_with_aihub_case")) {
    return "GPT 맞춤 발급 확인";
  }
  if (!llm && (gen === "aihub_local" || gen === "fallback" || first.source === "aihub" || first.source === "fallback")) {
    return "로컬 검증";
  }
  // API wired / title preserved / search status only
  return "연결 확인";
}

function judgmentPhrases(question = "", answer = "") {
  const blob = `${question} ${answer}`;
  const cues = [
    "먼저",
    "확인",
    "안내",
    "판단",
    "대응",
    "조치",
    "우선",
    "해결",
    "고객",
    "환자",
    "학생",
    "수업",
    "응급",
    "분석",
    "협업",
  ];
  return cues.filter((c) => blob.includes(c));
}

async function issueOne(sel) {
  clearAihubCache();
  const generatorInput = {
    situation: "면접",
    mode: "read",
    jobId: sel.jobId,
    jobTitle: sel.jobTitle,
    jobSource: sel.jobSource,
    occupationHint: sel.occupationHint || null,
    jobDuties: sel.jobDuties || "",
    experience: "신입",
  };
  const items = await generateScripts(generatorInput);
  const first = items[0] || {};
  const hitMiss = first.searchSource?.status === "hit" ? "hit" : "miss";
  const tokens = jobMatchTokens(`${sel.jobTitle} ${sel.jobDuties || ""}`);
  const llm = hasLlm();
  const classification = classifyRow(first, { llm });
  return {
    jobId: sel.jobId,
    uiHopeJob: sel.uiHopeJob || sel.jobTitle,
    generatorJobTitle: first.jobTitle || generatorInput.jobTitle,
    generatorPayload: generatorInput,
    hitMiss,
    caseId: first.searchSource?.caseId || first.aihubCaseId || "",
    searchReason: first.searchSource?.reason || "",
    relevanceEvidence: first.searchSource?.relevanceEvidence || [],
    generationSource: first.generationSource || first.source || "",
    question: first.question || "",
    answer: first.answer || "",
    judgmentPhrases: judgmentPhrases(first.question, first.answer),
    jobTitlePreserved: first.jobTitle === sel.jobTitle && first.jobTitle !== "기타",
    classification,
    commonPractice: Boolean(first.commonPractice),
    notes: [
      llm ? "llm=key_present" : "llm=absent",
      first.corpus === "aihub:71592" ? "corpus=aihub:71592" : "corpus=none",
      // Never label aihub_local as GPT 맞춤
      classification === "GPT 맞춤 발급 확인" ? "" : `class=${classification}`,
    ]
      .filter(Boolean)
      .join("; "),
  };
}

async function main() {
  const argvCustoms = parseArgs(process.argv.slice(2));
  const results = [];
  const preservation = hopeJobPreservationReport();

  if (!argvCustoms.skipProduct && argvCustoms.length === 0) {
    for (const occ of listProductHopeJobs()) {
      results.push(
        await issueOne({
          jobId: CUSTOM_JOB_ID,
          jobTitle: occ.label,
          jobSource: "product",
          uiHopeJob: occ.label,
          occupationHint: null,
        })
      );
    }
    // Also exercise corpus hints as search metadata (not product catalog)
    for (const hint of listCorpusSearchHints()) {
      results.push(
        await issueOne({
          jobId: hint.id,
          jobTitle: hint.label,
          jobSource: "corpusHint",
          uiHopeJob: `검색힌트:${hint.label}`,
          occupationHint: hint.id,
        })
      );
    }
    const defaultCustoms = [
      { jobTitle: "바리스타", jobDuties: "에스프레소 추출과 고객 응대" },
      { jobTitle: "교육 직무", jobDuties: "학원 수업 기획과 학습자 상담" },
      { jobTitle: "응급구조사", jobDuties: "응급 현장 구조와 이송" },
    ];
    for (const c of defaultCustoms) {
      results.push(
        await issueOne({
          jobId: CUSTOM_JOB_ID,
          jobTitle: c.jobTitle,
          jobDuties: c.jobDuties,
          jobSource: "custom",
          uiHopeJob: c.jobTitle,
        })
      );
    }
  }

  for (const c of argvCustoms) {
    if (!c?.jobTitle) continue;
    results.push(
      await issueOne({
        jobId: CUSTOM_JOB_ID,
        jobTitle: c.jobTitle,
        jobDuties: c.jobDuties || "",
        jobSource: "custom",
        uiHopeJob: c.jobTitle,
      })
    );
  }

  const payload = {
    generatedAt: new Date().toISOString(),
    llmKeyPresent: hasLlm(),
    aihubDir: process.env.AIHUB_INTERVIEW_DIR || "(default data/aihub-interview)",
    preservation,
    productHopeJobs: listProductHopeJobs(),
    corpusSearchHints: listCorpusSearchHints().map((h) => h.id),
    results,
  };

  console.log(
    [
      "classification",
      "jobId",
      "uiHopeJob",
      "generatorJobTitle",
      "hit/miss",
      "caseId",
      "generationSource",
      "relevanceEvidence",
      "judgmentPhrases",
      "question",
      "answer",
    ].join("\t")
  );
  for (const r of results) {
    console.log(
      [
        r.classification,
        r.jobId,
        r.uiHopeJob,
        r.generatorJobTitle,
        r.hitMiss,
        r.caseId,
        r.generationSource,
        (r.relevanceEvidence || []).join("|"),
        (r.judgmentPhrases || []).join("|"),
        r.question.replace(/\s+/g, " "),
        r.answer.replace(/\s+/g, " "),
      ].join("\t")
    );
  }
  console.log("\n---JSON---");
  console.log(JSON.stringify(payload, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

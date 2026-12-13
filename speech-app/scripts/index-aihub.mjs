#!/usr/bin/env node
/**
 * Index AI Hub 71592 interview label zips (JSON only — no WAV extract).
 *
 * Usage:
 *   node scripts/index-aihub.mjs [--zips DIR] [--out DIR] [--limit N]
 *
 * Env:
 *   AIHUB_ZIP_DIR — default zip folder
 *   AIHUB_INTERVIEW_DIR / SPEECH_DATA_DIR — output root (…/aihub-interview)
 */

import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
// Prefer unzipping via Python (stdlib zipfile) — handles leading-slash zip paths.
import {
  parseLabelRecord,
  resolveAihubDir,
  OCCUPATION_MAP,
  classifyQuestionType,
} from "../lib/aihubInterview.js";

function parseArgs(argv) {
  const out = { zips: null, outDir: null, limit: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--zips") out.zips = argv[++i];
    else if (a === "--out") out.outDir = argv[++i];
    else if (a === "--limit") out.limit = Number(argv[++i]);
  }
  return out;
}

function defaultZipDirs() {
  const env = process.env.AIHUB_ZIP_DIR?.trim();
  if (env) return [env];
  return [
    "/cursor/stores/self/uploads",
    "/cursor/stores/bc-99ebea1e-1be6-47ec-a334-9451d5b852e8/internal/aihub-zips",
  ];
}

function listZips(dirs) {
  const found = new Map();
  for (const dir of dirs) {
    if (!dir || !fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir, { recursive: true })) {
      const name = path.basename(entry);
      if (!/^(VL|TL)_.*\.zip$/i.test(name)) continue;
      const full = path.join(dir, entry);
      const st = fs.statSync(full);
      if (!st.size) continue;
      // Prefer uploads copy when duplicate names exist
      if (!found.has(name) || dir.includes("/uploads")) found.set(name, full);
    }
  }
  return [...found.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

function extractJsonFromZip(zipPath) {
  const py = `
import zipfile, json, sys
zp = sys.argv[1]
out = []
with zipfile.ZipFile(zp) as zf:
    for name in zf.namelist():
        if not name.lower().endswith('.json') or name.endswith('/'):
            continue
        try:
            raw = zf.read(name)
            data = json.loads(raw.decode('utf-8'))
        except Exception as e:
            out.append({"__error__": "json_parse", "entry": name, "detail": str(e)})
            continue
        out.append({"__entry__": name, "data": data})
print(json.dumps(out, ensure_ascii=False))
`;
  const res = spawnSync(process.env.PYTHON_BIN || (process.platform === 'win32' ? 'python' : 'python3'), ["-c", py, zipPath], {
    env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    maxBuffer: 256 * 1024 * 1024,
    encoding: "utf8",
  });
  if (res.status !== 0) {
    throw new Error(`zip read failed: ${zipPath}: ${res.stderr || res.error}`);
  }
  return JSON.parse(res.stdout);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const zipDirs = args.zips ? [args.zips] : defaultZipDirs();
  const outDir = args.outDir ? path.resolve(args.outDir) : resolveAihubDir();
  const shardsDir = path.join(outDir, "shards");

  await fsp.mkdir(shardsDir, { recursive: true });
  // Clear old shards
  for (const name of await fsp.readdir(shardsDir)) {
    if (name.endsWith(".jsonl")) await fsp.unlink(path.join(shardsDir, name));
  }

  const zips = listZips(zipDirs);
  if (!zips.length) {
    console.error("No VL_/TL_ zip files found in", zipDirs.join(", "));
    process.exit(1);
  }

  /** @type {Map<string, import('node:fs').WriteStream>} */
  const streams = new Map();
  const seenIds = new Set();
  const stats = {
    zipsRead: 0,
    zipsSkippedEmpty: 0,
    read: 0,
    valid: 0,
    excluded: {},
    byOccupation: {},
    byExperience: {},
    byQuestionType: {},
    sampleCaseId: null,
  };

  function bumpExcluded(reason) {
    stats.excluded[reason] = (stats.excluded[reason] || 0) + 1;
  }

  function streamFor(occ, exp) {
    const key = `${occ}_${exp}`;
    if (!streams.has(key)) {
      const fp = path.join(shardsDir, `${key}.jsonl`);
      streams.set(key, fs.createWriteStream(fp, { flags: "w", encoding: "utf8" }));
    }
    return streams.get(key);
  }

  let limited = false;
  for (const [name, zipPath] of zips) {
    if (limited) break;
    stats.zipsRead += 1;
    process.stderr.write(`indexing ${name}…\n`);
    let records;
    try {
      records = extractJsonFromZip(zipPath);
    } catch (err) {
      bumpExcluded("zip_read_error");
      console.error(err.message || err);
      continue;
    }

    for (const rec of records) {
      if (args.limit != null && stats.valid >= args.limit) {
        limited = true;
        break;
      }
      stats.read += 1;
      if (rec.__error__) {
        bumpExcluded(rec.__error__);
        continue;
      }
      const entry = rec.__entry__;
      const parsed = parseLabelRecord(rec.data, { zip: name, entry });
      if (!parsed.ok) {
        bumpExcluded(parsed.reason);
        continue;
      }
      const c = parsed.case;
      if (seenIds.has(c.id)) {
        bumpExcluded("duplicate_id");
        continue;
      }
      seenIds.add(c.id);
      // Ensure questionType present (parse already sets it)
      c.questionType = c.questionType || classifyQuestionType(c.question);

      streamFor(c.occupation, c.experience).write(`${JSON.stringify(c)}\n`);
      stats.valid += 1;
      stats.byOccupation[c.occupation] = (stats.byOccupation[c.occupation] || 0) + 1;
      stats.byExperience[c.experience] = (stats.byExperience[c.experience] || 0) + 1;
      stats.byQuestionType[c.questionType] = (stats.byQuestionType[c.questionType] || 0) + 1;
      if (!stats.sampleCaseId) stats.sampleCaseId = c.id;
    }
  }

  await Promise.all(
    [...streams.values()].map(
      (s) =>
        new Promise((resolve, reject) => {
          s.end(() => resolve());
          s.on("error", reject);
        })
    )
  );

  const meta = {
    ready: true,
    corpus: "aihub:71592",
    builtAt: new Date().toISOString(),
    zipDirs,
    zips: zips.map(([n]) => n),
    read: stats.read,
    valid: stats.valid,
    excluded: stats.excluded,
    byOccupation: stats.byOccupation,
    byExperience: stats.byExperience,
    byQuestionType: stats.byQuestionType,
    sampleCaseId: stats.sampleCaseId,
    occupationMap: Object.fromEntries(
      Object.entries(OCCUPATION_MAP).map(([k, v]) => [k, { en: v.en, ko: v.ko }])
    ),
    note: "Labels only. WAV not extracted. Do not commit this directory.",
  };

  await fsp.writeFile(path.join(outDir, "meta.json"), JSON.stringify(meta, null, 2));
  await fsp.writeFile(path.join(outDir, "stats.json"), JSON.stringify(stats, null, 2));

  console.log(JSON.stringify({ outDir, ...stats }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

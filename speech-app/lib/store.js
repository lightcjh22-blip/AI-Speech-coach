/**
 * Simple JSON file store for users + session history.
 * Accumulated summaries feed later coaching turns (context, not model training).
 */

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.SPEECH_DATA_DIR || path.join(__dirname, "..", "data");
const STORE_PATH = path.join(DATA_DIR, "store.json");

/** @typedef {{ age: string, job: string, situation: string }} Profile */
/** @typedef {{
 *   id: string,
 *   createdAt: string,
 *   script: string,
 *   transcript: string,
 *   feedbackText: string,
 *   habits: string[],
 *   clipLabels: string[],
 *   mode: "live" | "fallback"
 * }} SessionTurn */
/** @typedef {{
 *   id: string,
 *   profile: Profile,
 *   createdAt: string,
 *   updatedAt: string,
 *   turns: SessionTurn[],
 *   habitSummary: string
 * }} UserRecord */

/** @type {{ users: Record<string, UserRecord> } | null} */
let cache = null;
let writeChain = Promise.resolve();

async function ensureDir() {
  await fs.mkdir(DATA_DIR, { recursive: true });
}

async function readStore() {
  if (cache) return cache;
  await ensureDir();
  try {
    const raw = await fs.readFile(STORE_PATH, "utf8");
    cache = JSON.parse(raw);
  } catch {
    cache = { users: {} };
  }
  if (!cache.users) cache.users = {};
  return cache;
}

function scheduleWrite() {
  writeChain = writeChain.then(async () => {
    await ensureDir();
    const payload = JSON.stringify(cache, null, 2);
    await fs.writeFile(STORE_PATH, payload, "utf8");
  }).catch((err) => {
    console.error("[store] write failed", err);
  });
  return writeChain;
}

/**
 * @param {string} userId
 * @param {Profile} profile
 * @returns {Promise<UserRecord>}
 */
export async function upsertUser(userId, profile) {
  const store = await readStore();
  const now = new Date().toISOString();
  const existing = store.users[userId];
  if (existing) {
    existing.profile = profile;
    existing.updatedAt = now;
  } else {
    store.users[userId] = {
      id: userId,
      profile,
      createdAt: now,
      updatedAt: now,
      turns: [],
      habitSummary: "",
    };
  }
  await scheduleWrite();
  return store.users[userId];
}

/**
 * @param {string} userId
 * @returns {Promise<UserRecord | null>}
 */
export async function getUser(userId) {
  const store = await readStore();
  return store.users[userId] || null;
}

/**
 * Prior habit context for prompting (last N turns + rolling summary).
 * @param {string} userId
 * @param {number} [limit]
 */
export async function getPriorContext(userId, limit = 5) {
  const user = await getUser(userId);
  if (!user) {
    return { habitSummary: "", recentTurns: [] };
  }
  const recentTurns = user.turns.slice(-limit).map((t) => ({
    script: t.script,
    habits: t.habits,
    feedbackText: t.feedbackText,
    createdAt: t.createdAt,
  }));
  return {
    habitSummary: user.habitSummary || "",
    recentTurns,
    profile: user.profile,
  };
}

/**
 * @param {string} userId
 * @param {Omit<SessionTurn, "id" | "createdAt"> & { id?: string }} turn
 */
export async function appendTurn(userId, turn) {
  const store = await readStore();
  const user = store.users[userId];
  if (!user) throw new Error("user not found");

  const record = {
    id: turn.id || `turn_${Date.now()}`,
    createdAt: new Date().toISOString(),
    script: turn.script,
    transcript: turn.transcript,
    feedbackText: turn.feedbackText,
    habits: turn.habits || [],
    clipLabels: turn.clipLabels || [],
    mode: turn.mode || "fallback",
  };
  user.turns.push(record);
  user.updatedAt = record.createdAt;

  // Roll a short habit summary from the last few turns (for next prompts).
  const recentHabits = user.turns
    .slice(-6)
    .flatMap((t) => t.habits)
    .filter(Boolean);
  const unique = [...new Set(recentHabits)].slice(0, 8);
  if (unique.length) {
    user.habitSummary = `반복 관찰: ${unique.join("; ")}`;
  }

  await scheduleWrite();
  return record;
}

/**
 * @param {string} userId
 */
export async function listHistory(userId) {
  const user = await getUser(userId);
  if (!user) return { turns: [], habitSummary: "", profile: null };
  return {
    profile: user.profile,
    habitSummary: user.habitSummary,
    turns: user.turns.map((t) => ({
      id: t.id,
      createdAt: t.createdAt,
      script: t.script,
      transcript: t.transcript,
      feedbackText: t.feedbackText,
      habits: t.habits,
      clipLabels: t.clipLabels,
      mode: t.mode,
    })),
  };
}

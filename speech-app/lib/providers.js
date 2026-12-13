/**
 * Provider facade — ElevenLabs STT/TTS preferred, OpenAI GPT for coach/scripts.
 */

import * as sttMod from "./stt.js";
import * as openaiCoach from "./coach.js";
import { hasElevenLabs } from "./elevenlabs.js";
import { hasEtri, etriEnabled } from "./etri.js";
import { parselmouthAvailable } from "./acoustics.js";

function envFlag(name) {
  return Boolean(process.env[name]?.trim());
}

/** True when a resolvable ANALYSIS_WORKER_URL is set (coach self-URL rewrites to acoustics). */
export function analysisWorkerConfigured() {
  // Lazy import avoided — keep sync: URL present is enough for status; resolve may rewrite.
  return Boolean(process.env.ANALYSIS_WORKER_URL?.trim());
}

/**
 * Public health / session status — boolean key flags only (no URLs, no secret values).
 * @returns {object}
 */
export function providerStatus() {
  const stt = sttMod.sttBackend();
  const liveStt = stt === "elevenlabs" || stt === "openai";
  const liveLlm = openaiCoach.hasLiveLlm();
  const keys = {
    elevenlabs: hasElevenLabs(),
    openai: envFlag("OPENAI_API_KEY"),
    etri: hasEtri(),
    session: envFlag("SESSION_SECRET"),
  };
  let mode = "fallback";
  if (liveStt && liveLlm) mode = "live";
  else if (liveStt || liveLlm) mode = "partial";
  const analysisWorker = analysisWorkerConfigured();
  return {
    stt,
    llm: liveLlm ? "openai" : "mock",
    tts: keys.elevenlabs ? "elevenlabs" : "unavailable",
    etri: !etriEnabled() ? 'disabled' : keys.etri ? "configured" : "held",
    liveStt,
    liveLlm,
    mode,
    keys,
    // Legacy aliases used by the UI mode badge
    hasApiKey: keys.openai,
    hasElevenLabs: keys.elevenlabs,
    hasEtri: keys.etri,
    // Honest: deferred only when engines absent — callers must not treat as done
    formants: analysisWorker
      ? "worker_configured"
      : "praat_or_parselmouth_required",
    analysisWorker,
  };
}

/** Async health extras (Parselmouth probe). */
export async function providerStatusAsync() {
  const base = providerStatus();
  const pm = await parselmouthAvailable();
  return {
    ...base,
    parselmouth: pm,
    formants: pm
      ? "parselmouth_ready"
      : base.analysisWorker
        ? "worker_configured"
        : "praat_or_parselmouth_required",
  };
}

export async function transcribe(filePath, mimeType, scriptHint, opts) {
  return sttMod.transcribe(filePath, mimeType, scriptHint, opts);
}

export async function generateFeedback(input) {
  return openaiCoach.generateFeedback(input);
}

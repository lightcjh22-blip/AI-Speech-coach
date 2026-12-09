/**
 * Provider facade — ElevenLabs STT/TTS preferred, OpenAI GPT for coach/scripts.
 */

import * as sttMod from "./stt.js";
import * as openaiCoach from "./coach.js";
import { hasElevenLabs } from "./elevenlabs.js";
import { hasEtri } from "./etri.js";

function envFlag(name) {
  return Boolean(process.env[name]?.trim());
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
  return {
    stt,
    llm: liveLlm ? "openai" : "mock",
    tts: keys.elevenlabs ? "elevenlabs" : "unavailable",
    etri: keys.etri ? "configured" : "held",
    liveStt,
    liveLlm,
    mode,
    keys,
    // Legacy aliases used by the UI mode badge
    hasApiKey: keys.openai,
    hasElevenLabs: keys.elevenlabs,
    hasEtri: keys.etri,
    formants: "deferred_without_praat",
  };
}

export async function transcribe(filePath, mimeType, scriptHint, opts) {
  return sttMod.transcribe(filePath, mimeType, scriptHint, opts);
}

export async function generateFeedback(input) {
  return openaiCoach.generateFeedback(input);
}

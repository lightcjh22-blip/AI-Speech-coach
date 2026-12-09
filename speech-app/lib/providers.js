/**
 * Provider facade — ElevenLabs STT/TTS preferred, OpenAI GPT for coach/scripts.
 */

import * as sttMod from "./stt.js";
import * as openaiCoach from "./coach.js";
import { hasElevenLabs } from "./elevenlabs.js";
import { hasEtri, etriApiUrl } from "./etri.js";

/**
 * @returns {object}
 */
export function providerStatus() {
  const stt = sttMod.sttBackend();
  const liveStt = stt === "elevenlabs" || stt === "openai";
  const liveLlm = openaiCoach.hasLiveLlm();
  let mode = "fallback";
  if (liveStt && liveLlm) mode = "live";
  else if (liveStt || liveLlm) mode = "partial";
  return {
    stt,
    llm: liveLlm ? "openai" : "mock",
    tts: hasElevenLabs() ? "elevenlabs" : "unavailable",
    etri: hasEtri() ? "configured" : "held",
    etriUrl: etriApiUrl(),
    liveStt,
    liveLlm,
    mode,
    hasApiKey: Boolean(process.env.OPENAI_API_KEY?.trim()),
    hasElevenLabs: hasElevenLabs(),
    hasEtri: hasEtri(),
    formants: "deferred_without_praat",
  };
}

export async function transcribe(filePath, mimeType, scriptHint, opts) {
  return sttMod.transcribe(filePath, mimeType, scriptHint, opts);
}

export async function generateFeedback(input) {
  return openaiCoach.generateFeedback(input);
}

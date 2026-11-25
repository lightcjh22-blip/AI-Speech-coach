/**
 * Provider facade — swap STT / coach backends without touching routes.
 * Current: OpenAI Whisper + Chat when OPENAI_API_KEY is set; else mock.
 *
 * To add another vendor (Groq, Deepgram, …):
 *   1. Implement transcribe / generateFeedback with the same return shapes
 *   2. Branch here on SPEECH_STT_PROVIDER / SPEECH_LLM_PROVIDER
 */

import * as openaiStt from "./stt.js";
import * as openaiCoach from "./coach.js";

const sttProvider = (process.env.SPEECH_STT_PROVIDER || "openai").toLowerCase();
const llmProvider = (process.env.SPEECH_LLM_PROVIDER || "openai").toLowerCase();

/**
 * @returns {{ stt: string, llm: string, liveStt: boolean, liveLlm: boolean, mode: "live" | "fallback" | "partial" }}
 */
export function providerStatus() {
  const liveStt = openaiStt.hasLiveStt() && sttProvider === "openai";
  const liveLlm = openaiCoach.hasLiveLlm() && llmProvider === "openai";
  let mode = "fallback";
  if (liveStt && liveLlm) mode = "live";
  else if (liveStt || liveLlm) mode = "partial";
  return {
    stt: sttProvider,
    llm: llmProvider,
    liveStt,
    liveLlm,
    mode,
    hasApiKey: Boolean(process.env.OPENAI_API_KEY?.trim()),
  };
}

/**
 * @param {string} filePath
 * @param {string} [mimeType]
 * @param {string} [scriptHint]
 */
export async function transcribe(filePath, mimeType, scriptHint) {
  // Future: if (sttProvider === "groq") return groq.transcribe(...)
  return openaiStt.transcribe(filePath, mimeType, scriptHint);
}

/**
 * @param {Parameters<typeof openaiCoach.generateFeedback>[0]} input
 */
export async function generateFeedback(input) {
  // Future: if (llmProvider === "anthropic") return anthropic.generateFeedback(...)
  return openaiCoach.generateFeedback(input);
}

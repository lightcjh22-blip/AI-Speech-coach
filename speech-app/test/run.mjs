import { spawnSync } from 'node:child_process';
for (const file of ['pipeline','security','feedback-profile','recording-replay','practice-goals','personalized-practice','mobile-flow','script-language','profile-ui','analysis-failure','measurement-details','without-etri','gemini','gemini-http','hard-reset','focus-report']) {
  const result = spawnSync(process.execPath, [`test/${file}.test.js`], { stdio: 'inherit',
    env: { ...process.env, SESSION_SECRET: 'isolated-test-session-secret-32characters', OPENAI_API_KEY: '', ELEVENLABS_API_KEY: '', ETRI_ACCESS_KEY: '', ETRI_ENABLED: 'false', GEMINI_AUDIO_ENABLED:'false', GEMINI_API_KEY:'' } });
  if (result.status !== 0) process.exit(result.status || 1);
}

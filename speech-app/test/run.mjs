import { spawnSync } from 'node:child_process';
for (const file of ['pipeline','security','feedback-profile','recording-replay','practice-goals','personalized-practice','mobile-flow','script-language','profile-ui','analysis-failure','measurement-details']) {
  const result = spawnSync(process.execPath, [`test/${file}.test.js`], { stdio: 'inherit',
    env: { ...process.env, SESSION_SECRET: 'isolated-test-session-secret-32characters', OPENAI_API_KEY: '', ELEVENLABS_API_KEY: '', ETRI_ACCESS_KEY: '' } });
  if (result.status !== 0) process.exit(result.status || 1);
}

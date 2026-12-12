import 'dotenv/config';

import { completeChat } from '../src/shared/rag/generate';

async function main() {
  const reply = await completeChat([
    {
      role: 'system',
      content: 'Reply in one short sentence.',
    },
    {
      role: 'user',
      content: 'Say hello.',
    },
  ]);

  const ok = reply.trim().length > 0;

  // console.log('model:', process.env.OPENROUTER_CHAT_MODEL);
  // console.log('reply:', reply);
  // console.log('ok:', ok);

  if (!ok) {
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

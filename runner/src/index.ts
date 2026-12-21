import { runDeepAgent } from './agent';
import { loadConfig } from './config';

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const result = await runDeepAgent(config);
  if (!result.ok) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  const msg = error instanceof Error ? error.message : String(error);
  console.error(msg);
  process.exit(1);
});

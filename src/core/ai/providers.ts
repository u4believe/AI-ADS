/** The model providers the worker and the test set use, built from the environment in one place. */
import { anthropicProvider } from './anthropic.ts';
import { fakeProvider } from './fake.ts';
import type { Provider } from './gateway.ts';
import { openrouterProvider } from './openrouter.ts';

/**
 * OpenRouter (Qwen and other "vendor/model" ids) when OPENROUTER_API_KEY is set, and Anthropic for "claude-…" ids.
 * With fake: true, a stand-in model that answers everything with obviously fake text, for local clicking-through.
 */
export function providersFromEnv(opts: { fake?: boolean } = {}): Provider[] {
  if (opts.fake) return [fakeProvider()];
  const providers: Provider[] = [];
  if (process.env.OPENROUTER_API_KEY) providers.push(openrouterProvider());
  providers.push(anthropicProvider());
  return providers;
}

/** A gateway built from the environment, for AI work started from the web app (the back office). Throws a readable error if it is not set up. */
export async function gatewayFromEnv(db: import('../db.ts').Db) {
  const { createGateway, routingProblems } = await import('./gateway.ts');
  const fake = process.env.AIADS_FAKE_AI === '1' && process.env.NODE_ENV !== 'production';
  const providers = providersFromEnv({ fake });
  const problems = routingProblems(providers);
  if (problems.length) throw new AiNotSetUp(`The AI is not set up on this server: ${problems[0]}`);
  return createGateway(db, providers);
}
export class AiNotSetUp extends Error {}

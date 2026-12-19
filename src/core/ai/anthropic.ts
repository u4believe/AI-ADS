/** Claude, through the official SDK: the escalation model and the Critic. The API key stays on the server. */
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { EFFORT, ModelRefusal, type Provider, type ProviderRequest, type ProviderResult } from './gateway.ts';

/** Models that accept the server-side `fallbacks` parameter. Haiku has no server-side fallback. */
const SUPPORTS_FALLBACK = /^claude-(opus-5|opus-5-5|sonnet-5-5|fable-5)/;

export function anthropicProvider(client: Anthropic = new Anthropic()): Provider {
  return {
    name: 'anthropic',
    // Claude model ids, called directly (not through OpenRouter) so refusal fallbacks, strict output and caching work as built.
    serves: (model) => model.startsWith('claude-'),
    async complete(req: ProviderRequest): Promise<ProviderResult> {
      const withFallback = SUPPORTS_FALLBACK.test(req.model);
      // Streaming keeps long generations clear of HTTP timeouts; finalMessage() gathers the whole response.
      const stream = client.beta.messages.stream({
        model: req.model,
        max_tokens: req.maxTokens,
        // The system prompt is the same for every client at a given prompt version, so it is cached.
        system: [{ type: 'text', text: req.system, cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content: req.images?.length
          ? [...req.images.map((im) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: im.mime as 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif', data: im.base64 } })), { type: 'text' as const, text: req.user }]
          : req.user }],
        output_config: { effort: EFFORT[req.task], format: betaZodOutputFormat(req.schema) },
        // If the model declines on a safety classifier, the API reruns the request on a suitable fallback model.
        ...(withFallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
      });
      const message = await stream.finalMessage();
      if (message.stop_reason === 'refusal') {
        throw new ModelRefusal(message.stop_details?.explanation ?? message.stop_details?.category ?? 'declined');
      }
      if (message.stop_reason === 'max_tokens') throw new Error(`The ${req.task} output was cut off at ${req.maxTokens} tokens.`);
      const text = message.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
      let output: unknown = null;
      try {
        output = JSON.parse(text);
      } catch {
        output = { unparseable: text.slice(0, 5000) };
      }
      const u = message.usage;
      return {
        provider: 'anthropic',
        model: message.model,
        output,
        usage: { input: u.input_tokens, output: u.output_tokens, cacheWrite: u.cache_creation_input_tokens ?? 0, cacheRead: u.cache_read_input_tokens ?? 0 },
      };
    },
  };
}

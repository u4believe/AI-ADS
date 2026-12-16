/** End to end: launches the real stdio server and talks to it with the official MCP client. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { setup } from './helpers.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const { schema } = await setup();

async function connect(role: string) {
  const client = new Client({ name: 'aiads-test', version: '0.0.0' });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: ['--disable-warning=ExperimentalWarning', 'src/mcp/bin/platform-stdio.ts'],
    cwd: root,
    env: { ...(process.env as Record<string, string>), AIADS_DB_SCHEMA: schema, AIADS_CLIENT_ID: 'demo', AIADS_ROLE: role },
    stderr: 'ignore',
  }));
  return client;
}
const text = (result: any): string => result.content[0].text;

test('developer over MCP: reads the real profile, sees no owner-only tools', async () => {
  const client = await connect('developer');
  try {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    assert.ok(names.includes('get_business_profile') && names.includes('save_hooks'));
    for (const forbidden of ['approve_offer', 'approve_angles', 'add_pattern']) assert.ok(!names.includes(forbidden), forbidden);
    assert.equal(tools.find((t) => t.name === 'get_campaign')?.annotations?.readOnlyHint, true);
    assert.equal(tools.find((t) => t.name === 'start_campaign')?.annotations?.readOnlyHint, false);
    assert.ok(!tools.some((t) => JSON.stringify(t.inputSchema).includes('client_id')), 'no tool takes a client ID');

    const profile = JSON.parse(text(await client.callTool({ name: 'get_business_profile', arguments: {} })));
    assert.equal(profile.profile.business_name, 'Adunni Bags');

    const started = JSON.parse(text(await client.callTool({ name: 'start_campaign', arguments: { request_id: 'mcp-test-0001', goal: 'Test' } })));
    assert.match(started.campaign_id, /^cmp_/);

    // An owner-only tool is not reachable even when called by name.
    const sneaky = await client.callTool({ name: 'approve_offer', arguments: { campaign_id: started.campaign_id, offer_id: 'x', request_id: 'mcp-test-0002' } }).catch((e: Error) => ({ isError: true, content: [{ text: e.message }] }));
    assert.equal((sneaky as any).isError, true);

    // A refusal comes back as a readable tool error, not a crash.
    const early = await client.callTool({ name: 'get_campaign_package', arguments: { campaign_id: started.campaign_id } });
    assert.equal(early.isError, true);
    assert.match(text(early), /not ready/);

    const resources = (await client.listResources()).resources.map((r) => r.uri);
    assert.ok(resources.includes('aiads://guidelines/annotation') && resources.includes('aiads://guidelines/policy'));
    const policy = await client.readResource({ uri: 'aiads://guidelines/policy' });
    assert.match((policy.contents[0] as any).text, /guaranteed_results/);

    const prompts = (await client.listPrompts()).prompts.map((p) => p.name);
    assert.deepEqual(prompts.sort(), ['review_these_hooks', 'start_a_campaign']);
    const prompt = await client.getPrompt({ name: 'start_a_campaign', arguments: { goal: 'More orders' } });
    assert.match((prompt.messages[0]!.content as any).text, /STOP/);
  } finally {
    await client.close();
  }
});

test('each agent over MCP sees only its short list', async () => {
  const client = await connect('critic');
  try {
    const names = (await client.listTools()).tools.map((t) => t.name).sort();
    assert.deepEqual(names, ['check_similarity', 'get_campaign', 'get_policy_lessons', 'get_saturation', 'save_critic_scores', 'search_patterns']);
  } finally {
    await client.close();
  }
});

test('the stdio server refuses to start as the owner', async () => {
  await assert.rejects(connect('owner_ui'));
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { streamed } from '../src/web/file.ts';

test('a streamed file arrives whole and in order, in pieces; an empty one ends at once', async () => {
  const data = Uint8Array.from({ length: 700_001 }, (_, i) => i % 251);
  const pieces: Uint8Array[] = [];
  for await (const p of streamed(data)) pieces.push(p);
  assert.ok(pieces.length > 1);
  assert.deepEqual(Buffer.concat(pieces), Buffer.from(data));
  assert.equal((await new Response(streamed(new Uint8Array())).arrayBuffer()).byteLength, 0);
});

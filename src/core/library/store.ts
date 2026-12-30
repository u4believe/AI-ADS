/**
 * Where the pictures of ads Craft learns from are kept: a private bucket of their own (LEARNING_BUCKET, default
 * "craft-learning"), never the one with owners' files. It uses the media bucket's Supabase project unless
 * LEARNING_SUPABASE_URL names another, which then needs its own LEARNING_SUPABASE_SERVICE_ROLE_KEY.
 */
import { bucketConfig, objectStore } from '../../platform/objectstore.ts';

export const learningStore = objectStore(() => {
  const own = process.env.LEARNING_SUPABASE_URL?.trim();
  const bucket = process.env.LEARNING_BUCKET?.trim() || 'craft-learning';
  if (!own && bucket === (process.env.MEDIA_BUCKET?.trim() || 'craft-media')) throw new Error('LEARNING_BUCKET and MEDIA_BUCKET must be different: owners\' files are kept apart from what Craft learns from.');
  return own ? bucketConfig(own, process.env.LEARNING_SUPABASE_SERVICE_ROLE_KEY, bucket)
    : bucketConfig(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, bucket);
});

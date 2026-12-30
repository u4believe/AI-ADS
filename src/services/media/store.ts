/**
 * Where media keeps file bytes: a private Supabase Storage bucket (MEDIA_BUCKET, default "craft-media") when
 * SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are set, otherwise the database row.
 */
import { bucketConfig, objectStore } from '../../platform/objectstore.ts';

export type { Stored } from '../../platform/objectstore.ts';
export const { objectStorage, saveBytes, loadBytes, deleteBytes, ensureBucket } = objectStore(() =>
  bucketConfig(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, process.env.MEDIA_BUCKET?.trim() || 'craft-media'));

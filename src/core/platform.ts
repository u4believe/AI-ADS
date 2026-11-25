import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, type Db } from './db.ts';
import type { Platform } from './gate.ts';

export function openPlatform(db: Db = openDb()): Platform {
  return {
    db,
    exportDir: process.env.AIADS_EXPORT_DIR ?? join(tmpdir(), 'aiads-exports'),
    callsPerHour: Number(process.env.AIADS_CALLS_PER_HOUR ?? 300),
  };
}

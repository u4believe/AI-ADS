import { join } from 'node:path';

/*
 * /content and /migrations live in the project folder. The web app and every command run from it;
 * the command-line entry points change into it on start, so they also work when launched from elsewhere.
 * The paths are written out in full so the web build knows to ship these two folders.
 */
export const contentPath = (file: string) => join(process.cwd(), 'content', file);
export const migrationsDir = () => join(process.cwd(), 'migrations');

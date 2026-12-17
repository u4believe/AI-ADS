/**
 * Sends one test email through the provider in .env, to check the setup.
 *   npm run email-test -- you@example.com
 */
import { emailFromEnv } from './core/email.ts';

const to = process.argv[2];
if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(to)) {
  console.error('Usage: npm run email-test -- you@example.com');
  process.exit(1);
}
try {
  const provider = emailFromEnv();
  const app = process.env.NEXT_PUBLIC_APP_NAME ?? 'Craft';
  const r = await provider.send({
    to, subject: `${app}: test email`,
    text: `This is a test from ${app}. If you can read it, email is set up (${provider.name}).`,
    html: `<p>This is a test from <b>${app}</b>. If you can read it, email is set up (${provider.name}).</p>`,
  });
  console.log(provider.name === 'console' ? 'No email provider is set (EMAIL_PROVIDER), so it was printed above instead of sent.' : `Sent through ${r.provider}${r.id ? ` (${r.id})` : ''}. Check ${to}, including the spam folder.`);
} catch (err) {
  console.error(`Not sent: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
}

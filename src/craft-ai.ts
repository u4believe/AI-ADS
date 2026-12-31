/**
 * Craft's own AI, from the command line. It calls no AI provider and costs nothing.
 *
 *   npm run craft-ai -- status
 *   npm run craft-ai -- import-answers <export.json> [--told <questions.json>]   # the ads creator's answers from his page
 *   npm run craft-ai -- judge                                                    # guess, check earlier guesses, learn again
 *   npm run craft-ai -- written-by --account "MY ACCONT" --by human|mixed|ai|unknown
 *   npm run craft-ai -- words                                                    # wordings to check, as the AI would see them
 *   npm run craft-ai -- words --remove "Name One, Name Two" | --checked <key,key|all> --by "who checked"
 *
 * Runs against DATABASE_URL (and LEARNING_DATABASE_URL when set).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { importExpertAnswers, parseAnswers, withTold } from './core/craftai/expert.ts';
import { runJudge } from './core/craftai/judge.ts';
import { craftAiStatus } from './core/craftai/status.ts';
import { openDb } from './core/db.ts';
import { addClientDetails, markChecked, uncheckedWordings } from './core/library/client-details.ts';
import { learning, migrateAll } from './core/services.ts';

const [command, ...rest] = process.argv.slice(2);
const flag = (name: string) => (rest.includes(name) ? rest[rest.indexOf(name) + 1] : undefined);
const core = openDb();
let failed = false;
try {
  await migrateAll(core);
  const db = learning();
  switch (command) {
    case 'import-answers': {
      const file = rest[0];
      if (!file || file.startsWith('--')) throw new Error('Give the exported answers file.');
      let answers = parseAnswers(readFileSync(resolve(file), 'utf8'));
      const told = flag('--told');
      if (told) answers = withTold(answers, JSON.parse(readFileSync(resolve(told), 'utf8')).told ?? []);
      const r = await importExpertAnswers(db, answers);
      console.log(`✔ ${r.forAi} answers the AI will use, ${r.forTeam} kept for the team${r.removed ? `, ${r.removed} removed` : ''}`);
      for (const p of r.permission) console.log(`! Permission answer, to record yourself in Back office → Ad results:\n  ${p.question}\n  ${p.answer}`);
      for (const s of r.skipped) console.log(`✖ ${s}`);
      break;
    }
    case 'judge': {
      const j = await runJudge(db);
      console.log(`${j.trained ? '✔' : '•'} ${j.note}\n  ${j.newGuesses} new guesses, ${j.settled} earlier guesses checked`);
      break;
    }
    case 'words': {
      const names = flag('--remove');
      const keys = flag('--checked');
      const by = flag('--by');
      if ((names || keys) && !by) throw new Error('Say who checked, with --by.');
      if (names) console.log(`✔ removed wherever they appear: ${(await addClientDetails(db, names.split(','), by!)).join(', ')}`);
      if (keys) await markChecked(db, keys === 'all' ? (await uncheckedWordings(db)).map((w) => w.key) : keys.split(','), by!);
      const left = await uncheckedWordings(db);
      if (!names && !keys) for (const w of left) console.log(`\n── ${w.key} · ${w.ads} ads\n${[w.headline, w.text].filter(Boolean).join('\n')}`);
      console.log(`${left.length} wordings still to check`);
      break;
    }
    case 'written-by': {
      const by = flag('--by');
      if (!by || !['human', 'mixed', 'ai', 'unknown'].includes(by)) throw new Error('Give --by human, mixed, ai or unknown.');
      const n = await db.run('UPDATE meta_ad_accounts SET text_origin = ? WHERE account_label = ?', [by, flag('--account') ?? '']);
      if (!n) throw new Error('No connected account with that name.');
      console.log(`✔ ads from ${flag('--account')} are recorded as written by: ${by}`);
      break;
    }
    case 'status': case undefined: {
      const s = await craftAiStatus(core, db);
      console.log(`Training record   ${s.record.ads} ads with results · ${s.record.cleared} cleared for training · ${s.record.writer} also usable to train a writer
                  ${s.record.campaigns} owner campaigns recorded (${s.record.choices} choices, ${s.record.edits} with the owner's own edits), none used for training
Expert answers    ${s.expert.forAi} used by the AI · ${s.expert.forTeam} kept for the team
Judge (silent)    ${s.judge.version ? `version ${s.judge.version}, learned from ${s.judge.trainedOn} ads` : 'none yet'} · ${s.judge.live.ads} guesses checked, ${s.judge.live.waiting} waiting
                  ${s.judge.verdict}`);
      break;
    }
    default: throw new Error('Use: status, import-answers, judge, words or written-by.');
  }
} catch (err) {
  failed = true;
  console.error(`✖ ${err instanceof Error ? err.message : err}`);
}
await learning().close();
await core.close();
process.exit(failed ? 1 : 0);

/**
 * Imports real ad results, and shows what they say.
 *
 *   npm run import-ads -- drive [<folder link>]                     # everything in the shared Drive folder (default: AIADS_ADS_DRIVE_FOLDER)
 *   npm run import-ads -- results <file.csv|.xlsx> --account "MY ACCOUNT"
 *   npm run import-ads -- key <file.csv|.xlsx> --account "CLIENT ACCOUNT"
 *   npm run import-ads -- name-conversion --account "MY ACCONT" --indicator actions:offsite_conversion.custom.1833… --kind purchase --label "Partybox order"
 *   npm run import-ads -- answers <answers.json>                    # the ads creator's answers from the checklist page
 *   npm run import-ads -- report                                    # benchmarks, unmatched campaigns, unnamed conversions
 *
 * Safe to run again at any time: a file already imported is skipped, and newer exports update the days they cover.
 */
import { learning, migrateAll } from './core/services.ts';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { benchmarks, campaignSummaries } from './core/adresults/benchmarks.ts';
import { importDriveFolder } from './core/adresults/drive.ts';
import { ImportError, importKey, importResults, KIND_LABEL, nameConversion, type ImportSummary } from './core/adresults/import.ts';
import { migrate, openDb } from './core/db.ts';
import { applyCreatorAnswers } from './core/adresults/answers.ts';

process.chdir(join(import.meta.dirname, '..'));
const [command, ...rest] = process.argv.slice(2);
const flag = (name: string) => (rest.includes(name) ? rest[rest.indexOf(name) + 1] : undefined);
const positional = rest.find((a, i) => !a.startsWith('--') && !rest[i - 1]?.startsWith('--'));
const ngn = (n: number) => `₦${Math.round(n).toLocaleString('en-NG')}`;

const core = openDb();
await migrateAll(core);
const db = learning(); // everything here is in the learning store

function printSummary(s: ImportSummary) {
  if (s.kind === 'key') return console.log(`✔ key sheet  ${s.account} · ${s.fileName}: ${s.rowsSaved} campaigns mapped`);
  console.log(`${s.alreadyImported ? '•' : '✔'} results    ${s.account} · ${s.fileName}: ${s.alreadyImported ? 'already imported, skipped' : `${s.rowsSaved} rows (${s.level} level, ${s.campaigns} campaigns, ${s.periodStart} to ${s.periodEnd})`}`);
  if (s.missingColumns?.length && !s.alreadyImported) console.log(`  missing columns: ${s.missingColumns.map((c) => c.name).join(', ')}`);
}

async function report() {
  const summaries = await campaignSummaries(db);
  const bs = await benchmarks(db);
  console.log('\nBenchmarks by business type (campaigns that spent at least ₦5,000; "reliable" needs 3+ campaigns with results)');
  for (const b of bs) {
    const cpr = b.costPerResult ? `${ngn(b.costPerResult.median)} per ${b.kindLabel} (middle half ${ngn(b.costPerResult.low)}–${ngn(b.costPerResult.high)})` : 'no results yet';
    console.log(`  ${b.businessType.padEnd(20)} ${cpr} · ${b.campaignsWithResults}/${b.campaignsTested} campaigns got results · click→result ${b.clickToResultPercent?.toFixed(1) ?? '—'}% · ${b.reliable ? 'reliable' : 'too few campaigns'}`);
  }
  const unmapped = summaries.filter((c) => !c.mapped);
  if (unmapped.length) console.log(`\nCampaigns with no business type yet (${unmapped.length}): ${unmapped.map((c) => `${c.account} › ${c.campaign}`).join('; ')}`);
  const unnamed = [...new Set(summaries.filter((c) => c.unnamedConversion).map((c) => `${c.account} › ${c.indicator}`))];
  if (unnamed.length) console.log(`\nCustom conversions nobody has named yet (their results are left out of benchmarks):\n  ${unnamed.join('\n  ')}`);
  console.log(`\nKinds: ${Object.entries(KIND_LABEL).map(([k, v]) => `${k} = ${v}`).join(', ')}`);
}

try {
  switch (command) {
    case 'drive': {
      const folder = positional ?? process.env.AIADS_ADS_DRIVE_FOLDER;
      if (!folder) throw new ImportError('Give the Drive folder link, or set AIADS_ADS_DRIVE_FOLDER.');
      const r = await importDriveFolder(db, folder, { importedBy: 'cli' });
      r.imported.forEach(printSummary);
      for (const s of r.skipped) console.log(`✖ skipped    ${s.file}: ${s.reason}`);
      for (const m of r.media) console.log(`  creative   ${m.folder}: ${m.pictures} pictures, ${m.videos} videos`);
      if (r.emptyMediaFolders.length) console.log(`  empty creative folders: ${r.emptyMediaFolders.join('; ')}`);
      await report();
      break;
    }
    case 'results':
    case 'key': {
      const account = flag('--account');
      if (!positional || !account) throw new ImportError(`Usage: npm run import-ads -- ${command} <file> --account "<account name>"`);
      const data = readFileSync(positional);
      printSummary(command === 'key'
        ? await importKey(db, { account, fileName: basename(positional), data })
        : await importResults(db, { account, fileName: basename(positional), data, source: 'cli', importedBy: 'cli' }));
      break;
    }
    case 'name-conversion': {
      const [account, indicator, kind, label] = ['--account', '--indicator', '--kind', '--label'].map(flag);
      if (!account || !indicator || !kind || !label) throw new ImportError('Usage: npm run import-ads -- name-conversion --account <name> --indicator <indicator> --kind purchase|lead|message|checkout|booking|other --label <what it counts>');
      await nameConversion(db, { account, indicator, kind, label });
      console.log(`✔ ${indicator} now counts as: ${label} (${kind})`);
      break;
    }
    case 'answers': {
      if (!positional) throw new ImportError('Usage: npm run import-ads -- answers <answers.json>');
      const r = await applyCreatorAnswers(db, JSON.parse(readFileSync(positional, 'utf8')));
      console.log(`✔ ${r.campaigns} campaigns and ${r.conversions} conversions updated from the ads creator's answers`);
      for (const s of r.skipped) console.log(`• skipped ${s}`);
      for (const c of r.check) console.log(`? check  ${c}`);
      await report();
      break;
    }
    case 'report':
      await report();
      break;
    default:
      console.log('Commands: drive [link] · results <file> --account <name> · key <file> --account <name> · answers <file> · name-conversion … · report');
  }
} catch (err) {
  if (!(err instanceof ImportError)) throw err;
  console.error(`✖ ${err.message}`);
  process.exitCode = 1;
} finally {
  await db.close();
  await core.close();
}

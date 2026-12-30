/** The ad results importer: Ads Manager exports and key sheets in, benchmarks out, and owners seeing them. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { benchmarks, campaignSummaries } from '../src/core/adresults/benchmarks.ts';
import { importDriveFolder } from '../src/core/adresults/drive.ts';
import { parseCsv, parseXlsx } from '../src/core/adresults/files.ts';
import { businessTypeFromLabel, campaignKey, ImportError, importKey, importResults, matchMapping, nameConversion, parseResults, type Mapping } from '../src/core/adresults/import.ts';
import { as, ok, setup } from './helpers.ts';

const p = await setup();
const db = p.learningDb;

/** An export in Ads Manager's own layout: a total row first, one row per campaign per day, idle days included. */
const HEAD = 'Reporting starts,Reporting ends,Campaign name,Objective,Amount spent (NGN),Impressions,Reach,Frequency,"CPM (cost per 1,000 impressions) (NGN)",Link clicks,CTR (all),CPC (all) (NGN),Results,Result indicator,Cost per results,Purchases,Leads,Messaging conversations started,3-second video plays,15-second ThruPlays';
type Day = [day: string, campaign: string, objective: string, spend: number, impressions: number, clicks: number, results: number, indicator: string, v3s?: number];
const exportOf = (days: Day[]) => Buffer.from([
  HEAD,
  `2026-01-01,2026-12-05,,Multiple,${days.reduce((n, d) => n + d[3], 0)},1,1,1,1,,1,1,,,,,,,,`,
  ...days.map(([day, c, o, spend, imp, clk, res, ind, v3s]) => `${day},${day},"${c}",${o},${spend},${imp},${imp},1,${imp ? (spend / imp) * 1000 : 0},${clk || ''},1,1,${res || ''},${ind},${res ? spend / res : ''},,${ind.includes('lead') ? res : ''},,${v3s ?? ''},`),
  `2026-11-03,2026-11-03,"Idle campaign",Sales,0,0,0,0,0,,0,0,,,,,,,,`,
].join('\n'));

const leadDays = (campaign: string, perDay: [spend: number, results: number][], start = 1): Day[] =>
  perDay.map(([spend, results], i) => [`2026-11-${String(start + i).padStart(2, '0')}`, campaign, 'Leads', spend, spend / 3, Math.round(spend / 60), results, results ? 'actions:offsite_conversion.fb_pixel_lead' : '', spend / 8]);

test('reads Ads Manager exports: quoted names, the total row and idle days are handled', () => {
  assert.deepEqual(parseCsv('a,"b, ""c""",d\r\n1,"line\nbreak",3\n'), [['a', 'b, "c"', 'd'], ['1', 'line\nbreak', '3']]);
  const parsed = parseResults(parseCsv(exportOf([['2026-11-01', 'new one – lagos', 'Leads', 8890.5, 6000, 100, 40, 'actions:offsite_conversion.fb_pixel_lead', 2400]]).toString()));
  assert.equal(parsed.level, 'campaign');
  assert.equal(parsed.currency, 'NGN');
  assert.equal(parsed.rows.length, 1, 'the total row and the idle day are skipped');
  assert.deepEqual([parsed.rows[0].spend_minor, parsed.rows[0].results, parsed.rows[0].leads, parsed.rows[0].video_3s], [889050, 40, 40, 2400]);
  assert.deepEqual(parsed.missingColumns.map((c) => c.name), ['Ad name', 'Ad set name', 'Purchases conversion value', 'Landing page views', 'Adds to cart']);
  assert.throws(() => parseResults([['Name', 'Spend'], ['x', '1']]), ImportError);
});

test('campaign names match the key sheet through copies, prefixes and small typos', () => {
  assert.equal(campaignKey('PARTYBOX FINAL CBO – Copy'), 'partybox final cbo');
  assert.equal(campaignKey('new one – lagos – Copy N'), 'new one lagos');
  assert.equal(campaignKey('Solar Fan - Copy 2'), 'solar fan');
  const maps = ['pch', 'hormoal', 'partybox 2 model', 'new one lagos'].map((k) => ({ campaign_key: k, campaign_label: k, client_code: 'C02', business_type: 'digital_products', product_price_ngn: null, product_cost_ngn: null, source: 'key_sheet' }) as Mapping);
  assert.equal(matchMapping('PCH SALES', maps)?.campaign_key, 'pch');
  assert.equal(matchMapping('HORMONAL', maps)?.campaign_key, 'hormoal');
  assert.equal(matchMapping('PARTYBOX 2 MODELS', maps)?.campaign_key, 'partybox 2 model');
  assert.equal(matchMapping('new one – lagos – Copy', maps)?.campaign_key, 'new one lagos');
  assert.equal(matchMapping('remote jobs campaign', maps), null);
  assert.deepEqual(['GADGET', 'DIGITALPRODUCT', 'DIGITAL PRODUCT', 'REAL ESTATE', 'SERVICE', 'FASHION '].map(businessTypeFromLabel),
    ['gadgets_electronics', 'digital_products', 'digital_products', 'real_estate', 'services', 'fashion_retail']);
});

test('importing is idempotent, and a newer export updates the days it covers', async () => {
  const first = await importResults(db, { account: 'CLIENT', fileName: 'a.csv', data: exportOf(leadDays('lib lead gen', [[6000, 10], [6500, 15]])), source: 'cli' });
  assert.equal(first.rowsSaved, 2);
  const again = await importResults(db, { account: 'CLIENT', fileName: 'a-again.csv', data: exportOf(leadDays('lib lead gen', [[6000, 10], [6500, 15]])), source: 'cli' });
  assert.equal(again.alreadyImported, true);
  // Meta's numbers settle over a few days: the newer export has more results for the same day.
  await importResults(db, { account: 'CLIENT', fileName: 'b.csv', data: exportOf(leadDays('lib lead gen', [[6000, 12], [6500, 15], [7000, 20]])), source: 'cli' });
  const rows = await db.all("SELECT period_start::text AS day, results::int AS results FROM ad_results WHERE account = 'CLIENT' AND campaign_name = 'lib lead gen' ORDER BY period_start");
  assert.deepEqual(rows.map((r) => [r.day, r.results]), [['2026-11-01', 12], ['2026-11-02', 15], ['2026-11-03', 20]]);
});

/** A tiny .xlsx (stored + deflated zip) with one sheet, like Google Sheets' "Download as .xlsx". */
function xlsxOf(rows: string[][]): Buffer {
  const strings: string[] = [];
  const sheetRows = rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => {
    strings.push(v);
    return `<c r="${String.fromCharCode(65 + ci)}${ri + 1}" t="s"><v>${strings.length - 1}</v></c>`;
  }).join('')}</row>`).join('');
  const files: [string, string][] = [
    ['xl/workbook.xml', '<workbook xmlns:r="r"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>'],
    ['xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>'],
    ['xl/sharedStrings.xml', `<sst>${strings.map((s) => `<si><t>${s.replace(/&/g, '&amp;')}</t></si>`).join('')}</sst>`],
    ['xl/worksheets/sheet1.xml', `<worksheet><sheetData>${sheetRows}</sheetData></worksheet>`],
  ];
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [i, [name, text]] of files.entries()) {
    const raw = Buffer.from(text);
    const data = i % 2 ? deflateRawSync(raw) : raw; // mix stored and deflated entries
    const method = i % 2 ? 8 : 0;
    const n = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(method, 8); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(n.length, 26);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(method, 10); cen.writeUInt32LE(data.length, 20); cen.writeUInt32LE(raw.length, 24); cen.writeUInt16LE(n.length, 28); cen.writeUInt32LE(offset, 42);
    locals.push(local, n, data);
    central.push(cen, n);
    offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

const KEY = [['campaign name', 'business', 'type of business'], ['LIB LEAD GEN', 'CO2', 'DIGITAL PRODUCT'], ['NEW ONE LAGOS', 'CO2', 'DIGITALPRODUCT'], ['SHE DIAMOND', 'CO2', 'DIGITAL PRODUCT'], ['IDU LAND', 'CO4', 'REAL ESTATE']];

test('key sheets load from .xlsx; a back-office choice is not overwritten by a later key sheet', async () => {
  assert.deepEqual(parseXlsx(xlsxOf(KEY))[1], ['LIB LEAD GEN', 'CO2', 'DIGITAL PRODUCT']);
  const r = await importKey(db, { account: 'CLIENT', fileName: 'MY CL CAMP.xlsx', data: xlsxOf(KEY) });
  assert.equal(r.rowsSaved, 4);
  const lib = await db.one("SELECT client_code, business_type FROM ad_campaign_map WHERE account = 'CLIENT' AND campaign_key = 'lib lead gen'");
  assert.deepEqual([lib!.client_code, lib!.business_type], ['C02', 'digital_products'], 'CO2 is read as C02');

  const { setCampaignMapping } = await import('../src/core/adresults/import.ts');
  await setCampaignMapping(db, { account: 'CLIENT', campaignName: 'IDU LAND', businessType: 'real_estate', clientCode: 'C04', priceNgn: 9500000, costNgn: 6200000 });
  await importKey(db, { account: 'CLIENT', fileName: 'MY CL CAMP.xlsx', table: [KEY[0], ['IDU LAND', 'CO4', 'SERVICE']] });
  assert.equal((await db.one("SELECT business_type FROM ad_campaign_map WHERE campaign_key = 'idu land'"))!.business_type, 'real_estate');
});

test('benchmarks: per business type, only conversions, quoted to owners once three campaigns have results', async () => {
  await importResults(db, {
    account: 'CLIENT', fileName: 'c.csv', source: 'cli', data: exportOf([
      ...leadDays('new one – lagos', [[9000, 40], [9000, 38], [9000, 41], [9000, 39], [9000, 30], [9000, 28], [9000, 27], [9000, 25]], 4),
      ...leadDays('new one – lagos – Copy', [[7000, 30], [7000, 28]], 4),
      ...leadDays('SHE DIAMOND LEAD', [[3000, 0], [3000, 0]], 4),          // a test that got nothing
      ['2026-11-04', 'remote jobs campaign', 'Leads', 9000, 3000, 30, 0, ''], // no business type yet
      ['2026-11-05', 'spotlight easter sales', 'Engagement', 8000, 9000, 120, 600, 'profile_visit_view'], // vanity: never a benchmark
    ]),
  });
  const summaries = await campaignSummaries(db, { account: 'CLIENT' });
  const lagos = summaries.find((c) => c.campaign === 'new one – lagos')!;
  assert.equal(lagos.businessType, 'digital_products');
  assert.ok(lagos.fatigue! > 1, 'cost per lead rose in the second half');
  assert.equal(summaries.find((c) => c.campaign === 'remote jobs campaign')!.mapped, false);

  const digital = (await benchmarks(db)).find((b) => b.businessType === 'digital_products' && b.kind === 'lead')!;
  assert.equal(digital.campaignsWithResults, 3, 'lib lead gen, new one – lagos and its copy');
  assert.equal(digital.campaignsTested, 4, 'the ₦6,000 SHE DIAMOND test counts as tested, with no results');
  assert.equal(digital.reliable, true);
  assert.ok(digital.costPerResult!.median > 200 && digital.costPerResult!.median < 600);
  assert.ok(!(await benchmarks(db)).some((b) => b.kind === 'profile_visit'));

  // An owner of the same type now sees it on the margin check, and the offer writer gets it too.
  for (const [q, a] of Object.entries({ business_type: 'digital_products', converts_where: 'lead_form', price_ngn: '60000', cost_ngn: '8000' })) await ok(p, as('owner_ui'), 'save_interview_answer', { question: q, answer: a });
  const m = await ok(p, as('owner_ui'), 'get_margin_check');
  assert.equal(m.similar_businesses_paid.per, 'lead');
  assert.equal(m.similar_businesses_paid.campaigns, 3);
  assert.equal(m.similar_businesses_paid.above_what_this_business_can_pay, false);
  await ok(p, as('owner_ui'), 'save_interview_answer', { question: 'business_type', answer: 'food_delivery' });
  assert.equal((await ok(p, as('owner_ui'), 'get_margin_check')).similar_businesses_paid, null, 'no benchmark without enough data for the type');
});

test('a custom conversion counts only once it is named', async () => {
  const custom = 'actions:offsite_conversion.custom.1833429981172705';
  await importKey(db, { account: 'MINE', fileName: 'key.csv', table: [['campaign name', 'type of business'], ['PARTYBOX', 'GADGET']] });
  await importResults(db, {
    account: 'MINE', fileName: 'mine.csv', source: 'cli', data: exportOf([
      ['2026-11-01', 'PARTYBOX 300B', 'Sales', 11000, 3500, 120, 2, custom],
      ['2026-11-01', 'PARTYBOX FINAL CBO', 'Sales', 9000, 3000, 90, 3, custom],
      ['2026-11-01', 'PARTYBOX FINAL CBO – Copy', 'Sales', 10000, 4000, 110, 4, custom],
    ]),
  });
  assert.ok((await campaignSummaries(db, { account: 'MINE' })).every((c) => c.unnamedConversion));
  assert.equal((await benchmarks(db)).some((b) => b.businessType === 'gadgets_electronics'), false);
  await nameConversion(db, { account: 'MINE', indicator: custom, label: 'Partybox order', kind: 'purchase' });
  const gadgets = (await benchmarks(db)).find((b) => b.businessType === 'gadgets_electronics')!;
  assert.deepEqual([gadgets.kind, gadgets.campaignsWithResults, gadgets.reliable], ['purchase', 3, true]);
});

test('the Drive folder import reads key sheets first, then exports, and reports empty creative folders', async () => {
  const html = (entries: [id: string, href: string, title: string][]) => entries.map(([id, href, title]) =>
    `<div class="flip-entry" id="entry-${id}" tabindex="0"><div class="flip-entry-info"><a href="${href}" target="_blank"><div class="flip-entry-title">${title}</div></a></div><div class="flip-entry-last-modified"><div>Dec 5</div></div></div>`).join('');
  const pages: Record<string, string> = {
    rootfolder01: html([['acctfolder01', 'https://drive.google.com/drive/folders/acctfolder01', 'MY ACCONT'], ['loosefile001', 'https://drive.google.com/file/d/loosefile001/view', 'notes.csv']]),
    acctfolder01: html([['keysheet0001', 'https://docs.google.com/spreadsheets/d/keysheet0001/edit', 'Copy of MY CL CAMP'], ['exportfile01', 'https://drive.google.com/file/d/exportfile01/view', 'profit-Campaigns.csv'], ['m01folder001', 'https://drive.google.com/drive/folders/m01folder001', 'M01-GADGET']]),
    m01folder001: html([['images000001', 'https://drive.google.com/drive/folders/images000001', 'IMAGES'], ['videos000001', 'https://drive.google.com/drive/folders/videos000001', 'VIDEOS']]),
    images000001: html([['pic000000001', 'https://drive.google.com/file/d/pic000000001/view', 'PARTYBOX 300B.jpg']]),
    videos000001: '',
  };
  const fakeFetch = (async (url: string) => {
    const u = String(url);
    const folder = /embeddedfolderview\?id=([\w-]+)/.exec(u)?.[1];
    if (folder) return new Response(`<html>${pages[folder] ?? ''}</html>`);
    if (u.includes('keysheet0001')) return new Response('campaign name,business,type of business\nSOLAR FAN,M01,GADGET\n');
    if (u.includes('exportfile01')) return new Response(exportOf([['2026-10-01', 'SOLAR FAN', 'Sales', 10000, 3000, 100, 2, 'actions:offsite_conversion.fb_pixel_purchase']]));
    return new Response('not found', { status: 404 });
  }) as typeof fetch;
  const r = await importDriveFolder(db, 'https://drive.google.com/drive/folders/rootfolder01?usp=sharing', { fetchImpl: fakeFetch });
  assert.deepEqual(r.imported.map((i) => [i.kind, i.account]), [['key', 'MY ACCONT'], ['results', 'MY ACCONT']]);
  assert.match(r.skipped[0].reason, /not inside an account folder/);
  assert.deepEqual(r.media, [{ folder: 'MY ACCONT / M01-GADGET / IMAGES', pictures: 1, videos: 0 }]);
  assert.deepEqual(r.emptyMediaFolders, ['MY ACCONT / M01-GADGET / VIDEOS']);
  const solar = (await campaignSummaries(db, { account: 'MY ACCONT' }))[0];
  assert.deepEqual([solar.campaign, solar.businessType, solar.kind, solar.results], ['SOLAR FAN', 'gadgets_electronics', 'purchase', 2]);
  const again = await importDriveFolder(db, 'rootfolder01', { fetchImpl: fakeFetch });
  assert.equal(again.imported.find((i) => i.kind === 'results')!.alreadyImported, true);
});

test('the ads creator’s answers: types, client codes, prices and conversions, with odd ones flagged', async () => {
  const { applyCreatorAnswers, clientCode } = await import('../src/core/adresults/answers.ts');
  assert.deepEqual(['co1', 'CO2', 'MO1', 'C04', ''].map(clientCode), ['C01', 'C02', 'M01', 'C04', null]);
  const r = await applyCreatorAnswers(db, [
    { account: 'CLIENT', campaign: 'remote jobs campaign', type: 'digital_products', client: 'CO2' },
    { account: 'CLIENT', campaign: 'lib lead gen', price: '60000', cost: '5000' },                 // type from the key sheet; cost looks too low
    { account: 'CLIENT', campaign: 'mystery campaign' },                                           // no type anywhere
    { account: 'MINE', conversion_id: '555555555', counts: 'purchase' },
    { account: 'MINE', conversion_id: '666666666', counts: 'dont_know' },
  ]);
  assert.deepEqual([r.campaigns, r.conversions], [2, 1]);
  assert.equal(r.skipped.length, 2);
  assert.match(r.check[0], /lib lead gen: cost per sale ₦5,000 against a price of ₦60,000/);
  const remote = await db.one("SELECT business_type, client_code, source FROM ad_campaign_map WHERE account = 'CLIENT' AND campaign_key = 'remote jobs campaign'");
  assert.deepEqual([remote!.business_type, remote!.client_code, remote!.source], ['digital_products', 'C02', 'back_office']);
  const lib = await db.one("SELECT business_type, product_price_ngn FROM ad_campaign_map WHERE account = 'CLIENT' AND campaign_key = 'lib lead gen'");
  assert.deepEqual([lib!.business_type, lib!.product_price_ngn], ['digital_products', 60000], 'the key sheet’s type is kept when the answer gives none');
  assert.equal((await db.one("SELECT kind FROM ad_conversion_names WHERE indicator = 'actions:offsite_conversion.custom.555555555'"))!.kind, 'purchase');
});

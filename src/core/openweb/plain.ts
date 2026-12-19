/**
 * The website report in plain words, for owners who have never bought ads on a website: one recommended next step,
 * each way of buying in a sentence, the words that need explaining, and a ready message to send the website.
 */

export interface NextStep { title: string; body: string; action?: { label: string; href: string } }

/** One sentence per way of buying, for someone who has never heard the names. */
export const ROUTE_PLAIN: Record<string, string> = {
  google_ads_placement: 'You tell Google Ads to show your ad on this site. You pay Google from your own account; Craft can set it up for you.',
  google_ads_audience: 'Google picks people like your customers and shows them your ad on many sites, not only this one.',
  dsp_open_exchange: 'Bought through an ad-buying platform (a "DSP"). These usually need a large monthly minimum, so most small businesses use Google Ads instead.',
  pmp_deal: 'A private deal agreed with the site through an ad platform: better spots, but it needs the site to agree and a DSP account.',
  programmatic_guaranteed: 'A fixed number of views at a fixed price, agreed with the site through an ad platform. For bigger budgets.',
  direct_small: 'You agree a price with the site directly (for example a banner for a week) and pay them. Start small and check delivery.',
  direct_established: 'You agree a price with an established site directly. Ask for real visitor numbers before you pay.',
  sponsored_content: 'The site writes or publishes an article about your business. It stays online and can keep bringing customers.',
  walled_garden: 'Ads inside the platform itself (Meta, TikTok, YouTube), paid from your own account there.',
};

/** Words on the report that need explaining. */
export const GLOSSARY: [string, string][] = [
  ['ads.txt', 'A public file on a website listing who is allowed to sell its ad space. Craft reads it to see how the site sells ads.'],
  ['DSP', 'A "demand-side platform": a tool agencies use to buy ads across many websites. It usually needs a big monthly budget.'],
  ['CPM', 'The price for 1,000 views of your ad.'],
  ['CPC', 'The price you pay each time someone clicks your ad.'],
  ['Programmatic', 'Ad space bought automatically through ad platforms instead of by talking to the website.'],
  ['Reseller', 'A company selling the site\'s ad space on its behalf. Many resellers can mean less control over where your ad appears.'],
  ['Placement', 'A specific website (or part of one) where your ad shows.'],
  ['Invalid clicks', 'Clicks Google decides are not real people (bots, accidents). Google does not charge you for them.'],
  ['Made-for-advertising', 'A site built mainly to show ads, with little real content. Its visitors rarely buy.'],
];

/** The single best next step for this site, from its own report. */
export function nextStep(a: { verdict: string; availableRoutes: { id: string }[]; killListHits: string[] }, domain: string): NextStep {
  const has = (id: string) => a.availableRoutes.some((r) => r.id === id);
  if (a.verdict === 'cannot_buy') return { title: 'This site does not sell ad space', body: `Craft found no way to buy ads on ${domain}. Try another site, or put this budget on Meta, TikTok or YouTube.` };
  if (a.verdict === 'avoid' || a.killListHits.length) return { title: 'Do not spend money here', body: `Signs on ${domain} suggest the visitors may not be real or the site is risky. Try another site.` };
  if (has('google_ads_placement')) return {
    title: 'Run your ad on this site through Google Ads',
    body: `It is the safest and simplest way: you choose ${domain}, set a small daily budget, and pay Google from your own account. Craft makes the banners and sets the campaign up for you, paused, for you to switch on.`,
    action: { label: 'Make banners, then run it', href: '/websites/creative' },
  };
  if (has('direct_small') || has('direct_established') || has('sponsored_content')) return {
    title: 'Contact the website and ask for a price',
    body: `${domain} sells its own ad space. Send the message below, record what they tell you under "What you found out", and start with the smallest option for one week.`,
  };
  return { title: 'Only through an ad-buying platform', body: `${domain} sells only through ad platforms that usually need a large monthly minimum. For a small budget, choose another site that works with Google Ads, or use Meta.` };
}

/** A ready message to the website: what to ask, so the answers fill in the checks Craft needs before you pay. */
export function publisherMessage(o: { domain: string; businessName: string; whatTheySell: string; sizes?: string[] }): { whatsapp: string; subject: string; email: string } {
  const sizes = o.sizes?.length ? o.sizes.join(', ') : '300x250 and 320x50';
  const questions = [
    `Your rates for a banner (${sizes}) for one week, and for a sponsored article.`,
    'How many people visit the site each month — could you show me your Google Analytics on a quick screen-share, or give read-only access?',
    'Your company name and CAC registration (RC) number, and the name on the account you take payment into.',
    'Whether you can run my ad with a tracking link so I can count the visits it brings.',
    'What happens if the ad gets fewer views than agreed (for example extra free days).',
  ];
  const intro = `Hello, I run ${o.businessName}${o.whatTheySell ? ` (${o.whatTheySell})` : ''}. I would like to advertise on ${o.domain}.`;
  return {
    whatsapp: `${intro} Could you tell me:\n${questions.map((q, i) => `${i + 1}. ${q}`).join('\n')}\nThank you!`,
    subject: `Advertising on ${o.domain}`,
    email: `${intro}\n\nCould you please send me:\n\n${questions.map((q, i) => `${i + 1}. ${q}`).join('\n')}\n\nI would like to start with a one-week test.\n\nThank you,\n${o.businessName}`,
  };
}

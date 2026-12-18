/**
 * The business interview (build step 6): 8 to 15 questions, one per screen, branching by business type.
 * Keys are fixed so every stage reads the same record.
 */
export interface Question {
  key: string;
  /** What the owner sees. */
  ask: string;
  /** Help under the question. */
  hint?: string;
  kind: 'text' | 'long_text' | 'naira' | 'choice' | 'multi_choice';
  choices?: { value: string; label: string }[];
  required: boolean;
  /** Only asked for these business types. */
  onlyFor?: string[];
  /** Per business type: the same question worded for that kind of business, or skipped where another covers it. */
  byType?: Record<string, { ask?: string; hint?: string; skip?: true }>;
}

/**
 * The business types served. The first four are the ones the ads creator's real campaigns run for (gadgets,
 * digital products, real estate, services); the next three were the specification's first guesses. The values
 * match the business-type profiles, the imported results' key sheet and the benchmarks; labels can change freely.
 */
export const BUSINESS_TYPES = [
  { value: 'gadgets_electronics', label: 'Gadgets, electronics or home appliances' },
  { value: 'digital_products', label: 'Digital products: courses, e-books, coaching or classes' },
  { value: 'real_estate', label: 'Real estate: land, houses or rentals' },
  { value: 'services', label: 'A service: repairs, cleaning, logistics, consulting…' },
  { value: 'fashion_retail', label: 'Fashion, bags, shoes or accessories' },
  { value: 'food_delivery', label: 'Food, drinks or catering' },
  { value: 'skincare', label: 'Skincare, hair or beauty products' },
  { value: 'other', label: 'Something else' },
];

export const CONVERTS_WHERE = [
  { value: 'whatsapp', label: 'They message me on WhatsApp' },
  { value: 'instagram_dm', label: 'They send an Instagram DM' },
  { value: 'facebook_messenger', label: 'They message my Facebook page (Messenger)' },
  { value: 'tiktok', label: 'They message me on TikTok or buy on TikTok Shop' },
  { value: 'website', label: 'They buy on my website' },
  { value: 'phone_call', label: 'They call me' },
  { value: 'walk_in', label: 'They come to my shop' },
  { value: 'lead_form', label: 'They fill a form in the ad, then I call them' },
];

/** Where the owner wants to run ads. Meta covers Facebook and Instagram from one ad account. */
export const AD_PLATFORMS = [
  { value: 'meta', label: 'Facebook and Instagram (Meta)' },
  { value: 'tiktok', label: 'TikTok' },
  { value: 'youtube', label: 'YouTube (through Google Ads)' },
];

export const QUESTIONS: Question[] = [
  { key: 'business_name', ask: 'What is your business called?', kind: 'text', required: true },
  { key: 'business_type', ask: 'What kind of business is it?', kind: 'choice', choices: BUSINESS_TYPES, required: true },
  { key: 'what_they_sell', ask: 'What do you want to advertise?', hint: 'One product or service, in your own words. "Handmade leather tote bags", not "bags and more".', kind: 'long_text', required: true , byType: {
    real_estate: { ask: 'What property do you want to advertise?', hint: 'One estate, development or listing, in your own words. "Dry plots in a gated estate in Ibeju-Lekki", not "land and houses".' },
    services: { ask: 'What service do you want to advertise?', hint: 'One service, in your own words. "Same-day AC repair in Lekki", not "all repairs".' },
    digital_products: { ask: 'What do you want to sell?', hint: 'One course, e-book, class or coaching offer, in your own words.' },
    food_delivery: { hint: 'One dish, tray or package, in your own words. "Party jollof trays for 50 guests", not "food".' },
  } },
  { key: 'price_ngn', ask: 'What does one customer pay for it?', hint: 'In naira, for one order.', kind: 'naira', required: true , byType: {
    real_estate: { ask: 'What does the buyer pay?', hint: 'In naira, for one plot or unit. If you sell on instalments, give the full price here and the plan in the walk-through below.' },
    services: { ask: 'What does one job cost the customer?', hint: 'In naira, for a typical job.' },
    digital_products: { ask: 'What does one buyer pay?', hint: 'In naira.' },
  } },
  { key: 'cost_ngn', ask: 'What does one sale cost you?', hint: 'Stock, packaging and delivery you pay for — everything except ads. In naira.', kind: 'naira', required: true , byType: {
    real_estate: { ask: 'What does one sale cost you?', hint: 'Agent commission, site-inspection transport, documentation and processing you pay for — everything except ads and the land itself if you already own it. In naira.' },
    services: { ask: 'What does one job cost you to do?', hint: 'Materials, transport and any staff or helpers you pay — everything except ads. In naira.' },
    digital_products: { ask: 'What does each sale cost you?', hint: 'Payment fees, platform or hosting fees, and anyone you pay to deliver it. Often small. In naira.' },
    food_delivery: { hint: 'Ingredients, packaging and delivery you pay for — everything except ads. In naira.' },
  } },
  { key: 'converts_where', ask: 'Where do customers actually buy?', hint: 'Choose every place sales really happen. In the next question, tell us which one most sales come through.', kind: 'multi_choice', choices: CONVERTS_WHERE, required: true , byType: {
    real_estate: { ask: 'Where do buyers contact you or close the deal?', hint: 'Choose every place enquiries really turn into sales. In the next question, tell us which one most come through.' },
    services: { ask: 'Where do customers book you?', hint: 'Choose every place bookings really happen. In the next question, tell us which one most come through.' },
  } },
  { key: 'how_customers_buy', ask: 'Walk us through a sale, from first message to delivery.', hint: 'Where most sales come from, how they pay, how you deliver, how long it takes.', kind: 'long_text', required: true , byType: {
    real_estate: { ask: 'Walk us through a sale, from first enquiry to the buyer getting their documents.', hint: 'Inspections, payment plans, allocation, documents, and how long it usually takes.' },
    services: { ask: 'Walk us through a job, from first enquiry to the job done.', hint: 'How they book, when you come, how they pay, and how long it takes.' },
    digital_products: { ask: 'Walk us through a sale, from first message to the buyer getting access.', hint: 'Where most sales come from, how they pay, and how they receive it: a link, a WhatsApp group, a login.' },
  } },
  { key: 'target_customer', ask: 'Who buys from you most?', hint: 'Age, where they live, what their life is like.', kind: 'long_text', required: true , byType: {
    real_estate: { hint: 'Age, job, first home or investment, in Nigeria or abroad.' },
    services: { ask: 'Who hires you most?', hint: 'Homes or businesses, which areas, and what is usually going wrong when they call you.' },
    digital_products: { hint: 'Age, job or situation, and what they want to be able to do.' },
  } },
  { key: 'location', ask: 'Where do you deliver or serve customers?', kind: 'text', required: true , byType: {
    real_estate: { ask: 'Where are your buyers?', hint: 'For example: Lagos, other cities, or Nigerians abroad.' },
    digital_products: { ask: 'Where are your buyers?', hint: 'Your product can reach anyone online: say where most buyers are.' },
    services: { skip: true },
    food_delivery: { skip: true },
  } },
  { key: 'objections', ask: 'What makes people hesitate before they buy?', hint: 'The questions they ask, the reasons they give for not buying. These become your angles.', kind: 'long_text', required: true , byType: {
    real_estate: { hint: 'For example: fear of fake documents or land grabbers, trusting an instalment plan, distance from the city. These become your angles.' },
    services: { hint: 'For example: the price, whether you will show up on time, whether the fix will last. These become your angles.' },
    digital_products: { hint: 'For example: whether it really works, whether they have time, whether it is a scam. These become your angles.' },
  } },
  { key: 'proof', ask: 'What proof do you have that customers are happy?', hint: 'Reviews, number of customers, years trading. Only what is true.', kind: 'long_text', required: false , byType: {
    real_estate: { hint: 'Allocations done, buyers who have built, verified documents, years in business. Only what is true.' },
    services: { hint: 'Jobs done, repeat customers, reviews, years working. Only what is true.' },
    digital_products: { hint: 'Students or buyers so far, their results in their words, reviews. Only what is true — no income promises.' },
  } },
  { key: 'ad_platforms', ask: 'Where do you want to run your ads?', hint: 'Choose every platform you want ads for. Each gets ads written in its own format, and its own set-up and publishing guide.', kind: 'multi_choice', choices: AD_PLATFORMS, required: false },
  { key: 'monthly_ad_budget_ngn', ask: 'How much can you spend on ads each month?', hint: 'In naira, across every platform. You pay the platforms directly; we never touch it.', kind: 'naira', required: true },
  { key: 'sizes_and_returns', ask: 'What sizes or options do you offer, and what happens if it does not fit?', kind: 'long_text', required: false, onlyFor: ['fashion_retail'] },
  { key: 'delivery_area_and_time', ask: 'Which areas do you deliver to, and how fast?', kind: 'long_text', required: true, onlyFor: ['food_delivery'] },
  { key: 'what_customers_notice', ask: 'What do customers say they notice after using it?', hint: 'In their words. We will not turn this into a medical claim.', kind: 'long_text', required: false, onlyFor: ['skincare'] },
  { key: 'what_makes_different', ask: 'Why do customers choose you over others?', kind: 'long_text', required: true, onlyFor: ['other', 'services'] },
  { key: 'originality_and_warranty', ask: 'How do buyers know it is original, and what happens if it develops a fault?', hint: 'Warranty, guarantee, test before payment, receipts. Only what is true.', kind: 'long_text', required: true, onlyFor: ['gadgets_electronics'] },
  { key: 'what_buyer_gets_and_result', ask: 'What exactly does the buyer get after paying, and what will it help them do?', hint: 'A PDF, a video course, a WhatsApp class, a call. And the result in plain words — no income or health promises we cannot show.', kind: 'long_text', required: true, onlyFor: ['digital_products'] },
  { key: 'property_and_documents', ask: 'Where exactly is the property, what title documents does it have, and what are the payment terms?', hint: 'For example: Ibeju-Lekki, C of O, 30% deposit then 12 months. Inspections: how and when.', kind: 'long_text', required: true, onlyFor: ['real_estate'] },
  { key: 'service_area_and_booking', ask: 'Where do you offer the service, and how does someone book you?', hint: 'Areas you cover, how fast you can come, and what happens after they book.', kind: 'long_text', required: true, onlyFor: ['services'] },
];

export const QUESTION_KEYS = QUESTIONS.map((q) => q.key) as [string, ...string[]];
export const NUMERIC = new Set(QUESTIONS.filter((q) => q.kind === 'naira').map((q) => q.key));

/** The questions this business is asked, in order. */
/** The questions for one business type, each worded for that type; questions another one covers are left out. */
export function questionsFor(businessType: string | undefined): Question[] {
  return QUESTIONS
    .filter((q) => !q.onlyFor || (businessType && q.onlyFor.includes(businessType)))
    .filter((q) => !(businessType && q.byType?.[businessType]?.skip))
    .map((q) => {
      const v = businessType ? q.byType?.[businessType] : undefined;
      return v ? { ...q, ask: v.ask ?? q.ask, hint: v.hint ?? q.hint } : q;
    });
}

export function missingRequired(profile: Record<string, unknown>): string[] {
  return questionsFor(profile.business_type as string | undefined).filter((q) => q.required && !(q.key in profile)).map((q) => q.key);
}

/**
 * Below this margin per sale, ads are unlikely to pay: a first sale through a Meta ad rarely costs less.
 * A placeholder until the pilot measures real cost per customer by business type.
 */
export const MIN_VIABLE_MARGIN_NGN = Number(process.env.AIADS_MIN_VIABLE_MARGIN_NGN ?? 3000);

export function marginCheck(price: number, cost: number) {
  const margin = price - cost;
  const marginPercent = price > 0 ? Math.round((margin / price) * 100) : 0;
  let warning: string | null = null;
  if (margin <= 0) warning = 'You lose money on every sale at this price and cost. Ads cannot fix this — raise the price or cut the cost first.';
  else if (margin < MIN_VIABLE_MARGIN_NGN) warning = `You keep ₦${margin.toLocaleString('en-NG')} per sale. A customer from ads usually costs more than that, so ads are unlikely to pay unless customers buy again. Consider a bundle or a higher price.`;
  return {
    price_ngn: price,
    cost_ngn: cost,
    margin_ngn: margin,
    margin_percent: marginPercent,
    // Break-even on the first sale: pay more than this per customer and the sale loses money.
    max_cost_per_customer_ngn: Math.max(0, margin),
    // Leaves half the margin as profit on the first sale.
    target_cost_per_customer_ngn: Math.max(0, Math.round(margin / 2)),
    warning,
  };
}

/** A multi-choice answer as stored ("whatsapp,instagram_dm") → its values, in the order the choices are listed. */
export function multiValues(stored: unknown): string[] {
  return String(stored ?? '').split(',').map((v) => v.trim()).filter(Boolean);
}

/** The labels of a stored answer, for showing it back to the owner. */
export function answerLabel(q: Question, stored: unknown): string {
  if (q.kind === 'multi_choice') return multiValues(stored).map((v) => q.choices?.find((c) => c.value === v)?.label ?? v).join(' · ');
  if (q.kind === 'choice') return q.choices?.find((c) => c.value === stored)?.label ?? String(stored);
  return String(stored);
}

/** The ad platforms to write for, from the owner's answer: Meta means Facebook and Instagram. Unanswered: all of them. */
export function adPlatformsFor(answer: unknown): ('facebook' | 'instagram' | 'tiktok' | 'youtube')[] {
  const chosen = multiValues(answer);
  if (!chosen.length) return ['facebook', 'instagram', 'tiktok', 'youtube'];
  return [
    ...(chosen.includes('meta') ? ['facebook', 'instagram'] as const : []),
    ...(chosen.includes('tiktok') ? ['tiktok'] as const : []),
    ...(chosen.includes('youtube') ? ['youtube'] as const : []),
  ];
}

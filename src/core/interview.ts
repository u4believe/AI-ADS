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
  kind: 'text' | 'long_text' | 'naira' | 'choice';
  choices?: { value: string; label: string }[];
  required: boolean;
  /** Only asked for these business types. */
  onlyFor?: string[];
}

/**
 * The business types served first. Open question 2 in the specification; these three match the
 * starter business-type profiles and can be changed here alone.
 */
export const BUSINESS_TYPES = [
  { value: 'fashion_retail', label: 'Fashion, bags, shoes or accessories' },
  { value: 'food_delivery', label: 'Food, drinks or catering' },
  { value: 'skincare', label: 'Skincare, hair or beauty products' },
  { value: 'other', label: 'Something else' },
];

export const CONVERTS_WHERE = [
  { value: 'whatsapp', label: 'They message me on WhatsApp' },
  { value: 'instagram_dm', label: 'They send an Instagram DM' },
  { value: 'website', label: 'They buy on my website' },
  { value: 'phone_call', label: 'They call me' },
  { value: 'walk_in', label: 'They come to my shop' },
];

export const QUESTIONS: Question[] = [
  { key: 'business_name', ask: 'What is your business called?', kind: 'text', required: true },
  { key: 'business_type', ask: 'What kind of business is it?', kind: 'choice', choices: BUSINESS_TYPES, required: true },
  { key: 'what_they_sell', ask: 'What do you want to advertise?', hint: 'One product or service, in your own words. "Handmade leather tote bags", not "bags and more".', kind: 'long_text', required: true },
  { key: 'price_ngn', ask: 'What does one customer pay for it?', hint: 'In naira, for one order.', kind: 'naira', required: true },
  { key: 'cost_ngn', ask: 'What does one sale cost you?', hint: 'Stock, packaging and delivery you pay for — everything except ads. In naira.', kind: 'naira', required: true },
  { key: 'converts_where', ask: 'Where do customers actually buy?', kind: 'choice', choices: CONVERTS_WHERE, required: true },
  { key: 'how_customers_buy', ask: 'Walk us through a sale, from first message to delivery.', hint: 'How they pay, how you deliver, how long it takes.', kind: 'long_text', required: true },
  { key: 'target_customer', ask: 'Who buys from you most?', hint: 'Age, where they live, what their life is like.', kind: 'long_text', required: true },
  { key: 'location', ask: 'Where do you deliver or serve customers?', kind: 'text', required: true },
  { key: 'objections', ask: 'What makes people hesitate before they buy?', hint: 'The questions they ask, the reasons they give for not buying. These become your angles.', kind: 'long_text', required: true },
  { key: 'proof', ask: 'What proof do you have that customers are happy?', hint: 'Reviews, number of customers, years trading. Only what is true.', kind: 'long_text', required: false },
  { key: 'monthly_ad_budget_ngn', ask: 'How much can you spend on ads each month?', hint: 'In naira. You pay Meta directly; we never touch it.', kind: 'naira', required: true },
  { key: 'sizes_and_returns', ask: 'What sizes or options do you offer, and what happens if it does not fit?', kind: 'long_text', required: false, onlyFor: ['fashion_retail'] },
  { key: 'delivery_area_and_time', ask: 'Which areas do you deliver to, and how fast?', kind: 'long_text', required: true, onlyFor: ['food_delivery'] },
  { key: 'what_customers_notice', ask: 'What do customers say they notice after using it?', hint: 'In their words. We will not turn this into a medical claim.', kind: 'long_text', required: false, onlyFor: ['skincare'] },
  { key: 'what_makes_different', ask: 'Why do customers choose you over others?', kind: 'long_text', required: true, onlyFor: ['other'] },
];

export const QUESTION_KEYS = QUESTIONS.map((q) => q.key) as [string, ...string[]];
export const NUMERIC = new Set(QUESTIONS.filter((q) => q.kind === 'naira').map((q) => q.key));

/** The questions this business is asked, in order. */
export function questionsFor(businessType: string | undefined): Question[] {
  return QUESTIONS.filter((q) => !q.onlyFor || (businessType && q.onlyFor.includes(businessType)));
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

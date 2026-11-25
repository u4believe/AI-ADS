/** Demo data so the pipeline can be run before any screen exists. Safe to run twice. */
import { randomUUID } from 'node:crypto';
import { runTool, type Caller, type Platform } from './gate.ts';
import { TOOLS } from './tools/index.ts';

export async function seed(p: Platform, id = 'demo') {
  const { db } = p;
  await db.run('INSERT INTO users (id, email) VALUES (?,?) ON CONFLICT DO NOTHING', [`user_${id}`, `${id}@example.test`]);
  await db.run('INSERT INTO businesses (id, user_id, name) VALUES (?,?,?) ON CONFLICT DO NOTHING', [id, `user_${id}`, 'Adunni Bags']);
  // A paid-up plan, so the app's agents are allowed to work for the demo business.
  await db.run(
    "INSERT INTO subscriptions (client_id, plan_code, status, period_start, period_end) VALUES (?, 'starter', 'active', now(), now() + interval '30 days') ON CONFLICT DO NOTHING", [id]);
  const answers: Record<string, string> = {
    business_name: 'Adunni Bags',
    business_type: 'fashion_retail',
    what_they_sell: 'Handmade leather tote bags for working women',
    price_ngn: '35000',
    cost_ngn: '19000',
    converts_where: 'whatsapp',
    how_customers_buy: 'They message on WhatsApp, pay by transfer, and get delivery within Lagos in 2 days',
    objections: 'Will it look like the photo? Is leather worth ₦35,000 when Yaba market sells bags for ₦8,000? What if the strap breaks?',
    monthly_ad_budget_ngn: '150000',
    target_customer: 'Women 25-40 in Lagos with office jobs',
    location: 'Lagos',
  };
  for (const [q, a] of Object.entries(answers)) {
    await db.run('INSERT INTO interview_answers (client_id, question, answer) VALUES (?,?,?) ON CONFLICT DO NOTHING', [id, q, a]);
  }

  if (!(await db.one('SELECT 1 FROM patterns LIMIT 1'))) {
    const admin: Caller = { clientId: id, role: 'admin' };
    // Placeholder patterns so the pipeline can run. Replace with patterns distilled from the real swipe file.
    const patterns = [
      { name: 'Price-anchored bundle', business_type: 'general', stage: 'offer', language_style: 'english', strength: 0.7, summary: 'Bundle the main product with a low-cost extra and show the combined value against one price.', template: '[Main product] + [low-cost extra] for [one price] — normally [sum of both].', why_it_works: 'The extra costs the business little but makes the price feel like a deal without discounting the main product.' },
      { name: 'Free delivery threshold', business_type: 'fashion_retail', stage: 'offer', language_style: 'english', strength: 0.65, summary: 'Free delivery inside the city for orders this week.', template: 'Free delivery in [city] on every [product] ordered before [day].', why_it_works: 'Delivery cost is the most common last-minute objection for WhatsApp sellers; removing it is cheaper than a discount.' },
      { name: 'The moment of need', business_type: 'general', stage: 'angle', language_style: 'english', strength: 0.7, summary: 'Open on the specific moment the customer wishes they had the product.', template: 'The moment: [specific situation]. The product: what changes in that moment.', why_it_works: 'A concrete situation is recognised faster than a list of features.' },
      { name: 'Question that names the situation', business_type: 'general', stage: 'hook', language_style: 'english', hook_type: 'question', strength: 0.75, summary: 'A question about a situation (not about the viewer) that the target customer recognises instantly.', template: 'Why does every [thing in category] [common disappointment] after [short time]?', why_it_works: 'It names a shared frustration without asserting anything personal about the viewer, which also keeps it inside Meta policy.' },
      { name: 'Pidgin straight-talk', business_type: 'general', stage: 'hook', language_style: 'pidgin', hook_type: 'bold_claim', strength: 0.7, summary: 'A short, confident line in Pidgin stating the one thing the product does better.', template: '[Product] wey [one concrete benefit] — no be mouth.', why_it_works: 'Pidgin reads as a trusted friend talking, and the concreteness makes the boast believable.' },
    ];
    for (const pattern of patterns) await runTool(p, TOOLS, admin, 'add_pattern', { ...pattern, request_id: randomUUID() });
    await db.run('INSERT INTO swipe_ads (id, advertiser, text) VALUES (?,?,?) ON CONFLICT DO NOTHING',
      ['swipe_demo_1', 'Example advertiser', 'This bag has carried my laptop every day for two years and still looks new']);
  }
}

/**
 * The sample package shown on the landing page (a Lagos skincare brand), from the Craft design.
 * Illustrative marketing content, not a real client. The landing page and the sample PDF both read it.
 */

export type HookTone = 'pink' | 'sky' | 'orange' | 'green';
export interface SampleHook { lang: 'pidgin' | 'english'; style: string; tone: HookTone; where: string; text: string; angle: string }
export interface SampleShot { time: string; color: string; shot: string; direction: string; line: string }

export const SAMPLE_BUSINESS = 'Glow Skin NG — Vitamin C Glow Set, Lagos';
export const SAMPLE_GREETING = 'Hi! I saw your Glow Set video and want to order.';

export const SAMPLE_HOOKS: SampleHook[] = [
  { lang: 'pidgin', style: 'Nigerian Pidgin', tone: 'pink', where: 'Instagram Reels & TikTok', text: 'If Lagos sun and borehole water don turn your face two colours, stop scrolling.', angle: 'Everyday Lagos weather' },
  { lang: 'english', style: 'Direct English', tone: 'sky', where: 'Facebook & YouTube Shorts', text: 'Three ways to tell if your Vitamin C serum went bad before it left the shelf.', angle: 'Fresh batch quality' },
  { lang: 'english', style: 'Street-smart', tone: 'orange', where: 'Instagram Stories', text: 'You leave home 5:30am for Third Mainland Bridge. You don’t have time for 7 steps.', angle: 'Busy 9-to-5 routine' },
  { lang: 'english', style: 'Offer-first', tone: 'green', where: 'WhatsApp click-to-chat', text: 'Order before 3pm and our Lekki or Ikeja rider knocks before dinner.', angle: 'Same-day delivery' },
  { lang: 'pidgin', style: 'Nigerian Pidgin', tone: 'pink', where: 'TikTok', text: 'Na small bottle, but e dey do the work wey big jar no fit do.', angle: 'Value for money' },
  { lang: 'pidgin', style: 'Pidgin offer', tone: 'green', where: 'WhatsApp click-to-chat', text: 'Buy the Glow Set today, we go add travel cleanser free. Tap below.', angle: 'Free gift' },
];

export const SAMPLE_SHOTS: SampleShot[] = [
  { time: '0:00 – 0:03', color: '#F472B6', shot: 'Shot 1 · Close-up', direction: 'Face a bright window. Hold the bottle close to the lens, then pull back to your face.', line: 'If Lagos sun and borehole water don turn your face two colours, stop scrolling.' },
  { time: '0:03 – 0:11', color: '#FB923C', shot: 'Shot 2 · Texture proof', direction: 'Two drops on the back of your hand. Show the light, non-greasy finish in natural light.', line: 'Most serums sit in hot stores before they reach you. Ours is made fresh every week.' },
  { time: '0:11 – 0:25', color: '#34D399', shot: 'Shot 3 · Offer and call to action', direction: 'Hold up the Glow Set and the free travel cleanser, then point down to the WhatsApp button.', line: 'Get the Glow Set for ₦18,500 with a free travel cleanser. Tap “Send WhatsApp message” for same-day Lagos delivery.' },
];

export const SAMPLE_TRACKING = [
  'Link your WhatsApp Business number to your Facebook Page.',
  'Choose Engagement → Messaging apps when you create the ad.',
  `Use a pre-filled greeting so you know which ad brought each buyer: “${SAMPLE_GREETING}”`,
];

export const scriptToText = (shots: SampleShot[]) => shots.map((s) => `${s.time}  ${s.shot}: ${s.direction}\n  Say: “${s.line}”`).join('\n');

/** The whole sample as plain text, for the PDF. */
export function samplePackageText(appName: string): string {
  return [
    `${appName} — sample campaign package`,
    SAMPLE_BUSINESS,
    'This is an example made for illustration. Your package is written from your own interview.',
    '',
    'HOOKS',
    ...SAMPLE_HOOKS.map((h, i) => `${i + 1}. “${h.text}”\n   ${h.style} · ${h.where} · Angle: ${h.angle}`),
    '',
    'VIDEO SCRIPT AND SHOT LIST — 25-second vertical video, shoot it on your phone',
    scriptToText(SAMPLE_SHOTS),
    '',
    'TRACKING — CLICK-TO-WHATSAPP (no website needed)',
    ...SAMPLE_TRACKING.map((t, i) => `${i + 1}. ${t}`),
    '',
    'YOUR AD ACCOUNT',
    'Set up a Meta ad account in your own business name. You pay Meta directly; nobody takes a cut of your ad spend.',
  ].join('\n');
}

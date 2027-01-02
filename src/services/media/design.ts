/**
 * What an owner can choose for a banner: the layout, colour, font, emojis and icons, a short sticker and a movement.
 * Only names and labels live here (no image code), so the website can show the choices and the media service can draw
 * them. Every font has the ₦ sign; emojis are Noto Emoji pictures (Apache 2.0) in public/banner/emoji.
 */
export const STYLES = {
  classic: { label: 'Photo with words', about: 'The photo fills the banner' },
  bold: { label: 'Bold colour', about: 'Your colour under the photo' },
  clean: { label: 'Clean white', about: 'Bright and simple' },
  side: { label: 'Side by side', about: 'Words left, photo right' },
  card: { label: 'Framed card', about: 'A border in your colour' },
  slant: { label: 'Slanted', about: 'A diagonal cut, full of energy' },
} as const;

/** `family` and `weight` are what the text engine asks for; `size` evens out fonts that draw larger or smaller. */
export const FONTS = {
  inter: { label: 'Clean', file: 'Inter.ttf', family: 'Inter', weight: 'bold', size: 1 },
  montserrat: { label: 'Modern', file: 'Montserrat.ttf', family: 'Montserrat', weight: '800', size: 0.96 },
  anton: { label: 'Loud', file: 'Anton.ttf', family: 'Anton', weight: 'normal', size: 1.12 },
  oswald: { label: 'Tall', file: 'Oswald.ttf', family: 'Oswald', weight: '600', size: 1.1 },
  merriweather: { label: 'Elegant', file: 'Merriweather.ttf', family: 'Merriweather', weight: 'bold', size: 0.94 },
  lobster: { label: 'Friendly', file: 'Lobster.ttf', family: 'Lobster', weight: 'normal', size: 1.12 },
  pacifico: { label: 'Handwritten', file: 'Pacifico.ttf', family: 'Pacifico', weight: 'normal', size: 0.98 },
} as const;

export const COLOURS = ['#141416', '#0f766e', '#15803d', '#1d4ed8', '#7e22ce', '#be123c', '#c2410c', '#ffd23f'] as const;

export const EMOJIS = [
  'fire', 'star', 'sparkles', 'heart', 'heart_eyes', 'smile', 'cool', 'wow', 'party', 'clap', 'thumbs_up', 'ok', 'point_right', 'point_down', 'wave',
  'hundred', 'check', 'alarm', 'gift', 'cart', 'bags', 'money_bag', 'money', 'label', 'rocket', 'truck', 'phone', 'chat', 'megaphone', 'crown', 'gem',
  'dress', 'shoe', 'handbag', 'lipstick', 'food', 'burger', 'cake', 'house', 'car', 'book', 'muscle',
] as const;

/** Craft's own line icons, drawn on a 24×24 grid in the banner's accent colour. */
export const ICONS: Record<string, string> = {
  chat: 'M4 5h16v11H10l-5 4v-4H4z', phone: 'M7 3h10v18H7zM11 18h2', cart: 'M3 4h3l2 11h10l2-8H7M9 20h.01M17 20h.01', bag: 'M5 8h14l1 13H4zM9 8a3 3 0 0 1 6 0',
  tag: 'M3 12V4h8l10 10-8 7zM7.5 8h.01', truck: 'M2 6h12v10H2zM14 10h5l3 3v3h-8M6 19h.01M18 19h.01', shield: 'M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6zM8.5 12l2.5 2.5 4.5-5',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2', pin: 'M12 21s7-6 7-12a7 7 0 0 0-14 0c0 6 7 12 7 12zM12 9h.01', arrow: 'M4 12h15M13 6l6 6-6 6',
  send: 'M21 3L3 11l7 3 3 7zM10 14L21 3', gift: 'M4 11h16v10H4zM3 7h18v4H3zM12 7v14M12 7c-5 0-5-5-2-4 2 .5 2 4 2 4s0-3.5 2-4c3-1 3 4-2 4',
};

export const EFFECTS = {
  none: { label: 'Still', about: 'The smallest files; every website accepts them' },
  pulse: { label: 'Button pulse', about: 'The button gently grows and shrinks' },
  bounce: { label: 'Bounce', about: 'Your emoji or sticker hops' },
  wiggle: { label: 'Wiggle', about: 'Your emoji or sticker rocks side to side' },
  shine: { label: 'Shine', about: 'A light passes over the button' },
} as const;

/** Which part of the photo to keep when a banner shape cuts some of it off. */
export const FOCUS = { auto: 'Let Craft choose', top: 'The top', middle: 'The middle', bottom: 'The bottom' } as const;

export const MAX_GRAPHICS = 2;
export const BADGE_LENGTH = 12;

export interface BannerDesign {
  style: keyof typeof STYLES;
  colour: string;
  font: keyof typeof FONTS;
  /** emoji:<name>, icon:<name> or own:<the id of a picture the owner uploaded>. */
  graphics: string[];
  badge: string;
  effect: keyof typeof EFFECTS;
  focus: keyof typeof FOCUS;
}

export const DEFAULT_DESIGN: BannerDesign = { style: 'classic', colour: COLOURS[0], font: 'inter', graphics: [], badge: '', effect: 'none', focus: 'auto' };

/** Where each way of speaking starts; the owner can change everything. */
export const DESIGN_FOR_TONE: Record<string, Partial<BannerDesign>> = {
  direct: {},
  warm: { style: 'card', colour: '#c2410c', font: 'lobster' },
  premium: { style: 'clean', colour: '#141416', font: 'merriweather' },
  urgent: { style: 'slant', colour: '#be123c', font: 'anton', effect: 'pulse' },
};

const has = (o: object, k: unknown): boolean => typeof k === 'string' && Object.hasOwn(o, k);

/** Only choices that exist get through; anything else falls back to the default. */
export function cleanDesign(d: any): BannerDesign {
  const graphics = (Array.isArray(d?.graphics) ? d.graphics : []).map(String).filter((g: string) => {
    const [kind, id] = g.split(':');
    return kind === 'emoji' ? (EMOJIS as readonly string[]).includes(id) : kind === 'icon' ? has(ICONS, id) : kind === 'own' && /^[1-9]\d{0,14}$/.test(id);
  });
  return {
    style: has(STYLES, d?.style) ? d.style : DEFAULT_DESIGN.style,
    colour: /^#[0-9a-f]{6}$/i.test(String(d?.colour)) ? String(d.colour).toLowerCase() : DEFAULT_DESIGN.colour,
    font: has(FONTS, d?.font) ? d.font : DEFAULT_DESIGN.font,
    graphics: ([...new Set(graphics)] as string[]).slice(0, MAX_GRAPHICS),
    badge: withoutEmoji(String(d?.badge ?? '')).slice(0, BADGE_LENGTH).trim(),
    effect: has(EFFECTS, d?.effect) ? d.effect : DEFAULT_DESIGN.effect,
    focus: has(FOCUS, d?.focus) ? d.focus : DEFAULT_DESIGN.focus,
  };
}

/** Typed emojis are not in the banner fonts and would print as empty boxes; owners add them as pictures instead. */
export const withoutEmoji = (t: string) => t.replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\u{1F3FB}-\u{1F3FF}\u200D\uFE0F\u20E3]/gu, '').replace(/\s+/g, ' ').trim();

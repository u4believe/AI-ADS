import { destinationUrl, phoneDigits, type DestinationKind } from "./destination.ts";
import { BENCHMARKS, CREATIVE_RULES, FREQUENCY, SIZES, type FormatId } from "./data.ts";

export type CreativeInput = {
  businessName: string;
  offer: string;
  /** Price point in naira, if there is one. Specific figures outperform. */
  priceNgn?: number;
  category?: string;
  /** Where the click goes. WhatsApp is the recommended default for SMEs. */
  destination: {
    kind: DestinationKind;
    whatsappNumber?: string;
    phoneNumber?: string;
    url?: string;
    prefilledMessage?: string;
  };
  /** Which routes the creative must serve, so the size list matches. */
  routes?: string[];
  tone?: "direct" | "warm" | "premium" | "urgent";
  includePriorityThree?: boolean;
  /** Hooks Craft already wrote and the owner starred for this product: used as the first headline options. */
  hooks?: string[];
};

export type CreativeBrief = {
  businessName: string;
  recommendedFormat: { id: FormatId; label: string; why: string; expectedCtrRange: string };
  sizes: Array<{ size: string; name: string; where: string; priority: number; maxBytes: number }>;
  weightBudget: {
    googleHardLimitBytes: number;
    nigeriaTargetBytes: number;
    why: string;
  };
  copy: {
    headlines: string[];
    subheads: string[];
    ctas: string[];
    rules: string[];
  };
  destination: {
    resolvedUrl: string | null;
    kind: string;
    why: string;
    testInstruction: string;
  };
  designDirection: string[];
  mustNotDo: string[];
  refreshCadenceWeeks: number;
  productionChecklist: string[];
};

function waUrl(number: string, message?: string): string {
  const base = `https://wa.me/${phoneDigits(number)}`;
  return message ? `${base}?text=${encodeURIComponent(message)}` : base;
}

export function buildCreativeBrief(input: CreativeInput): CreativeBrief {
  const price = input.priceNgn;
  const tone = input.tone ?? "direct";

  // Native outperforms banner by ~2.5x; recommend it wherever the route allows.
  const routeStr = (input.routes ?? []).join(" ");
  const nativeAvailable = /native|sponsored|taboola|outbrain/i.test(routeStr) || routeStr === "";
  const formatId: FormatId = nativeAvailable ? "native" : "standard_banner_open_exchange";
  const bench = BENCHMARKS[formatId];

  const sizes = SIZES.filter((s) => (input.includePriorityThree ? true : s.priority <= 2)).map((s) => ({
    size: s.size,
    name: s.name,
    where: s.where,
    priority: s.priority,
    maxBytes: CREATIVE_RULES.targetBytesNigeria,
  }));

  const priceText = price ? `₦${price.toLocaleString()}` : null;

  const headlines: string[] = [];
  if (priceText) {
    headlines.push(`${input.offer} — ${priceText}`);
    headlines.push(`${priceText}. ${input.offer}.`);
    headlines.push(`${input.offer} from ${priceText}`);
  } else {
    headlines.push(input.offer);
    headlines.push(`${input.offer} — ${input.businessName}`);
  }
  // Hooks the owner already chose from Craft's campaign come first: they were written and scored for this customer.
  headlines.unshift(...(input.hooks ?? []).filter((h) => h.length <= 90).slice(0, 4));
  // One headline in the chosen way of speaking, near the top. No made-up deadlines or discounts.
  const spoken = {
    direct: `Order ${input.offer} today`,
    warm: `You’ll love this: ${input.offer}`,
    premium: `${input.offer}, done properly`,
    urgent: `Don’t wait. Get ${input.offer} now`,
  }[tone];
  if (spoken.length <= 90) headlines.splice(1, 0, spoken);

  const ctas =
    input.destination.kind === "whatsapp"
      ? ["Chat on WhatsApp", "Message us now", "Send a WhatsApp"]
      : {
          call: ["Call now", "Speak to us"],
          whatsapp_group: ["Join our group", "Join on WhatsApp", "Get updates"],
          telegram: ["Join on Telegram", "Open Telegram", "Get updates"],
          instagram: ["See our page", "Follow us", "See more"],
          landing_page: ["See prices", "Order now", "Get a quote"],
        }[input.destination.kind];

  const { kind, url, phoneNumber } = input.destination;
  const resolvedUrl =
    kind === "call"
      ? phoneNumber ? `tel:+${phoneDigits(phoneNumber)}` : null
      : kind !== "whatsapp"
      ? url ? destinationUrl(kind, url) : null
      : input.destination.whatsappNumber
      ? waUrl(
          input.destination.whatsappNumber,
          input.destination.prefilledMessage ??
            `Hi ${input.businessName}, I saw your ad about ${input.offer}.`,
        )
      : null;

  return {
    businessName: input.businessName,
    recommendedFormat: {
      id: formatId,
      label: bench.label,
      why: nativeAvailable
        ? "Native units average 1.16% CTR against 0.46% for standard banners — roughly 2.5x. Format choice outperforms design polish."
        : "Only standard banner inventory is available on the selected routes.",
      expectedCtrRange: `${(bench.ctrLow * 100).toFixed(2)}%–${(bench.ctrHigh * 100).toFixed(2)}%`,
    },
    sizes,
    weightBudget: {
      googleHardLimitBytes: CREATIVE_RULES.maxBytesGoogle,
      nigeriaTargetBytes: CREATIVE_RULES.targetBytesNigeria,
      why: "On metered mobile data a heavy creative loads after the reader has scrolled past. A compressed JPG that renders instantly beats a sharper PNG that arrives late.",
    },
    copy: {
      headlines,
      subheads: [
        priceText ? `${input.businessName} · ${priceText}` : input.businessName,
        input.category ? `${input.category} · ${input.businessName}` : input.businessName,
      ],
      ctas,
      rules: [
        "One message per unit. A banner is read in under two seconds.",
        priceText
          ? `Keep ${priceText} in the creative — a specific naira figure outperforms brand language.`
          : "Add a specific price if one exists; vague brand language wastes the attention window.",
        "Local number format and naira symbol. Dollar pricing on a Nigerian placement reads as a scam.",
        "No small print. If the offer needs it, the offer is too complicated for the format.",
      ],
    },
    destination: {
      resolvedUrl,
      kind: input.destination.kind,
      why:
        input.destination.kind === "whatsapp"
          ? "Click-to-WhatsApp is the single highest-leverage decision in the SME funnel — it removes the form, the page load and the trust gap at once."
          : kind === "whatsapp_group" || kind === "telegram"
          ? "People join and keep hearing from you, so one tap can lead to many sales. But you cannot see which website each person came from, and nobody asks to buy until you start the conversation."
          : kind === "call"
          ? "Best when people need to talk before they buy. Have someone ready to pick up while the ad runs."
          : "A page adds a load step and a trust gap. Use WhatsApp unless there is a reason not to.",
      testInstruction: {
        whatsapp: "Open the link on a real phone on mobile data, not on wifi, and check that the chat opens with your message already typed.",
        whatsapp_group: "Open the link on a phone that is not in the group yet, and check that it offers to join. If you reset the invite link, the banner stops working.",
        telegram: "Open the link on a phone with Telegram and on one without it, and check that both show your channel, group or chat.",
        call: "Tap the link on a real phone and check that it dials the right number.",
        instagram: "Open the link on a real phone and check that it shows the right page.",
        landing_page: "Open the link on a real phone on mobile data, not on wifi, and check how long the page takes to appear.",
      }[kind],
    },
    designDirection: [
      `Faces lift engagement by roughly ${(CREATIVE_RULES.faceLiftLow * 100).toFixed(0)}–${(CREATIVE_RULES.faceLiftHigh * 100).toFixed(0)}% — use a real person where the offer allows.`,
      `Design vertical-first: vertical formats carry ${(CREATIVE_RULES.verticalViewabilityLiftLow * 100).toFixed(0)}–${(CREATIVE_RULES.verticalViewabilityLiftHigh * 100).toFixed(0)}% higher mobile viewability.`,
      "High contrast between the price and the background; it is the one element that must survive a two-second glance.",
      "Produce both an animated HTML5 set for programmatic and a static JPG/PNG set for direct bookings — many Nigerian publishers accept static only.",
    ],
    mustNotDo: [
      "Do not use a competitor's brand name, logo or likeness.",
      "Do not imply an endorsement that does not exist.",
      "Do not claim a discount that is not real — Google and Meta both reject it, and it damages the WhatsApp conversation.",
      "Do not put text below roughly 12px in a banner; it is unreadable at render size.",
    ],
    refreshCadenceWeeks: FREQUENCY.creativeRefreshWeeks,
    productionChecklist: [
      `Export all ${sizes.length} sizes`,
      `Confirm every file is under ${(CREATIVE_RULES.targetBytesNigeria / 1000).toFixed(0)}KB`,
      "Static and animated variants both produced",
      "Destination URL tested on mobile data on a real device",
      "Price and phone number proofread against the business's own listing",
    ],
  };
}

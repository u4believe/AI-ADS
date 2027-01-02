'use client';
/** "Where a tap goes" in the creative brief: only the boxes the chosen place needs are shown. */
import { useState } from 'react';
import { Field, inputClass } from './ui.tsx';

const PLACES = {
  whatsapp: 'A WhatsApp chat with you', whatsapp_group: 'Your WhatsApp group or channel', telegram: 'Telegram (channel, group or chat)',
  landing_page: 'A web page', instagram: 'Your Instagram page', call: 'A phone call',
} as const;
const LINK = {
  whatsapp_group: ['Group or channel invite link', 'In WhatsApp: open the group or channel, tap its name, then “Invite via link” or “Share”, and copy the link.', 'https://chat.whatsapp.com/…'],
  telegram: ['Telegram link or name', 'The link to your channel, group or account, or its @name.', 'https://t.me/yourshop or @yourshop'],
  landing_page: ['Web page address', 'The page people should see first, such as the product itself.', 'https://yourshop.com/bags'],
  instagram: ['Instagram link or name', undefined, '@yourshop'],
} as const;

export function DestinationFields({ initial }: { initial: { kind?: string; whatsapp_number?: string; phone_number?: string; url?: string; prefilled_message?: string } }) {
  const first = (initial.kind && initial.kind in PLACES ? initial.kind : 'whatsapp') as keyof typeof PLACES;
  const [kind, setKind] = useState(first);
  const link = kind in LINK ? LINK[kind as keyof typeof LINK] : null;
  return (
    <>
      <Field label="Where a tap goes" hint="What opens when someone taps your banner.">
        <select name="destination_kind" value={kind} onChange={(e) => setKind(e.target.value as keyof typeof PLACES)} className={inputClass}>
          {Object.entries(PLACES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </Field>
      {kind === 'whatsapp' && (
        <>
          <Field label="WhatsApp number" hint="The number people will chat with."><input name="whatsapp_number" type="tel" required placeholder="+234 803 000 0000" defaultValue={initial.whatsapp_number ?? ''} className={inputClass} /></Field>
          <Field label="First message, already typed for them (optional)"><input name="prefilled_message" maxLength={300} placeholder="Hi, I saw your ad. Is the 500ml still available?" defaultValue={initial.prefilled_message ?? ''} className={inputClass} /></Field>
        </>
      )}
      {kind === 'call' && <Field label="Phone number" hint="The number the phone will dial."><input name="phone_number" type="tel" required placeholder="+234 803 000 0000" defaultValue={initial.phone_number ?? ''} className={inputClass} /></Field>}
      {link && <Field label={link[0]} hint={link[1]}><input key={kind} name="url" required placeholder={link[2]} defaultValue={kind === first ? initial.url ?? '' : ''} className={inputClass} /></Field>}
    </>
  );
}

import { missingRequired } from '../../../core/interview.ts';
import { CampaignList } from '../../../web/components/campaigns.tsx';
import { ButtonLink, Card, Page } from '../../../web/components/ui.tsx';
import { asOwnerOk, campaignsOf, requireOwner } from '../../../web/server.ts';

export default async function Campaigns() {
  const s = await requireOwner();
  const [rows, { profile }] = await Promise.all([campaignsOf(s), asOwnerOk(s, 'get_business_profile')]);
  const ready = missingRequired(profile).length === 0;
  return (
    <Page title="Campaigns" width="max-w-5xl" lead="Offer, angles, hooks, then ads. You choose at every step."
      action={ready && rows.length > 0 ? <ButtonLink href="/margin">New campaign</ButtonLink> : undefined}>
      {rows.length ? <CampaignList rows={rows} /> : (
        <Card>
          <h2 className="serif text-[22px]">No campaigns yet</h2>
          <p className="mt-1 text-sm text-muted">{ready ? 'Check what one sale is worth to you, then Craft writes your first three offers.' : 'Finish the interview first, so Craft knows what you sell and what you can afford.'}</p>
          <ButtonLink href={ready ? '/margin' : '/interview'} className="mt-4">{ready ? 'Start a campaign' : 'Continue the interview'}</ButtonLink>
        </Card>
      )}
    </Page>
  );
}

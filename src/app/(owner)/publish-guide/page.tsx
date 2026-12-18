import { readContent } from '../../../core/content.ts';
import { Card, Page } from '../../../web/components/ui.tsx';
import { requireOwner } from '../../../web/server.ts';

/** Renders content/publish-guide.md: headings, numbered steps, quotes and paragraphs. Edit the file to change the guide. */
function render(md: string) {
  const blocks: React.ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length) blocks.push(<ol key={blocks.length} className="list-decimal space-y-3 pl-6">{list.map((x, i) => <li key={i}>{x}</li>)}</ol>);
    list = [];
  };
  for (const line of md.split('\n')) {
    if (/^\d+\.\s/.test(line)) { list.push(line.replace(/^\d+\.\s/, '')); continue; }
    flush();
    if (line.startsWith('# ')) continue; // the page title
    else if (line.startsWith('## ')) blocks.push(<h2 key={blocks.length} className="pt-2 text-lg font-semibold">{line.slice(3)}</h2>);
    else if (line.startsWith('> ')) continue; // internal notes for the team, not for owners
    else if (line.trim()) blocks.push(<p key={blocks.length}>{line}</p>);
  }
  flush();
  return blocks;
}

export default async function PublishGuide() {
  await requireOwner();
  return (
    <Page title="Publish your ad" lead="Paste your package into Meta, TikTok or YouTube — only the platforms you chose. Keep your package open in another tab.">
      <Card><div className="space-y-4">{render(readContent('publish-guide.md'))}</div></Card>
    </Page>
  );
}

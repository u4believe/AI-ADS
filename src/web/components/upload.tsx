'use client';
/**
 * Uploads the owner's pictures one at a time, making large phone photos smaller first: quicker on mobile data, and
 * within the 4.5 MB a request may carry when the website runs on Vercel. Without JavaScript the form still posts as it is.
 */
import { useRouter } from 'next/navigation';
import { useState } from 'react';

const KEEP_AS_IS = 3 * 1024 * 1024;
const LONGEST_SIDE = 2400;

export async function smaller(file: File): Promise<File> {
  if (file.size <= KEEP_AS_IS) return file;
  try {
    const img = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const k = Math.min(1, LONGEST_SIDE / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * k);
    canvas.height = Math.round(img.height * k);
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    const as = (type: string) => new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.9));
    // WebP keeps a logo's see-through background; a browser that cannot make it answers with a PNG, so try JPEG then.
    let out = await as('image/webp');
    if (!out || out.type !== 'image/webp') out = await as('image/jpeg');
    return out && out.size < file.size ? new File([out], file.name, { type: out.type }) : file;
  } catch {
    return file;   // not a picture this browser can open: the server explains what it accepts
  }
}

export function UploadForm({ children, className }: { children: React.ReactNode; className?: string }) {
  const router = useRouter();
  const [status, setStatus] = useState('');
  const send = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const all = new FormData(form);
    const files = all.getAll('files').filter((f): f is File => f instanceof File && f.size > 0);
    const studio = `/campaigns/${all.get('campaign_id')}/studio`;
    let error: string | null = null;
    for (const [i, file] of files.entries()) {
      setStatus(`Uploading ${i + 1} of ${files.length}…`);
      const one = new FormData();
      one.set('campaign_id', String(all.get('campaign_id')));
      one.set('kind', String(all.get('kind')));
      one.set('files', await smaller(file));
      try {
        // The route answers by redirecting to the studio, with ?error= when it refused the picture.
        const res = await fetch(form.action, { method: 'POST', body: one });
        error = new URL(res.url).searchParams.get('error') ?? (res.status === 413 ? `${file.name} is too large. Try a smaller picture.` : res.ok ? null : 'Could not save the picture. Please try again.');
      } catch { error = 'The upload was interrupted. Check your connection and try again.'; }
      if (error) break;
    }
    setStatus('');
    if (!error) form.reset();
    router.push(`${studio}?${error ? `error=${encodeURIComponent(error)}` : 'uploaded=1'}`);
    router.refresh();
  };
  return (
    <form action="/api/creative/assets" method="post" encType="multipart/form-data" onSubmit={send} className={className} aria-busy={!!status}>
      <fieldset disabled={!!status} className="contents">{children}</fieldset>
      {status && <p role="status" className="w-full text-sm text-muted">{status}</p>}
    </form>
  );
}

import type { Metadata, Viewport } from 'next';
import { APP_NAME } from '../web/brand.ts';
import { RegisterServiceWorker } from '../web/components/pwa.tsx';
import { UsageBeacon } from '../web/components/usage.tsx';
import './globals.css';

export const metadata: Metadata = {
  title: APP_NAME,
  description: 'Answer a short interview. Walk away with offers, hooks, scripts and a publish plan for your own ad account, without hiring an agency.',
  applicationName: APP_NAME,
  appleWebApp: { capable: true, title: APP_NAME, statusBarStyle: 'default' },
  icons: { icon: '/icons/icon-192.png', apple: '/icons/apple-touch-icon.png' },
};

export const viewport: Viewport = {
  themeColor: '#ffffff',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning>
      <head>
        {/* Applies the saved light or dark choice before the first paint (see next/dist/docs: preventing-flash-before-hydration). */}
        <script dangerouslySetInnerHTML={{ __html: "try{if(localStorage.getItem('craft-theme')==='dark')document.documentElement.dataset.theme='dark'}catch(e){}" }} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link href="https://fonts.googleapis.com/css2?family=Newsreader:ital,opsz,wght@0,6..72,400..600;1,6..72,400&family=Plus+Jakarta+Sans:wght@400..800&display=swap" rel="stylesheet" />
      </head>
      <body className="min-h-screen overflow-x-hidden antialiased">
        {children}
        <RegisterServiceWorker />
        <UsageBeacon />
      </body>
    </html>
  );
}

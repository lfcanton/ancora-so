import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import './globals.css';
import { SITE_ORIGIN } from '@/lib/site';
import { PeekPortal } from './PeekPortal';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_ORIGIN),
  title: 'Job Board',
};

export default function RootLayout({
  children,
  peek,
}: {
  children: ReactNode;
  peek?: ReactNode;
}) {
  return (
    <html lang="en">
      <body className="jb:bg-surface-shell jb:font-sans jb:text-text-primary">
        {children}
        <PeekPortal peek={peek ?? null} />
      </body>
    </html>
  );
}

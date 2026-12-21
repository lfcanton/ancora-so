import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import '@fontsource/montserrat/latin-700.css';
import './globals.css';
import { PRODUCT_NAME, PRODUCT_ORIGIN } from '@/lib/brand';
import { PeekPortal } from './PeekPortal';

export const metadata: Metadata = {
  metadataBase: new URL(PRODUCT_ORIGIN),
  title: PRODUCT_NAME,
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

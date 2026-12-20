import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import '@fontsource/inter/latin-400.css';
import '@fontsource/inter/latin-500.css';
import './globals.css';

export const metadata: Metadata = {
  title: 'Job Board',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="jb:bg-surface-shell jb:font-sans jb:text-text-primary">
        {children}
      </body>
    </html>
  );
}

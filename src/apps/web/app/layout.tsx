import type { ReactNode } from 'react';
import './globals.css';
export const metadata = { title: 'Clinic | Care workspace', description: 'Local clinic registration and appointment workspace' };
export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}

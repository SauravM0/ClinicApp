import type { ReactNode } from 'react';
import { AuthProvider } from '../shared/auth';
import { UmamiTracker } from '../shared/UmamiTracker';
import './globals.css';

export const metadata = {
  title: 'Clinic | Care workspace',
  description: 'Role-separated Indian clinic and hospital workspace',
};

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <AuthProvider>{children}</AuthProvider>
        <UmamiTracker />
      </body>
    </html>
  );
}

import { Suspense } from 'react';
import { ConsultView } from '../../../portals/doctor/ConsultView';

export default function DoctorConsultPage() {
  return (
    <Suspense
      fallback={
        <main className="workspace">
          <p className="muted">Loading consultation…</p>
        </main>
      }
    >
      <ConsultView />
    </Suspense>
  );
}

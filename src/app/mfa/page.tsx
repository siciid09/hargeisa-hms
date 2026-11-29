import { Suspense } from 'react';

import { MfaScreen } from '@/components/auth/mfa-screen';

export const metadata = { title: 'Authenticator | Hospital Management' };

export default function MfaPage() {
  return <Suspense fallback={null}><MfaScreen /></Suspense>;
}

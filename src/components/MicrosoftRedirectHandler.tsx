import { useEffect, useRef } from 'react';
import { checkMicrosoftRedirect, integrationService, syncMicrosoftContacts } from '../lib/integrations';
import { toast } from '../lib/toast';
import { useAuth } from '../contexts/AuthContext';

export default function MicrosoftRedirectHandler() {
  const { user } = useAuth();
  const handledRef = useRef(false);

  useEffect(() => {
    if (handledRef.current) return;
    handledRef.current = true;

    checkMicrosoftRedirect()
      .then(async (connAccount) => {
        if (!connAccount) return;

        integrationService.save(connAccount);
        window.dispatchEvent(new Event('crm-integrations-updated'));
        toast('Microsoft account connected. Syncing contacts...', { icon: '🔄' });

        try {
          const count = await syncMicrosoftContacts(connAccount, user?.uid);
          window.dispatchEvent(new Event('crm-integrations-updated'));
          toast.success(`Synced ${count} new contacts from Outlook!`);
        } catch (err) {
          console.error(err);
          toast.error('Account connected, but failed to sync contacts.');
        }
      })
      .catch((err) => {
        console.error('Microsoft redirect handling failed:', err);
        toast.error('Microsoft sign-in returned, but the CRM could not finish connecting it.');
      });
  }, [user?.uid]);

  return null;
}

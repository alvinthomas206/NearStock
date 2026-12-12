'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { firebaseCommand } from '@/lib/firebase/services';
import { readMerchantSettings, type MerchantSettings } from '@/lib/merchant-modules';

const path = '/api/merchant/modules';
const fallback = readMerchantSettings();
const Context = createContext({
  settings: fallback, loaded: false, error: '',
  save: async (_settings: MerchantSettings) => {},
});

export const useMerchantModules = () => useContext(Context);

export function MerchantModulesProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState(fallback);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    firebaseCommand<MerchantSettings>(path).then((result) => {
      if (active) { setSettings(result); setLoaded(true); }
    }).catch((failure: unknown) => {
      if (active) setError(failure instanceof Error ? failure.message : 'Could not load merchant settings.');
    });
    return () => { active = false; };
  }, []);

  async function save(draft: MerchantSettings) {
    const updated = await firebaseCommand<MerchantSettings>(path, 'POST', draft);
    setSettings(updated);
  }

  return <Context.Provider value={{ settings, loaded, error, save }}>{children}</Context.Provider>;
}

import type { Firestore, Transaction } from 'firebase-admin/firestore';
import { readMerchantSettings, WORKING_MODULES, type MerchantSettings, type Module } from '../merchant-modules';
import { PosError } from '../pos';

export function moduleSettingsRef(db: Firestore, ownerId: string) {
  return db.collection('businesses').doc(ownerId).collection('settings').doc('modules');
}

export async function merchantSettings(db: Firestore, ownerId: string, tx?: Transaction) {
  const ref = moduleSettingsRef(db, ownerId);
  const row = tx ? await tx.get(ref) : await ref.get();
  return readMerchantSettings(row.data() as Partial<MerchantSettings> | undefined);
}

export function enforceModules(configuration: MerchantSettings, ...required: Module[]) {
  const disabled = required.find((key) => !configuration.enabled[key]);
  if (disabled) throw new PosError(`${WORKING_MODULES[disabled][0]} is disabled in Merchant Settings.`, 403);
}

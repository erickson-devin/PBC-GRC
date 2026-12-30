import { computeSha256 } from './audit/cryptoUtils';

/**
 * The short reference a screen or a ledger entry shows for an organization the reader may not belong to. An organization
 * id is built from the organization's name, so the id itself is never shown there (#448, #464). The same id always gives
 * the same reference, so a row on one screen can be matched with a row on another.
 */
export const organizationReference = async (id: string): Promise<string> => (await computeSha256(id)).replace('sim_hash_', '').slice(0, 8);

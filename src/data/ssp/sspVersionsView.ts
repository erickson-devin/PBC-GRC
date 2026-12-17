// How the stored SSP versions (#361) and the SPRS submissions (#362) read on screen: which version is current, what each person may do to a record, how the
// server's SPRS score compares with the one the browser showed. Pure except the document digest.

import type { TenantRole } from '../../types/tenant';
import type { CreateSspVersionResponse, SprsSubmission, SspVersion } from '../../types/sspVersions';
import { formatSprsScore } from '../reports/sprsCompiler';
import { sha256Hex } from '../../services/localEvidenceCopies';
import { sha256HexPure } from '../../utils/sha256Pure';
import { canRoleWrite, isOwnerLevel } from '../../utils/roles';

export type SspVersionDisplayStatus = 'DRAFT' | 'APPROVED' | 'SUPERSEDED' | 'DELETED';

/** The version the program stands on: the highest-numbered APPROVED one, or null while none is approved. */
export function currentApprovedVersion(all: readonly SspVersion[]): SspVersion | null {
  return all.filter((v) => v.status === 'APPROVED').reduce<SspVersion | null>((best, v) => (best === null || v.versionNumber > best.versionNumber ? v : best), null);
}

/** The status shown: an APPROVED version with a later APPROVED one is SUPERSEDED (it stays approved on record, but is no longer current). */
export function sspVersionDisplayStatus(v: SspVersion, all: readonly SspVersion[]): SspVersionDisplayStatus {
  if (v.status === 'APPROVED') return currentApprovedVersion(all)?.versionNumber === v.versionNumber ? 'APPROVED' : 'SUPERSEDED';
  return v.status;
}

/** Approving needs the owner level, deleting a write role; both only on a DRAFT and never in an archived program. */
export function sspVersionActions(v: SspVersion, role: TenantRole | null, archived: boolean): { canApprove: boolean; canDelete: boolean } {
  const draft = v.status === 'DRAFT' && !archived;
  return { canApprove: draft && isOwnerLevel(role), canDelete: draft && canRoleWrite(role) };
}

/** Voiding needs the owner level, and only a submission not yet voided in a program that is not archived. */
export function sprsSubmissionActions(s: SprsSubmission, role: TenantRole | null, archived: boolean): { canVoid: boolean } {
  return { canVoid: !s.voided && !archived && isOwnerLevel(role) };
}

/** The server's score and the one the browser showed, as text (`clientText` is null when the browser sent none). */
export function sprsComparisonView(sprs: CreateSspVersionResponse['sprs']): { differs: boolean; serverText: string; clientText: string | null } {
  return {
    differs: sprs.differs,
    serverText: formatSprsScore({ score: sprs.serverScore }),
    clientText: sprs.clientScore === null ? null : formatSprsScore({ score: sprs.clientScore }),
  };
}

/** How many of the signable sections were signed off, as they stood when the version was saved. */
export function sectionReviewCount(v: SspVersion): { reviewed: number; total: number } {
  return { reviewed: v.sectionReviews.filter((s) => s.reviewed).length, total: v.sectionReviews.length };
}

/**
 * The SHA-256 and UTF-8 byte length of a generated document, as the server stores them. Uses the browser's crypto.subtle when the page has it and the
 * dependency-free implementation when it does not (a plain-HTTP install), so it always returns a digest.
 */
export async function sspDocumentDigest(html: string): Promise<{ sha256: string; length: number }> {
  const bytes = new TextEncoder().encode(html);
  const sha256 = (await sha256Hex(bytes.buffer as ArrayBuffer)) ?? sha256HexPure(bytes);
  return { sha256, length: bytes.byteLength };
}

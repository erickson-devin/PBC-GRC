import type { EnclaveAsset } from '../../types/telemetry';
import type { VmObservedHostWithAsset } from '../../types/vm';
import type { EolDraftPlan, LifecycleVerdict, OsLifecycleRow, OsLifecycleTable, OsMatch, OsProduct, UserDeviceRow, UserDeviceSummary } from '../../types/osLifecycle';
import type { ComplianceFramework } from '../../types/framework';
import { frameworkGuidance } from '../frameworkGuidance';
import { OS_LIFECYCLE_TABLE } from './osLifecycleTable';

/**
 * Operating system lifecycle logic (#245): pure, no React and no clock. The table is a parameter (the shipped one by default) and
 * "today" is always passed in. A date is used only from a row a person has verified, in a table a person has verified. An operating
 * system that cannot be identified is reported as unknown, never as supported.
 */

const ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const SHA256_PATTERN = /^[0-9a-f]{64}$/;

const isDate = (s: unknown): s is string => typeof s === 'string' && DATE_PATTERN.test(s) && !Number.isNaN(new Date(`${s}T00:00:00Z`).getTime()) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
/** Case-insensitive and whitespace-collapsed, the way names and profile keys are compared. */
const norm = (s: string): string => s.replace(/\s+/g, ' ').trim().toLowerCase();

/** The rows whose date may be used: none unless the table is verified, then only the rows a person verified. */
export function usableRows(t: OsLifecycleTable = OS_LIFECYCLE_TABLE): OsLifecycleRow[] {
  return t.meta.verified ? t.rows.filter((r) => r.verified) : [];
}

/** Problems with a lifecycle table, as plain text; an empty list means it is consistent. */
export function checkLifecycleTable(t: OsLifecycleTable): string[] {
  const problems: string[] = [];
  const productIds = new Set<string>();
  for (const p of t.products) {
    if (!ID_PATTERN.test(p.id)) problems.push(`product id "${p.id}" is not a valid id`);
    if (productIds.has(p.id)) problems.push(`product id "${p.id}" is used twice`);
    productIds.add(p.id);
  }
  const rowIds = new Set<string>();
  const nameOwners = new Map<string, Set<string>>();
  for (const r of t.rows) {
    if (!ID_PATTERN.test(r.id)) problems.push(`row id "${r.id}" is not a valid id`);
    if (rowIds.has(r.id)) problems.push(`row id "${r.id}" is used twice`);
    rowIds.add(r.id);
    const product = t.products.find((p) => p.id === r.productId);
    if (!product) problems.push(`row ${r.id} names the unknown product "${r.productId}"`);
    if (r.endOfLife !== null && !isDate(r.endOfLife)) problems.push(`row ${r.id} has an end of life that is not a date`);
    if (r.extendedSupportEnd !== null && !isDate(r.extendedSupportEnd)) problems.push(`row ${r.id} has an extended support end that is not a date`);
    if ((r.endOfLife === null) !== (r.datePolicy === 'NO_VENDOR_DATE')) problems.push(`row ${r.id} must have an end of life exactly when its date policy is DATE`);
    if (product && !product.vendorPublishesDates && r.datePolicy !== 'NO_VENDOR_DATE') problems.push(`row ${r.id} carries a date but the vendor of ${product.id} publishes none`);
    if (r.extendedSupportEnd !== null && (r.endOfLife === null || !(r.extendedSupportEnd > r.endOfLife))) problems.push(`row ${r.id} has extended support that does not end after the end of life`);
    if (r.verified) {
      if (!/^https:\/\/[^/\s]+/.test(r.source.url)) problems.push(`verified row ${r.id} needs an https source address`);
      if (!isDate(r.source.retrievedOn)) problems.push(`verified row ${r.id} needs the date its source was retrieved`);
      if (!SHA256_PATTERN.test(r.source.sha256)) problems.push(`verified row ${r.id} needs the SHA-256 of its source`);
    }
    for (const n of r.match.observedNames) {
      const owners = nameOwners.get(norm(n)) ?? new Set<string>();
      owners.add(r.productId);
      nameOwners.set(norm(n), owners);
    }
  }
  for (const [name, owners] of nameOwners) if (owners.size > 1) problems.push(`the scanner name "${name}" resolves to more than one product`);
  if (t.meta.verified) {
    if (t.meta.verifiedBy.trim() === '') problems.push('a verified table must name who verified it');
    if (!isDate(t.meta.verifiedOn)) problems.push('a verified table must record the date it was verified');
  }
  return problems;
}

/** The longest listed prefix the version starts with, ending at a boundary ("22.04" is a prefix of "22.04.4 LTS" but not of "22.040"); -1 for none. */
function prefixScore(version: string, prefixes: string[]): number {
  const ver = norm(version);
  let best = -1;
  for (const raw of prefixes) {
    const p = norm(raw);
    if (p === '' || !ver.startsWith(p)) continue;
    if (ver.length > p.length && /[a-z0-9]/.test(ver[p.length])) continue;
    if (p.length > best) best = p.length;
  }
  return best;
}

const unrecognised = (reason: 'blank' | 'custom' | 'no_match' | 'ambiguous'): OsMatch => ({ kind: 'unrecognised', reason });

/** Identify the operating system an asset is recorded with (its OS profile key or free text). All rows identify, verified or not. */
export function matchRecordedOs(osProfile: string, t: OsLifecycleTable = OS_LIFECYCLE_TABLE): OsMatch {
  const key = norm(typeof osProfile === 'string' ? osProfile : '');
  if (key === '') return unrecognised('blank');
  if (key === 'custom') return unrecognised('custom');
  const byRow = t.rows.filter((r) => r.match.recordedProfiles.some((p) => norm(p) === key));
  if (byRow.length > 0) {
    const products = new Set(byRow.map((r) => r.productId));
    if (products.size > 1) return unrecognised('ambiguous');
    if (byRow.length === 1) return { kind: 'row', rowId: byRow[0].id };
    return { kind: 'product', productId: byRow[0].productId, candidateRowIds: byRow.map((r) => r.id) };
  }
  const byProduct = t.products.filter((p) => (p.recordedProfiles ?? []).some((k) => norm(k) === key));
  if (byProduct.length > 1) return unrecognised('ambiguous');
  if (byProduct.length === 1) return { kind: 'product', productId: byProduct[0].id, candidateRowIds: t.rows.filter((r) => r.productId === byProduct[0].id).map((r) => r.id) };
  return unrecognised('no_match');
}

/** Identify the operating system a scanner reports (name and version). A name that fits no version prefix is known at the product level only. */
export function matchObservedOs(os: { name: string; version: string }, t: OsLifecycleTable = OS_LIFECYCLE_TABLE): OsMatch {
  const name = norm(typeof os?.name === 'string' ? os.name : '');
  if (name === '') return unrecognised('blank');
  const byName = t.rows.filter((r) => r.match.observedNames.some((n) => norm(n) === name));
  if (byName.length === 0) return unrecognised('no_match');
  const products = new Set(byName.map((r) => r.productId));
  if (products.size > 1) return unrecognised('ambiguous');
  const version = typeof os.version === 'string' ? os.version : '';
  const scored = byName
    .map((r) => ({ r, score: r.match.versionPrefixes.length === 0 ? 0 : prefixScore(version, r.match.versionPrefixes) }))
    .filter((x) => x.score >= 0);
  if (scored.length > 0) {
    const top = Math.max(...scored.map((x) => x.score));
    const best = scored.filter((x) => x.score === top);
    if (best.length === 1) return { kind: 'row', rowId: best[0].r.id };
    return { kind: 'product', productId: byName[0].productId, candidateRowIds: best.map((x) => x.r.id) };
  }
  return { kind: 'product', productId: byName[0].productId, candidateRowIds: byName.map((r) => r.id) };
}

function rowVerdict(row: OsLifecycleRow, today: string, usable: boolean): LifecycleVerdict {
  if (!usable) return 'unverified';
  if (row.datePolicy === 'NO_VENDOR_DATE' || row.endOfLife === null) return 'no_vendor_date';
  if (today > row.endOfLife) return 'past_eol';
  if (today === row.endOfLife) return 'ends_today';
  return 'supported';
}

/** The verdict for an identified OS on `today` (YYYY-MM-DD). Past end of life is judged on `endOfLife`; extended support never counts. */
export function evaluateLifecycle(m: OsMatch, today: string, t: OsLifecycleTable = OS_LIFECYCLE_TABLE): LifecycleVerdict {
  if (m.kind === 'unrecognised') return 'unknown';
  const usable = new Set(usableRows(t).map((r) => r.id));
  if (m.kind === 'row') {
    const row = t.rows.find((r) => r.id === m.rowId);
    return row ? rowVerdict(row, today, usable.has(row.id)) : 'unknown';
  }
  const candidates = m.candidateRowIds.map((id) => t.rows.find((r) => r.id === id)).filter((r): r is OsLifecycleRow => !!r);
  if (candidates.length === 0) return 'unknown';
  if (!t.meta.verified) return 'unverified';
  if (candidates.every((r) => usable.has(r.id) && r.endOfLife !== null && today > r.endOfLife)) return 'past_eol';
  if (candidates.every((r) => r.datePolicy === 'NO_VENDOR_DATE')) return 'no_vendor_date';
  return 'unknown';
}

type AssetPick = Pick<EnclaveAsset, 'id' | 'osProfile' | 'discoveryStatus' | 'cmmcAssetCategory' | 'sourceOrigin'>;
type ObservedPick = Pick<VmObservedHostWithAsset, 'assetId' | 'lastSeenAt'> & { os: { name: string; version: string } };

interface Group {
  key: string;
  product: OsProduct;
  row: OsLifecycleRow | null;
  candidateRowIds: string[];
  inventoryCount: number;
  unmanagedCount: number;
  scannerDiffers: number;
  scannerOnly: number;
  refinedByScanner: number;
  unconfirmedCount: number;
  assetIds: string[];
}

export type OsSortKey = { product: string; release: string; edition: string | null };

/** A sortable number for a Windows feature release ("22H2", "21H1") or a four digit year ("2004"); null for any other release name. */
function releaseKey(r: string): number | null {
  const half = /^(\d{2})H([12])$/i.exec(r);
  if (half) return Number(half[1]) * 100 + (half[2] === '1' ? 6 : 12);
  return /^\d{4}$/.test(r) ? Number(r) : null;
}

const numericCompare = (a: string, b: string): number => a.localeCompare(b, 'en', { numeric: true });

/** Product by name, then release oldest to newest, then edition. The table has no release date, so the release name decides. */
export function compareOsEntries(a: OsSortKey, b: OsSortKey): number {
  const ka = releaseKey(a.release);
  const kb = releaseKey(b.release);
  return numericCompare(a.product, b.product) || (ka !== null && kb !== null ? ka - kb : numericCompare(a.release, b.release)) || numericCompare(a.edition ?? '', b.edition ?? '');
}

/** The user devices of a program (the caller passes the program boundary), counted by operating system. Counts and asset ids only. */
export function buildUserDeviceSummary(
  input: { assets: AssetPick[]; observed: ObservedPick[] | null; unmanaged: { lifecycleId: string; count: number }[]; today: string },
  t: OsLifecycleTable = OS_LIFECYCLE_TABLE,
): UserDeviceSummary {
  const productById = new Map(t.products.map((p) => [p.id, p]));
  const rowById = new Map(t.rows.map((r) => [r.id, r]));
  const usable = new Set(usableRows(t).map((r) => r.id));

  const newest = new Map<string, ObservedPick>();
  for (const h of input.observed ?? []) {
    const cur = newest.get(h.assetId);
    if (!cur || h.lastSeenAt > cur.lastSeenAt) newest.set(h.assetId, h);
  }

  const groups = new Map<string, Group>();
  const group = (m: OsMatch & { kind: 'row' | 'product' }): Group | null => {
    const row = m.kind === 'row' ? rowById.get(m.rowId) ?? null : null;
    const product = productById.get(m.kind === 'row' ? row?.productId ?? '' : m.productId);
    if (!product) return null;
    const key = row ? `row:${row.id}` : `product:${product.id}`;
    let g = groups.get(key);
    if (!g) {
      g = {
        key, product, row,
        candidateRowIds: m.kind === 'product' ? m.candidateRowIds : [],
        inventoryCount: 0, unmanagedCount: 0, scannerDiffers: 0, scannerOnly: 0, refinedByScanner: 0, unconfirmedCount: 0, assetIds: [],
      };
      groups.set(key, g);
    }
    return g;
  };
  const productOf = (m: OsMatch): string | null => (m.kind === 'row' ? rowById.get(m.rowId)?.productId ?? null : m.kind === 'product' ? m.productId : null);
  const isUserDevice = (p: OsProduct) => p.deviceClass === 'client' || p.deviceClass === 'mobile';

  let unrecognisedCount = 0;
  let nonUserDeviceCount = 0;
  for (const a of input.assets) {
    if (a.discoveryStatus === 'DECOMMISSIONED' || a.cmmcAssetCategory === 'OUT_OF_SCOPE') continue;
    const r = matchRecordedOs(a.osProfile, t);
    const host = newest.get(a.id);
    const o: OsMatch | null = host ? matchObservedOs(host.os, t) : null;
    const rKnown = r.kind !== 'unrecognised';
    const oKnown = !!o && o.kind !== 'unrecognised';
    let target = null as OsMatch | null;
    let flag: 'refined' | 'scannerOnly' | 'differs' | null = null;
    if (rKnown) {
      target = r;
      if (r.kind === 'product' && o && o.kind === 'row' && productOf(o) === productOf(r)) {
        target = o;
        flag = 'refined';
      } else if (oKnown && o && (productOf(o) !== productOf(r) || (r.kind === 'row' && o.kind === 'row' && o.rowId !== r.rowId))) {
        flag = 'differs';
      }
    } else if (oKnown && o) {
      target = o;
      flag = 'scannerOnly';
    }
    if (!target || target.kind === 'unrecognised') {
      unrecognisedCount++;
      continue;
    }
    const pid = productOf(target);
    const product = pid ? productById.get(pid) : undefined;
    if (!product) {
      unrecognisedCount++;
      continue;
    }
    if (!isUserDevice(product)) {
      nonUserDeviceCount++;
      continue;
    }
    const g = group(target);
    if (!g) continue;
    g.inventoryCount++;
    g.assetIds.push(a.id);
    if (a.discoveryStatus === 'UNCONFIRMED_DISCOVERY') g.unconfirmedCount++;
    if (flag === 'refined') g.refinedByScanner++;
    else if (flag === 'scannerOnly') g.scannerOnly++;
    else if (flag === 'differs') g.scannerDiffers++;
  }

  for (const u of input.unmanaged) {
    const row = rowById.get(u.lifecycleId);
    const product = row ? productById.get(row.productId) : undefined;
    if (!row || !product || !isUserDevice(product) || !Number.isInteger(u.count) || u.count <= 0) continue;
    const g = group({ kind: 'row', rowId: row.id });
    if (g) g.unmanagedCount += u.count;
  }

  const rows: UserDeviceRow[] = [...groups.values()].map((g) => {
    const row = g.row;
    const shown = !!row && usable.has(row.id);
    const verdict = evaluateLifecycle(row ? { kind: 'row', rowId: row.id } : { kind: 'product', productId: g.product.id, candidateRowIds: g.candidateRowIds }, input.today, t);
    return {
      lifecycleId: row ? row.id : null,
      productId: g.product.id,
      label: row ? lifecycleRowLabel(row, g.product) : g.product.name,
      release: row ? row.release : '',
      edition: row ? row.edition : null,
      endOfLife: shown ? row!.endOfLife : null,
      extendedSupportEnd: shown ? row!.extendedSupportEnd : null,
      sourceName: row ? row.source.name : '',
      verdict,
      inventoryCount: g.inventoryCount,
      unmanagedCount: g.unmanagedCount,
      scannerDiffers: g.scannerDiffers,
      scannerOnly: g.scannerOnly,
      refinedByScanner: g.refinedByScanner,
      unconfirmedCount: g.unconfirmedCount,
      assetIds: [...g.assetIds].sort(),
    };
  });
  const productName = (id: string) => productById.get(id)?.name ?? id;
  rows.sort((a, b) => compareOsEntries({ product: productName(a.productId), release: a.release, edition: a.edition }, { product: productName(b.productId), release: b.release, edition: b.edition }));

  return {
    asOf: input.today,
    tableVersion: t.meta.version,
    tableVerified: t.meta.verified,
    rows,
    unrecognisedCount,
    nonUserDeviceCount,
    observedStatus: input.observed === null ? 'not_loaded' : 'loaded',
  };
}

/** The controls an end-of-life operating system is a POA&M item against, for a framework; only those the framework has. */
export function eolPoamControlIds(framework: string, available: ReadonlySet<string>): string[] {
  const ids: Record<string, string[]> = {
    CMMC_L2: ['CM.L2-3.4.1', 'SI.L1-3.14.1'],
    CMMC_L1: ['SI.L1-3.14.1'],
    NIST_800_171_R3: ['03.16.02', '03.14.01'],
    NIST_800_53_REV5: ['SA-22', 'SI-2'],
  };
  return (Object.prototype.hasOwnProperty.call(ids, framework) ? ids[framework] : []).filter((id) => available.has(id));
}

/** Whether end-of-life POA&M drafts may be offered, staged or accepted: only for a framework that permits POA&Ms (CMMC Level 1 and an unknown framework do not). */
export function eolDraftsPermitted(framework: string): boolean {
  return frameworkGuidance(framework as ComplianceFramework).poamPermitted;
}

/** The drafts to stage: one per past-end-of-life row that has devices and no draft yet. Nothing is written here. */
export function planEolDrafts(summary: UserDeviceSummary, existingLifecycleIds: ReadonlySet<string>, controlIds: string[]): EolDraftPlan[] {
  if (controlIds.length === 0) return [];
  const plans: EolDraftPlan[] = [];
  for (const r of summary.rows) {
    if (r.verdict !== 'past_eol' || r.lifecycleId === null || r.endOfLife === null) continue;
    if (r.inventoryCount + r.unmanagedCount <= 0 || existingLifecycleIds.has(r.lifecycleId)) continue;
    plans.push({ lifecycleId: r.lifecycleId, endOfLife: r.endOfLife, deviceCount: r.inventoryCount + r.unmanagedCount, controlIds: [...controlIds] });
  }
  return plans;
}

/** "Windows 11 23H2 (Pro)": the product, the release and, where the date differs, the edition. */
export function lifecycleRowLabel(row: OsLifecycleRow, product: OsProduct): string {
  return `${product.name} ${row.release}`.trim() + (row.edition ? ` (${row.edition})` : '');
}

/** The weakness text of a draft, built from the row. Counts only: no device names. */
export function eolDraftWeakness(row: OsLifecycleRow, product: OsProduct, count: number): string {
  return `${count} ${count === 1 ? 'device runs' : 'devices run'} ${lifecycleRowLabel(row, product)}; vendor support ended on ${row.endOfLife ?? 'an unrecorded date'} (${row.source.name}).`;
}

const CONTROL_CHARS = /[\u0000-\u0008\u000B-\u001F\u007F]/;

/** Validate the body of the unmanaged-count request. Count 0 deletes the entry. */
export function parseUnmanagedCountInput(body: unknown): { ok: true; count: number; note: string; expectedUpdatedAt: string | null } | { ok: false; field: string } {
  const b = (body !== null && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  if (typeof b.count !== 'number' || !Number.isInteger(b.count) || b.count < 0 || b.count > 100000) return { ok: false, field: 'count' };
  let note = '';
  if (b.note !== undefined && b.note !== null) {
    if (typeof b.note !== 'string' || b.note.length > 1000 || CONTROL_CHARS.test(b.note)) return { ok: false, field: 'note' };
    note = b.note;
  }
  let expectedUpdatedAt: string | null = null;
  if (b.expectedUpdatedAt !== undefined && b.expectedUpdatedAt !== null) {
    if (typeof b.expectedUpdatedAt !== 'string') return { ok: false, field: 'expectedUpdatedAt' };
    expectedUpdatedAt = b.expectedUpdatedAt;
  }
  return { ok: true, count: b.count, note, expectedUpdatedAt };
}

export function verdictLabel(v: LifecycleVerdict): string {
  switch (v) {
    case 'supported': return 'Supported';
    case 'ends_today': return 'Support ends today';
    case 'past_eol': return 'Past end of life';
    case 'no_vendor_date': return 'Vendor publishes no end-of-life date: review manually';
    case 'unverified': return 'Date not verified yet';
    default: return 'Not recognised: review manually';
  }
}

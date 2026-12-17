import { listAssets } from '../assets';
import { getProgramBoundary } from '../programAssets';
import type { Program } from '../programs';
import { frameworksDefiningControl } from '../middleware/frameworkGuard';
import { loadLatestConfigResults } from './configStore';
import { computeConfigSuggestions } from './configSuggestions';
import type { VmConfigSuggestionsResponse } from '../../src/types/vm';

export type ProgramConfigSuggestions = Pick<VmConfigSuggestionsResponse, 'supported' | 'boundary' | 'controls' | 'unmappedRuleCount'>;

/** What the latest configuration scans suggest for the program's controls over its boundary. Read only; computed, never stored. */
export async function readProgramConfigSuggestions(program: Program): Promise<ProgramConfigSuggestions> {
  const tenantId = program.tenantId;
  const boundary = await getProgramBoundary(tenantId, program.id);
  const inventory = await listAssets(tenantId);
  const members = new Set(boundary.assetIds);
  const assets = (boundary.declared ? inventory.filter((a) => members.has(a.id)) : inventory).map((a) => ({
    id: a.id,
    discoveryStatus: a.discoveryStatus ?? 'ACTIVE',
    cmmcCategory: a.cmmcAssetCategory,
  }));
  const { scans, results } = await loadLatestConfigResults(tenantId, assets.map((a) => a.id));
  const computed = computeConfigSuggestions({
    scans,
    results,
    boundary: { declared: boundary.declared, assets },
    framework: program.frameworkId,
  });
  return {
    supported: computed.supported,
    boundary: { declared: boundary.declared, inScope: computed.inScope, evaluated: computed.evaluated },
    controls: computed.controls.filter((c) => frameworksDefiningControl(c.controlId).has(program.frameworkId)),
    unmappedRuleCount: computed.unmappedRuleCount,
  };
}

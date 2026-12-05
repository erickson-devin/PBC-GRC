/**
 * Operator script for #284: measures what SSP_AI_GAP_OBJECTIVES=guide would change in the SSP import's gap analysis, before the
 * default is ever moved. Prints COUNTS only (control ids, numbers, statuses, times), never any text of a document or a model answer.
 *
 *   npx tsx scripts/sspGapObjectivesMeasure.ts offline
 *       No model. Objectives per control and in total for CMMC Level 1 and Level 2 from both sources (the 800-171A registry with the
 *       catalog fallback, and the CMMC Assessment Guide), then a run of the import with a scripted fake model on a small built-in
 *       document with each source, checking that only the gap step differs. Exit code 1 if that invariance does not hold.
 *
 *   npx tsx scripts/sspGapObjectivesMeasure.ts model <path-to.txt> <L1|L2>
 *       A plain-text, non-CUI test document (a synthetic SSP) against the LOCAL Ollama of this machine (OLLAMA_BASE_URL, OLLAMA_MODEL,
 *       as the server reads them; a host outside this machine / private network is refused). Runs the import once per source and prints,
 *       per source, the objectives assessed, how many were ADDRESSED / weak / UNSUPPORTED / NOT_ASSESSED, gap failures, model calls and
 *       wall time, then per control the same counts. Run it on a synthetic document only.
 *
 * Writes nothing. Not part of test:all. Exit code 0 = ok, 1 = usage error, model unusable or invariance broken.
 */
import fs from 'fs';
import { analyzeDocumentWithAi, type AnalyzeResult } from '../server/ssp/analyze';
import { mapDocumentToControls } from '../server/ssp/controlMapper';
import { objectivesFor } from '../server/ssp/gapAnalysis';
import { OllamaClient, OllamaError, __resetOllamaCacheForTests, getOllamaConfig, type OllamaConfig } from '../server/ssp/ollama';
import type { SspImportFramework } from '../server/ssp/types';
import { getFrameworkControls } from '../src/data/frameworks/frameworkRegistry';
import { startFakeOllama } from '../tests/fakeOllama';
import { scriptedModel } from '../tests/fakeSspModel';

const ENV_KEY = 'SSP_AI_GAP_OBJECTIVES';
const SOURCES = ['registry', 'guide'] as const;
type Source = (typeof SOURCES)[number];
const LEVELS: Array<{ label: string; framework: SspImportFramework }> = [
  { label: 'Level 1', framework: 'CMMC_L1' },
  { label: 'Level 2', framework: 'CMMC_L2' },
];

const useSource = (source: Source) => {
  if (source === 'guide') process.env[ENV_KEY] = 'guide';
  else delete process.env[ENV_KEY];
};

/** Objectives per control from one source. */
function countsFor(framework: SspImportFramework, source: Source): Map<string, number> {
  useSource(source);
  return new Map(getFrameworkControls(framework).map((c) => [c.id, objectivesFor(c.id, framework).length]));
}

function printObjectiveCounts(): void {
  for (const { label, framework } of LEVELS) {
    const registry = countsFor(framework, 'registry');
    const guide = countsFor(framework, 'guide');
    let differ = 0;
    console.log(`\n${label}: objectives per control (registry / guide)`);
    for (const [id, r] of registry) {
      const g = guide.get(id) ?? 0;
      if (r !== g) differ++;
      console.log(`  ${id}  ${r} / ${g}${r !== g ? '  differs' : ''}`);
    }
    const sum = (m: Map<string, number>) => [...m.values()].reduce((a, b) => a + b, 0);
    console.log(`${label} total: ${sum(registry)} registry, ${sum(guide)} guide, ${registry.size} controls, ${differ} with a different count`);
  }
}

const DOC = [
  'System Security Plan - Test Company',
  'Prepared by the compliance team. Version 1.0. This cover section does not describe any security control at all.',
  '',
  '1. ACCESS CONTROL',
  '',
  'AC.L1-3.1.1 Authorized Access Control',
  'Access to company systems is limited to authorized users. Accounts are created by the IT lead after manager approval and reviewed every quarter by the security manager.',
  '',
  '2. MEDIA PROTECTION',
  '',
  'Removable media is encrypted and labeled. Hard drives are sanitized using NIST 800-88 methods before disposal or reuse, and a sanitization record is kept by the facilities manager for each device.',
  '',
  '3. PHYSICAL PROTECTION',
  '',
  'PE.L1-3.10.1 Limit physical access',
  'Badge readers control entry to the server room and the readers are audited every month by the security manager.',
].join('\n');

interface RunCounts {
  objectives: number;
  addressed: number;
  weak: number;
  unsupported: number;
  notAssessed: number;
  notAddressed: number;
  gapFailures: number;
  calls: number;
  ms: number;
}

/** Wraps the client so the model calls of one run are counted. */
function countingClient(config: OllamaConfig): { client: OllamaClient; calls: () => number } {
  const client = new OllamaClient(config);
  const chatJson = client.chatJson.bind(client) as (...a: unknown[]) => Promise<unknown>;
  let n = 0;
  (client as unknown as { chatJson: unknown }).chatJson = (...a: unknown[]) => {
    n++;
    return chatJson(...a);
  };
  return { client, calls: () => n };
}

async function runImport(text: string, framework: SspImportFramework, config: OllamaConfig, source: Source): Promise<{ result: AnalyzeResult; counts: RunCounts }> {
  useSource(source);
  __resetOllamaCacheForTests();
  const { client, calls } = countingClient(config);
  const started = Date.now();
  const result = await analyzeDocumentWithAi({ text, pages: [], framework, client, rules: mapDocumentToControls(text, [], framework), options: { gapMode: 'extractive' } });
  const objs = result.mapping.staged.flatMap((s) => (s.origin === 'AI' ? s.gapAnalysis.objectives ?? [] : []));
  const n = (status: string) => objs.filter((o) => o.status === status).length;
  const counts: RunCounts = {
    objectives: objs.length,
    addressed: n('ADDRESSED'),
    weak: objs.filter((o) => o.weak).length,
    unsupported: n('UNSUPPORTED'),
    notAssessed: n('NOT_ASSESSED'),
    notAddressed: n('NOT_ADDRESSED'),
    gapFailures: result.stats.gapAnalysesFailed,
    calls: calls(),
    ms: Date.now() - started,
  };
  return { result, counts };
}

/** What must not change with the objective source: everything that is decided before the gap step. */
const beforeGapStep = (r: AnalyzeResult) =>
  JSON.stringify({
    staged: r.mapping.staged.map((s) => ({ id: s.controlId, confidence: s.confidence, origin: s.origin, quotes: s.sourceQuotes, notes: s.suggestedNotes })),
    rejected: r.stats.rejected,
    proposed: r.stats.findingsProposed,
    grounded: r.stats.findingsGrounded,
  });

async function offline(): Promise<number> {
  printObjectiveCounts();
  const fake = await startFakeOllama();
  fake.onChat = scriptedModel;
  const config: OllamaConfig = { enabled: true, baseUrl: fake.url, model: 'llama3.2:3b', numCtx: 8192, timeoutMs: 5000, allowRemote: false };
  try {
    const registry = await runImport(DOC, 'CMMC_L1', config, 'registry');
    const guide = await runImport(DOC, 'CMMC_L1', config, 'guide');
    console.log('\nInvariance run (scripted fake model, Level 1, built-in document)');
    for (const [name, c] of [['registry', registry.counts], ['guide', guide.counts]] as const) console.log(`  ${name}: ${JSON.stringify(c)}`);
    const same = beforeGapStep(registry.result) === beforeGapStep(guide.result);
    console.log(`  staged ids, confidence, quotes, notes and rejections identical: ${same ? 'yes' : 'NO'}`);
    return same ? 0 : 1;
  } finally {
    delete process.env[ENV_KEY];
    await fake.close();
  }
}

async function model(file: string | undefined, level: string | undefined): Promise<number> {
  const entry = LEVELS.find((l) => l.label === `Level ${(level ?? '').replace(/^L/i, '')}`);
  if (!file || !entry) {
    console.error('Usage: sspGapObjectivesMeasure.ts model <path-to.txt> <L1|L2>');
    return 1;
  }
  const text = fs.readFileSync(file, 'utf8');
  // a local model only: a host outside this machine / private network is refused by the client (allowRemote stays false)
  const config: OllamaConfig = { ...getOllamaConfig(), enabled: true, allowRemote: false };
  const status = await new OllamaClient(config).getStatus(true);
  if (!status.reachable || !status.modelPresent) {
    console.error(`The local model is not usable (${status.code ?? 'unavailable'}).`);
    return 1;
  }
  console.log(`Model ${config.model}, ${entry.label}, document of ${text.length} characters`);
  let code = 0;
  for (const source of SOURCES) {
    try {
      const { result, counts } = await runImport(text, entry.framework, config, source);
      console.log(`\n${source}: ${JSON.stringify(counts)}`);
      for (const s of result.mapping.staged) {
        if (s.origin !== 'AI') continue;
        const o = s.gapAnalysis.objectives ?? [];
        const k = (status: string) => o.filter((x) => x.status === status).length;
        console.log(`  ${s.controlId}  objectives ${o.length}, addressed ${k('ADDRESSED')}, weak ${o.filter((x) => x.weak).length}, unsupported ${k('UNSUPPORTED')}, not assessed ${k('NOT_ASSESSED')}${s.gapAnalysis.source === 'ai' ? '' : ', gap step failed'}`);
      }
    } catch (e) {
      console.error(`${source}: the run stopped (${e instanceof OllamaError ? e.code : 'error'}).`);
      code = 1;
    }
  }
  delete process.env[ENV_KEY];
  return code;
}

async function main(): Promise<number> {
  const [mode, a, b] = process.argv.slice(2);
  if (mode === 'offline') return offline();
  if (mode === 'model') return model(a, b);
  console.error('Usage: sspGapObjectivesMeasure.ts offline | model <path-to.txt> <L1|L2>');
  return 1;
}

main().then(
  (code) => {
    process.exitCode = code; // not process.exit: closing the keep-alive sockets of the fake server first avoids a libuv assertion on Windows
  },
  () => {
    console.error('The measurement failed.');
    process.exitCode = 1;
  }
);

import fs from 'fs';
import path from 'path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SSP_REPORT_ALWAYS_INCLUDED, SSP_REPORT_OPTION_LABELS as L, sspReportPreset, type SspReportOptions } from '../src/data/reports/sspReportOptions';
import { SSP_REPORT_OPTIONS_COPY as COPY, sspReportDefaultErrorMessage, sspReportDefaultLockedReason, sspReportDefaultView, sspReportEditionText, sspReportOptionRows, withSspReportOption, type SspReportProgramDefault } from '../src/data/reports/sspReportOptionsView';
import { SspReportEditionNotice, SspReportOptionsFieldset } from '../src/components/reports/SspReportOptionsFieldset';

/**
 * #363: the report options of the export window: their wording and row decisions as pure functions, the fieldset and the notice rendered on the
 * server (no browser) and source pins on the wiring. Pure test: no server boots.
 */
let passed = 0;
let total = 0;
function assert(condition: boolean, name: string, detail?: unknown) {
  total++;
  if (condition) {
    passed++;
    console.log(`  ✓ PASS: ${name}`);
  } else {
    console.error(`  ✗ FAIL: ${name}${detail !== undefined ? ` -> ${JSON.stringify(detail)}` : ''}`);
  }
}
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const read = (p: string): string => fs.readFileSync(path.join(process.cwd(), p), 'utf8').replace(/\r\n/g, '\n');
const esc = (t: string): string => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;
const noop = () => {};
const html = (o: SspReportOptions, extra: Partial<React.ComponentProps<typeof SspReportOptionsFieldset>> = {}): string =>
  renderToStaticMarkup(React.createElement(SspReportOptionsFieldset, { options: o, onChange: noop, browserOnly: false, programDefault: null, onSaveDefault: noop, onUseSavedDefault: noop, ...extra }));
const pd = (over: Partial<SspReportProgramDefault> = {}): SspReportProgramDefault => ({ saved: null, lockedReason: null, saving: false, error: null, savedJustNow: false, ...over });
const notice = (o: SspReportOptions, saveBlocked: boolean, className?: string, fromSavedDefault?: boolean): string =>
  renderToStaticMarkup(React.createElement(SspReportEditionNotice, { options: o, saveBlocked, fromSavedDefault, onReset: noop, className }));
const buttonTag = (m: string, text: string): string => (m.match(/<button [^>]*>(?:(?!<\/button>).)*<\/button>/g) ?? []).find((b) => b.includes(text)) ?? '';
const inputTags = (markup: string): string[] => markup.match(/<input [^>]*>/g) ?? [];

const full = sspReportPreset('full');
const mgmt = sspReportPreset('managementSummary');

{
  console.log('\n--- Row view ---');
  const rows = sspReportOptionRows(full);
  assert(same(rows.map((r) => r.key), ['environment', 'diagrams', 'executiveSummary', 'controlStatements', 'objectiveDetail', 'inventories']), 'RU1 rows are in the planned order');
  assert(rows.every((r) => r.checked && !r.disabled && r.note === null), 'RU1 the full plan has every row checked, enabled and without a note');
  assert(rows.every((r) => r.indent === (r.key === 'diagrams' || r.key === 'objectiveDetail')), 'RU1 only diagrams and objective detail are indented');
  assert(rows.every((r) => r.label === L[r.key]), 'RU1 each label is the option label');

  const noStatements = withSspReportOption(full, 'controlStatements', false);
  const od = sspReportOptionRows(noStatements).find((r) => r.key === 'objectiveDetail');
  assert(same({ checked: od?.checked, disabled: od?.disabled, note: od?.note }, { checked: false, disabled: true, note: COPY.dependsOnControlStatements }), 'RU2 objective detail follows a left-out section 4');
  assert(sspReportOptionRows(withSspReportOption(noStatements, 'controlStatements', true)).find((r) => r.key === 'objectiveDetail')?.checked === true, 'RU2 the choice comes back with section 4');

  const noEnv = sspReportOptionRows(withSspReportOption(full, 'environment', false));
  const dg = noEnv.find((r) => r.key === 'diagrams');
  assert(dg?.disabled === true && dg.note === COPY.dependsOnEnvironment && dg.checked === false, 'RU3 diagrams follow a left-out section 2');
  assert(noEnv.find((r) => r.key === 'inventories')?.disabled === false, 'RU3 inventories do not depend on section 2');

  const off = withSspReportOption(full, 'environment', false);
  assert(off !== full && off.sections !== full.sections && same(off, { ...full, sections: { ...full.sections, environment: false } }), 'RU4 a section change returns a new object and changes only that section');
  const noInv = withSspReportOption(full, 'inventories', false);
  assert(same(noInv, { ...full, inventories: false }) && noInv.sections === full.sections, 'RU4 a detail change only changes that option');
  assert(same(full, sspReportPreset('full')), 'RU4 the input is never changed');

  assert(same(sspReportEditionText(full), { status: 'Full plan: nothing is left out.', notice: null }), 'RU5 the full plan has no notice');
  assert(same(sspReportEditionText(mgmt), { status: 'Tailored edition: 3 parts left out.', notice: `Left out: ${[L.environment, L.controlStatements, L.inventories].join('; ')}. ${COPY.placeholderNote}` }), 'RU5 the management summary lists three parts');
  assert(sspReportEditionText(noInv).status === 'Tailored edition: 1 part left out.', 'RU5 one part is singular');
}

{
  console.log('\n--- Rendered fieldset ---');
  const m = html(full);
  assert(count(m, '<fieldset') === 3 && count(m, '<legend') === 3 && count(m, 'type="checkbox"') === 6 && count(m, 'type="radio"') === 2, 'RF1 three fieldsets, three legends, six checkboxes, two radios');
  assert(/<legend[^>]*>(?:(?!<\/legend>).)*Report options<\/legend>/.test(m), 'RF1 the outer legend reads Report options');
  assert(inputTags(m).every((t) => { const id = /id="([^"]+)"/.exec(t)?.[1]; return Boolean(id) && m.includes(`for="${id}"`); }), 'RF1 every input has a label that points at it');

  const radioTag = (markup: string, id: string): string => inputTags(markup).find((t) => t.includes(`value="${id}"`)) ?? '';
  assert(radioTag(m, 'full').includes('checked=""') && !radioTag(m, 'managementSummary').includes('checked=""'), 'RF2 the Full plan radio is checked');
  assert(!m.includes(`>${COPY.custom}<`) && m.includes(COPY.nothingLeftOut) && !m.includes('disabled=""'), 'RF2 no Custom badge, nothing left out, nothing disabled');

  const g = html(mgmt);
  assert(radioTag(g, 'managementSummary').includes('checked=""') && !radioTag(g, 'full').includes('checked=""'), 'RF3 the management summary radio is checked');
  assert([L.environment, L.controlStatements, L.inventories].every((l) => g.includes(esc(l))) && g.includes(COPY.leftOutHeading), 'RF3 the left-out list names the three parts');

  const c = html(withSspReportOption(full, 'inventories', false));
  assert(!radioTag(c, 'full').includes('checked=""') && !radioTag(c, 'managementSummary').includes('checked=""') && count(c, 'checked=""') === 5, 'RF4 no preset is checked and five checkboxes stay checked');
  assert(c.includes(`>${COPY.custom}<`) && c.includes(esc(COPY.customHint)), 'RF4 the Custom badge and its hint show');

  const d = html(withSspReportOption(full, 'controlStatements', false));
  const disabled = inputTags(d).filter((t) => t.includes('disabled=""'));
  assert(count(d, 'disabled=""') === 1 && disabled.length === 1 && disabled[0].includes('-opt-objectiveDetail'), 'RF5 only the objective detail input is disabled');
  assert(d.includes(esc(COPY.dependsOnControlStatements)), 'RF5 the reason is shown');

  assert(SSP_REPORT_ALWAYS_INCLUDED.every((t) => m.includes(esc(t))), 'RF6 every always-included item is listed');
  assert(!m.includes('aria-live') && !m.includes('role="status"'), 'RF7 the fieldset has no live region');
  assert(inputTags(m).every((t) => t.includes('focus-visible:ring-2') && t.includes('accent-brand-500')), 'RF8 every checkbox and radio has a focus ring and the brand accent');
}

{
  console.log('\n--- Rendered notice ---');
  assert(notice(full, false) === '<p role="status" aria-live="polite" class="sr-only">Full plan: nothing is left out.</p>', 'RN1 the full plan renders only the live region');
  const n = notice(mgmt, true, 'mx-5');
  assert(n.includes('data-testid="ssp-tailored-notice"') && n.includes('mx-5') && n.includes(COPY.saveBlocked) && n.includes('>Reset to full plan<') && n.includes('type="button"'), 'RN2 a tailored edition shows the notice, the reason and the reset button');
  assert(count(n, 'Tailored edition: 3 parts left out.') === 2, 'RN2 the status is in the live region and in the notice');
  assert(!notice(mgmt, false).includes(COPY.saveBlocked), 'RN3 the save reason is left out when Save as version is not shown');
  assert(notice(mgmt, true, 'mx-5', true).includes(esc(COPY.noticeSavedDefault)) && !notice(mgmt, true, 'mx-5', false).includes(esc(COPY.noticeSavedDefault)), 'RN4 the saved-default sentence shows only when asked');
  assert(notice(full, false, undefined, true) === notice(full, false), 'RN4 the full plan renders the same with the flag');
}

{
  console.log('\n--- Program default: pure view ---');
  const reordered = JSON.parse(JSON.stringify({ sections: { controlStatements: mgmt.sections.controlStatements, executiveSummary: mgmt.sections.executiveSummary, environment: mgmt.sections.environment }, diagrams: mgmt.diagrams, objectiveDetail: mgmt.objectiveDetail, inventories: mgmt.inventories })) as SspReportOptions;
  const v1 = sspReportDefaultView(full, pd());
  assert(v1.state === 'fullDefault' && !v1.changed && !v1.canClickSave && !v1.showUseSaved && v1.saveText === COPY.saveFullDefault && v1.line === COPY.defaultLines.fullDefault, 'RD1 the full plan against a full default');
  const v2 = sspReportDefaultView(mgmt, pd({ saved: mgmt }));
  assert(v2.state === 'matchesSaved' && !v2.canClickSave, 'RD1 tailored options equal to the saved default');
  assert(sspReportDefaultView(reordered, pd({ saved: mgmt })).state === 'matchesSaved', 'RD1 a key-reordered copy still matches');
  const v3 = sspReportDefaultView(full, pd({ saved: mgmt }));
  assert(v3.state === 'changedFromSaved' && v3.canClickSave && v3.showUseSaved && v3.saveText === COPY.saveFullDefault, 'RD1 the full plan against a tailored default');
  const v4 = sspReportDefaultView(mgmt, pd());
  assert(v4.state === 'changedFromFull' && !v4.showUseSaved && v4.saveText === COPY.saveDefault && v4.success === COPY.savedTailored, 'RD1 tailored options against a full default');
  assert(sspReportDefaultView(full, pd({ saved: sspReportPreset('full') })).state === 'fullDefault', 'RD1 a stored full plan counts as the full default');
  const v5 = sspReportDefaultView(mgmt, pd({ saving: true }));
  assert(!v5.canClickSave && v5.saveText === COPY.savingDefault, 'RD1 saving blocks the click and says so');
  assert(!sspReportDefaultView(mgmt, pd({ lockedReason: 'x' })).canClickSave, 'RD1 a locked reason blocks the click');

  console.log('\n--- Program default: locked reason ---');
  assert(sspReportDefaultLockedReason({ archived: true, canManagePrograms: true }) === COPY.lockedArchived, 'RD2 archived, owner');
  assert(sspReportDefaultLockedReason({ archived: true, canManagePrograms: false }) === COPY.lockedArchived, 'RD2 archived, no role');
  assert(sspReportDefaultLockedReason({ archived: false, canManagePrograms: false }) === COPY.lockedRole, 'RD2 role cannot save');
  assert(sspReportDefaultLockedReason({ archived: false, canManagePrograms: true }) === null, 'RD2 can save');

  console.log('\n--- Program default: error text ---');
  assert(sspReportDefaultErrorMessage({ status: 400, reason: 'invalid_ssp_report_options' }) === COPY.errorInvalid && sspReportDefaultErrorMessage({ status: 400 }) === COPY.errorInvalid, 'RD3 a 400 is the invalid text');
  assert(sspReportDefaultErrorMessage({ status: 409, reason: 'program_archived' }) === COPY.errorArchived, 'RD3 program_archived');
  assert(sspReportDefaultErrorMessage({ status: 403, reason: 'forbidden' }) === COPY.errorForbidden, 'RD3 403');
  assert([{ status: 500 }, { status: 0 }, { status: 409, reason: 'conflict' }, new Error('x'), null, 'program_archived'].every((e) => sspReportDefaultErrorMessage(e) === COPY.errorOther), 'RD3 anything else is the generic text');
  assert(new Set([COPY.errorInvalid, COPY.errorArchived, COPY.errorForbidden, COPY.errorOther]).size === 4, 'RD3 the four texts are distinct');
  const leaked = [sspReportDefaultErrorMessage(Object.assign(new Error('SECRET-CUI'), { status: 400, reason: 'invalid_ssp_report_options' })), sspReportDefaultErrorMessage({ status: 500, message: 'SECRET-CUI' })];
  assert(leaked.every((s) => !s.includes('SECRET')), 'RD3 server text is never echoed');
}

{
  console.log('\n--- Program default: rendered card ---');
  const a = html(full);
  assert(a.includes(esc(COPY.introProgram)) && !a.includes(esc(COPY.introBrowserOnly)) && !a.includes('data-testid="ssp-report-default"'), 'RD4 no default block and the program intro without a program default');
  const b = html(full, { browserOnly: true });
  assert(b.includes(esc(COPY.introBrowserOnly)) && !b.includes(esc(COPY.introProgram)) && !b.includes(esc(COPY.saveDefault)) && !b.includes('data-testid="ssp-report-default"'), 'RD4 a browser-only organization gets its own intro and no block');
  assert(!a.includes('Nothing is saved: the options go back') && !b.includes('Nothing is saved: the options go back'), 'RD4 the old sentence is gone');

  const locked = html(mgmt, { programDefault: pd({ saved: mgmt, lockedReason: COPY.lockedRole }) });
  assert(locked.includes('data-testid="ssp-report-default"') && locked.includes(esc(COPY.lockedRole)) && locked.includes(esc(COPY.defaultLines.matchesSaved)) && count(locked, '<button') === 0, 'RD5 a role that cannot save sees the sentence and no button');
  const lockedChanged = html(full, { programDefault: pd({ saved: mgmt, lockedReason: COPY.lockedRole }) });
  assert(count(lockedChanged, '<button') === 1 && lockedChanged.includes('>Use the saved default<') && lockedChanged.includes(esc(COPY.defaultLines.changedFromSaved)), 'RD5 a locked role still gets the way back');

  const same1 = html(mgmt, { programDefault: pd({ saved: mgmt }) });
  const saveBtn = buttonTag(same1, esc(COPY.saveDefault));
  const describedBy = /aria-describedby="([^"]+)"/.exec(saveBtn)?.[1] ?? '';
  assert(saveBtn.includes('aria-disabled="true"') && saveBtn.includes('type="button"') && describedBy !== '' && same1.includes(`id="${describedBy}"`) && !saveBtn.includes('disabled=""'), 'RD6 unchanged options: the save button is aria-disabled, never disabled, and described by the state line');
  assert(same1.includes(esc(COPY.defaultLines.matchesSaved)) && !same1.includes('Use the saved default'), 'RD6 the matching line shows and there is no way back');

  const changed = html(full, { programDefault: pd({ saved: mgmt }) });
  const saveBtn2 = buttonTag(changed, esc(COPY.saveFullDefault));
  assert(saveBtn2 !== '' && !saveBtn2.includes('aria-disabled="true"') && count(changed, '<button') === 2 && changed.includes(esc(COPY.defaultLines.changedFromSaved)), 'RD7 changed options: an actionable save button and the way back');
  assert((changed.match(/<button [^>]*>/g) ?? []).every((t) => t.includes('focus-visible:ring-2')), 'RD7 every button has a focus ring');

  const saving = html(full, { programDefault: pd({ saved: mgmt, saving: true }) });
  const savingBtn = buttonTag(saving, esc(COPY.savingDefault));
  assert(savingBtn.includes('aria-busy="true"') && savingBtn.includes('aria-disabled="true"') && !saving.includes(esc(COPY.saveFullDefault)), 'RD8 saving: busy, aria-disabled and the saving text');

  const failed = html(full, { programDefault: pd({ saved: mgmt, error: COPY.errorOther }) });
  assert(failed.includes('role="alert"') && failed.includes(esc(COPY.errorOther)), 'RD9 an error is announced');

  const quiet = html(mgmt, { programDefault: pd({ saved: mgmt }) });
  assert(count(quiet, 'role="status"') === 1 && quiet.includes('<p role="status" aria-live="polite" class="sr-only"></p>'), 'RD10 one empty live region until a save');
  const savedMsg = html(mgmt, { programDefault: pd({ saved: mgmt, savedJustNow: true }) });
  assert(/role="status"[^>]*>(?:(?!<\/p>).)*Saved\. The export window now opens on these options/.test(savedMsg) && savedMsg.includes(esc(COPY.savedTailored)), 'RD10 a tailored save is announced');
  assert(html(full, { programDefault: pd({ savedJustNow: true }) }).includes(esc(COPY.savedFull)), 'RD10 a full-plan save is announced');

  const s = html(full, { programDefault: pd({ saved: mgmt }) });
  assert(count(s, '<fieldset') === 3 && count(s, '<legend') === 3 && count(s, 'type="checkbox"') === 6 && count(s, 'type="radio"') === 2 && count(s, 'role="group"') === 1, 'RD11 the structure is unchanged and the block is one group');
  assert(inputTags(s).every((t) => { const id = /id="([^"]+)"/.exec(t)?.[1]; return Boolean(id) && s.includes(`for="${id}"`); }), 'RD11 every input still has a label that points at it');
}

{
  console.log('\n--- Source pins ---');
  const modal = read('src/components/reports/ArtifactExportModal.tsx');
  assert(modal.includes('{ vmPoam: vmPoamExport, controlPoam: controlPoamRecorded }, sspOptions') && modal.includes('userDevicesSummary, osLifecyclePoam, sspOptions]);'), 'RS1 the compiler gets the options and the memo depends on them');
  const saving = modal.indexOf('saving: savingVersion,');
  const tailored = modal.indexOf("tailored: selectedDocType === 'NIST_SP_800_18_SSP' && isTailoredSspReport(sspOptions),");
  assert(saving >= 0 && tailored > saving, 'RS2 the tailored flag follows saving in the availability call');
  assert(modal.includes('const savedSspKey = savedSspReportOptionsKey(activeProgram?.sspReportOptions);')
  && modal.includes('useEffect(() => { setSspOptions(sspReportStartingOptions(activeProgram?.sspReportOptions)); }, [currentTenant.id, activeProgram?.id, isOpen, savedSspKey]);')
  && !modal.includes("setSspOptions(sspReportPreset('full')); }, ["), 'RS3 the options restart from the saved default with the organization, program, window and the saved key');
  const tab1 = modal.indexOf('{/* TAB 1: LIVE DOCUMENT PREVIEW */}');
  const tab2 = modal.indexOf('{/* TAB 2:');
  const fieldset = modal.indexOf('<SspReportOptionsFieldset');
  assert(tab1 >= 0 && fieldset > tab1 && fieldset < tab2 && modal.slice(Math.max(0, fieldset - 120), fieldset).includes("selectedDocType === 'NIST_SP_800_18_SSP' &&"), 'RS4 the fieldset is in the preview tab, for the SSP only');
  const saved = modal.indexOf('data-testid="ssp-version-saved"');
  const noticeAt = modal.indexOf('<SspReportEditionNotice');
  const readiness = modal.indexOf('data-testid="export-readiness"');
  const noticeLine = modal.slice(noticeAt, modal.indexOf('\n', noticeAt));
  assert(saved >= 0 && noticeAt > saved && noticeAt < readiness && noticeLine.includes('saveBlocked={saveVersion.show}'), 'RS5 the notice sits between the saved-version notice and the export readiness block');
  assert(modal.includes('ref={downloadButtonRef}') && modal.includes('downloadButtonRef.current?.focus()'), 'RS6 reset moves focus to the main export button');
  const upd = modal.indexOf('await updateProgram(program.id, { sspReportOptions: isTailoredSspReport(sspOptions) ? sspOptions : null });');
  assert(upd >= 0 && count(modal, 'updateProgram(') === 1 && modal.indexOf('const handleSaveSspDefault') >= 0 && modal.indexOf('const handleSaveSspDefault') < modal.indexOf('if (!isOpen) return null;'), 'RS10 one save call, in a handler above the early return');
  const changeAt = modal.indexOf('const changeSspOptions');
  const changeBody = modal.slice(changeAt, modal.indexOf('\n  };', changeAt));
  assert(changeAt >= 0 && !changeBody.includes('updateProgram'), 'RS11 a toggle never saves');
  assert(modal.includes('useEffect(() => { sspDefaultSeq.current++; setSspDefaultSave({ saving: false, error: null, savedJustNow: false }); }, [currentTenant.id, activeProgram?.id, isOpen]);') && count(modal, 'if (seq === sspDefaultSeq.current)') === 2, 'RS11 a late result for another program or window is dropped');
  assert(noticeLine.includes('fromSavedDefault={sspFromSavedDefault}') && modal.includes('browserOnly={!currentTenant.serverBacked} programDefault={sspProgramDefault}'), 'RS12 the notice and the fieldset get the default');
  assert(!/useTenant|updateProgram|ApiClient/.test(read('src/components/reports/SspReportOptionsFieldset.tsx')), 'RS13 the card never reaches the tenant context or the API');
  const forbidden = /console\.|localStorage|sessionStorage|dangerouslySetInnerHTML/;
  assert(![modal, read('src/components/reports/SspReportOptionsFieldset.tsx'), read('src/data/reports/sspReportOptionsView.ts')].some((t) => forbidden.test(t)), 'RS7 nothing is logged or stored and no raw HTML is inserted');
  assert(!/SspReportOptionsFieldset|sspReportOptions/.test(read('src/App.tsx')), 'RS8 the entry chunk does not import the options');
  const pkg = read('package.json');
  const at = pkg.indexOf('&& tsx tests/sspReportOptionsUi.test.ts');
  assert(pkg.includes('"test:ssp-report-options-ui"') && at > 0 && at < pkg.indexOf('&& tsx tests/findUnused.test.ts'), 'RS9 suite is in test:all before findUnused');
}

console.log(`\n📊 TEST RESULTS: ${passed} / ${total} TESTS PASSED (${Math.round((passed / total) * 100)}%)`);
process.exit(passed === total ? 0 : 1);

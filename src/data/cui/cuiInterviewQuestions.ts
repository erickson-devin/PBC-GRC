// The questions that suggest CUI categories in SSP section 1.4 (#369): wording and mappings only, no logic (that is cuiInterview.ts).
//
// This is compliance guidance, so the owner signs it off: the wording, mappings and sources below were approved by the owner on 2026-12-20.
// Any change to a question, rule or source needs a new sign-off: set CUI_INTERVIEW_META.reviewed to false (the dialog then shows a "Draft wording" marker) until it is given.
// Every categoryId must exist in the shipped CUI Registry data (the registry JSON next to this file): tests/cuiInterview.test.ts fails when one does not.
// One question per block, the fields always in the same order: id, prompt, help, checkWith, source, prefill (optional), suggests.
// A rule is a suggestion (ticked on a Yes) unless its tier is 'check' (listed as worth checking, never ticked).

type CuiInterviewTier = 'suggest' | 'check';

interface CuiInterviewRule {
  categoryId: string;      // a registry id
  reason: string;          // one line, shown next to the suggestion
  tier?: CuiInterviewTier; // default 'suggest'; 'check' = possible, never pre-ticked
}

export interface CuiInterviewQuestion {
  id: string;              // stable kebab-case, never shown, never stored
  prompt: string;          // plain language, ends with '?'
  help: string;            // examples
  checkWith: string;       // where to look when the answer is "Not sure"
  source: string;          // citations for the reviewer; starts with the NARA category where possible
  prefill?: 'itar_or_ear'; // answered Yes from the ITAR / EAR answers of section 1.4 (read only)
  suggests: readonly CuiInterviewRule[];
}

/** The owner sign-off of the wording and the mappings: flip both together (reviewed false shows the "Draft wording" marker). */
export const CUI_INTERVIEW_META = { reviewed: true, reviewedOn: '2026-12-20' as string | null };

export const CUI_INTERVIEW_INTRO = 'CUI is information the Government creates or possesses, or that an organization creates or possesses for or on behalf of the Government, that a law, regulation or Government-wide policy says must be protected (32 CFR 2002.4). Your own company records are not CUI by themselves.';

export const CUI_INTERVIEW_QUESTIONS: readonly CuiInterviewQuestion[] = [
  {
    id: 'drawings-from-customer',
    prompt: 'Does a prime contractor or a government customer send you drawings, specifications, models or technical data packages for a defense contract?',
    help: 'CAD models, build-to-print packages, test procedures, code needed to make or repair a part.',
    checkWith: 'A distribution statement (B to F) or CUI banner in the title block, and DFARS 252.204-7012 in the contract or purchase order.',
    source: 'NARA CUI Registry, CTI; DFARS 252.204-7012(a) (definition of controlled technical information); DoDI 5230.24 (distribution statements)',
    suggests: [
      { categoryId: 'CTI', reason: 'Technical data with a military or space use, marked with a distribution statement, is Controlled Technical Information.' },
      { categoryId: 'EXPT', tier: 'check', reason: 'Defense drawings often carry an export-control warning too: check the marking.' },
    ],
  },
  {
    id: 'technical-data-you-create',
    prompt: 'Do you produce technical data or software for a defense contract yourself, such as designs, test reports, manuals or source code?',
    help: 'Deliverables and working files.',
    checkWith: 'The distribution statement required by the CDRL (DD Form 1423).',
    source: 'NARA CUI Registry, CTI; DFARS 252.227-7013 (technical data); DoDI 5230.24',
    suggests: [
      { categoryId: 'CTI', reason: 'Technical data you create under a defense contract that must carry a distribution statement is Controlled Technical Information.' },
    ],
  },
  {
    id: 'export-controlled',
    prompt: 'Do you hold technical data, technology or software that is export-controlled under the ITAR or the EAR?',
    help: 'USML items (ITAR), CCL items with an ECCN other than EAR99 (EAR). The ITAR and EAR answers in section 1.4 are used here.',
    checkWith: 'The USML category or ECCN from the customer or the export lead, or an export warning on the documents.',
    source: 'NARA CUI Registry, EXPT; 22 CFR 120-130 (ITAR); 15 CFR 730-774 (EAR)',
    prefill: 'itar_or_ear',
    suggests: [
      { categoryId: 'EXPT', reason: 'Export-controlled information is CUI in the Export Controlled category.' },
    ],
  },
  {
    id: 'dod-installation-security',
    prompt: 'Do you hold information about the security of a DoD installation, facility or mission-critical system, such as site security plans, vulnerability assessments or base utility and network layouts?',
    help: 'Construction, facilities, utilities, base IT contracts.',
    checkWith: 'Ask the contracting officer\'s representative (COR); documents are often marked DCRIT.',
    source: 'NARA CUI Registry, DCRIT; 10 U.S.C. 130e',
    suggests: [
      { categoryId: 'DCRIT', reason: 'Security information about DoD critical infrastructure is DoD Critical Infrastructure Security Information.' },
      { categoryId: 'PHYS', tier: 'check', reason: 'Site security plans can also be Physical Security information: check the registry entry.' },
    ],
  },
  {
    id: 'naval-nuclear-propulsion',
    prompt: 'Do you work on parts, drawings or data for the Navy\'s nuclear-powered ships or submarines (the Naval Nuclear Propulsion Program)?',
    help: 'Reactor plant parts and supporting systems, even ordinary-looking parts.',
    checkWith: 'An NNPI marking, or the prime\'s security officer.',
    source: 'NARA CUI Registry, NNPI; OPNAVINST N9210.3',
    suggests: [
      { categoryId: 'NNPI', reason: 'Information about Navy nuclear propulsion plants and their parts is Naval Nuclear Propulsion Information.' },
    ],
  },
  {
    id: 'dod-nuclear-security',
    prompt: 'Do you hold information about the protection of DoD nuclear weapons, special nuclear material or the facilities that hold them?',
    help: 'Rare outside nuclear security, transport or storage work.',
    checkWith: 'A DCNI marking, or the COR.',
    source: 'NARA CUI Registry, DCNI; 10 U.S.C. 128',
    suggests: [
      { categoryId: 'DCNI', reason: 'Security information about DoD nuclear weapons and materials is Unclassified Controlled Nuclear Information - Defense.' },
    ],
  },
  {
    id: 'personal-information-for-government',
    prompt: 'Does the contract have you collect, store or process personal information about people for the government, such as names with Social Security numbers, dates of birth or home addresses?',
    help: 'Information handled for the customer, not your own HR files.',
    checkWith: 'FAR 52.224-1 and 52.224-2 in the contract.',
    source: 'NARA CUI Registry, PRVCY and CONTRACT; 5 U.S.C. 552a including (m); FAR 52.224-1, 52.224-2',
    suggests: [
      { categoryId: 'PRVCY', reason: 'Personal information you handle for the government is CUI in the General Privacy category.' },
      { categoryId: 'CONTRACT', tier: 'check', reason: 'Personal information handled by a contractor under the Privacy Act may be in the Contract Use category: check the registry entry.' },
    ],
  },
  {
    id: 'personnel-health-records',
    prompt: 'Do you handle personnel, military service or health records for the government, for example HR files of government staff, service members\' records or medical information?',
    help: 'Staffing, HR, medical and benefits support.',
    checkWith: 'Ask the COR.',
    source: 'NARA CUI Registry, PERS, MIL, HLTH',
    suggests: [
      { categoryId: 'PERS', reason: 'Records about government employees and their service are CUI in the Personnel Records category.' },
      { categoryId: 'MIL', tier: 'check', reason: 'Service members\' records may be in the Military Personnel Records category.' },
      { categoryId: 'HLTH', tier: 'check', reason: 'Medical information may be in the Health Information category.' },
    ],
  },
  {
    id: 'source-selection',
    prompt: 'Does the government share information about a competition it is running with you, such as other offerors\' proposals, evaluation results or the source selection plan?',
    help: 'Advisory and assistance contractors supporting an evaluation.',
    checkWith: 'The "Source Selection Information - See FAR 2.101 and 3.104" legend.',
    source: 'NARA CUI Registry, SSEL; 41 U.S.C. 2101-2107; FAR 2.101, 3.104',
    suggests: [
      { categoryId: 'SSEL', reason: 'Information about a government competition, such as proposals and evaluations, is Source Selection information.' },
      { categoryId: 'PROPIN', tier: 'check', reason: 'Other offerors\' proposals also hold their proprietary information.' },
    ],
  },
  {
    id: 'acquisition-planning',
    prompt: 'Do you receive non-public government acquisition information, such as draft requirements, cost estimates or acquisition plans, before they are released?',
    help: 'Support contractors inside a program office.',
    checkWith: 'Ask the COR.',
    source: 'NARA CUI Registry, PROCURE',
    suggests: [
      { categoryId: 'PROCURE', reason: 'Non-public acquisition information is CUI in the General Procurement and Acquisition category.' },
    ],
  },
  {
    id: 'third-party-proprietary',
    prompt: 'Does the government give you another company\'s proprietary information, such as its trade secrets, pricing or financial data, to do your work?',
    help: 'Your own proprietary data is not CUI while only you hold it.',
    checkWith: 'A proprietary or PROPIN marking.',
    source: 'NARA CUI Registry, PROPIN; 18 U.S.C. 1905',
    suggests: [
      { categoryId: 'PROPIN', reason: 'Another company\'s proprietary information that the government gives you is General Proprietary Business Information.' },
    ],
  },
  {
    id: 'system-vulnerabilities',
    prompt: 'Do you hold information about weaknesses in a government information system, such as vulnerability scan results, penetration test reports or security assessment findings?',
    help: 'IT support, cybersecurity and assessment contracts.',
    checkWith: 'Ask the system owner.',
    source: 'NARA CUI Registry, ISVI',
    suggests: [
      { categoryId: 'ISVI', reason: 'Information about weaknesses in a government information system is Information Systems Vulnerability Information.' },
    ],
  },
  {
    id: 'operations-security',
    prompt: 'Has your customer told you that some program information is operations security (OPSEC) critical information, such as schedules, locations or movements of people and equipment?',
    help: 'An OPSEC plan or critical information list in the contract.',
    checkWith: 'The statement of work.',
    source: 'NARA CUI Registry, OPSEC; DoDD 5205.02E',
    suggests: [
      { categoryId: 'OPSEC', reason: 'Information your customer names as OPSEC critical is CUI in the Operations Security category.' },
    ],
  },
  {
    id: 'foreign-government-nato',
    prompt: 'Do you hold information from NATO or a foreign government, for example under a cooperative program with an allied nation?',
    help: 'NATO RESTRICTED or NATO UNCLASSIFIED markings.',
    checkWith: 'The markings, and the program security officer.',
    source: 'NARA CUI Registry, NATO-RESTRICTED, NATO-UNCLASSIFIED, INTL',
    suggests: [
      { categoryId: 'NATO-RESTRICTED', tier: 'check', reason: 'Information marked NATO RESTRICTED is in the NATO Restricted category.' },
      { categoryId: 'NATO-UNCLASSIFIED', tier: 'check', reason: 'Information marked NATO UNCLASSIFIED is in the NATO Unclassified category.' },
      { categoryId: 'INTL', tier: 'check', reason: 'Information held under an international agreement may be in the International Agreement Information category.' },
    ],
  },
];

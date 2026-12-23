import type { NavigationTab } from '../context/AssessmentContext';

/**
 * "About this page" (#368): the offline help text of each screen, loaded only with the dialog (never in the first download). Pure: no
 * React, no storage, no logging, no links. A plain-string line must be framework-neutral; anything framework-specific goes in a
 * per-family object, so a NIST SP 800-53 program never reads CMMC wording and the reverse (pinned by tests/pageHelp.test.ts).
 */

export type PageHelpVariant = 'CMMC_L1' | 'CMMC_L2' | 'NIST_800_53' | 'GENERAL';
export const PAGE_HELP_VARIANTS: readonly PageHelpVariant[] = ['CMMC_L1', 'CMMC_L2', 'NIST_800_53', 'GENERAL'];

/** Plain string: the same for every framework. Object: one wording per family; `cmmc` serves both levels unless `cmmcL1` / `cmmcL2` is set; a family left out shows nothing. */
type HelpLine = string | { cmmc?: string; cmmcL1?: string; cmmcL2?: string; nist53?: string; general?: string };

type PageHelpId = Exclude<NavigationTab, 'controls' | 'vault' | 'audit' | 'stigs'>;

interface PageHelpEntry {
  title: string;
  purpose: readonly HelpLine[];
  assessor: readonly HelpLine[];
  sources: readonly HelpLine[];
  goodToKnow?: readonly HelpLine[];
}

export interface PageHelpView {
  title: string;
  variant: PageHelpVariant;
  purpose: string[];
  assessor: string[];
  sources: string[];
  goodToKnow: string[];
}

export const PAGE_HELP_TEXT = {
  kicker: 'About this page',
  purposeHeading: 'What this page is for',
  assessorHeading: 'What an assessor looks for',
  sourcesHeading: 'Where it comes from',
  goodToKnowHeading: 'Good to know',
  forFramework: (label: string, general: boolean): string =>
    general ? `General wording: there is no text specific to ${label} yet.` : `Wording for ${label}.`,
  disclaimer: 'Guidance only, not an assessment result or legal advice. Your contract, your assessor and the documents cited decide.',
  close: 'Close',
  bodyLabel: 'Help text',
  missingTitle: 'About this page',
  missingBody: 'There is no help for this page yet.',
} as const;

const GENERAL_SOURCE = "The documents behind this program's framework are listed on the Framework Guidance & Authority page.";

/** Which help entry each tab shows (the legacy aliases share their screen's entry). A Record, so a new tab fails tsc until it is mapped. */
export const PAGE_HELP_TAB: Readonly<Record<NavigationTab, PageHelpId | null>> = {
  dashboard: 'dashboard', matrix: 'matrix', controls: 'matrix', assets: 'assets', tools: 'tools',
  evidence: 'evidence', vault: 'evidence', policies: 'policies', documents: 'documents', ssp: 'ssp',
  configresults: 'configresults', sspimport: 'sspimport', poam: 'poam', export: 'export', rbac: 'rbac',
  audit_logs: 'audit_logs', audit: 'audit_logs', guidance: 'guidance', settings: 'settings', programs: 'programs',
  responsibilities: 'responsibilities', reviewqueue: 'reviewqueue', stigs: null,
};

export const PAGE_HELP: Readonly<Record<PageHelpId, PageHelpEntry>> = {
  dashboard: {
    title: 'Compliance Dashboard',
    purpose: [
      'The dashboard sums up the open program: how many controls are Met, what is still open and what needs attention next. It reads the answers recorded on the other pages and changes nothing itself.',
      {
        cmmcL1: 'CMMC Level 1 has no point score: every practice must be Met before the yearly self-assessment can be affirmed.',
        cmmcL2: 'For CMMC Level 2 it also shows the SPRS score, worked out with the DoD Assessment Methodology: it starts at the maximum and drops by 5, 3 or 1 point for each requirement that is not Met. The score stays locked until the system security plan (requirement 3.12.4) is in place.',
        nist53: 'For NIST SP 800-53 it shows how many controls of the selected baseline are Met. There is no single score: the authorizing official weighs the open items and the plan to close them.',
        general: "It shows how many requirements of this program's framework are Met.",
      },
    ],
    assessor: [
      'Every requirement assessed: nothing left Not started.',
      {
        cmmcL1: 'Every practice Met: Level 1 allows no plan of action, so an open practice means the self-assessment cannot be affirmed.',
        cmmcL2: 'A current SPRS score that matches the recorded answers, and the date it was submitted.',
        nist53: 'Statuses that match the latest control assessment, not an older one.',
        general: 'Statuses that match the latest assessment.',
      },
      'Open items with an owner and a date, rather than a list of gaps nobody is working on.',
    ],
    sources: [
      {
        cmmcL1: 'FAR 52.204-21, Basic Safeguarding of Covered Contractor Information Systems',
        cmmcL2: 'DoD Assessment Methodology (NIST SP 800-171 DoD Assessment Methodology)',
        nist53: 'NIST SP 800-37 Rev. 2, Risk Management Framework for Information Systems and Organizations',
        general: GENERAL_SOURCE,
      },
      {
        cmmcL1: '32 CFR 170.15 (Level 1 self-assessment) and 32 CFR 170.22 (affirmation)',
        cmmcL2: 'DFARS 252.204-7019 and 252.204-7020 (the score posted in SPRS)',
        nist53: 'NIST SP 800-53 Rev. 5, CA-7 Continuous Monitoring',
      },
      { cmmcL2: '32 CFR 170.24, CMMC scoring methodology' },
    ],
    goodToKnow: [
      'The figures are only as current as the answers behind them. Open a control from the Control Matrix to see why it has its status.',
    ],
  },
  matrix: {
    title: 'Control Matrix',
    purpose: [
      "Every control of the program's framework, one row each, with its status, its narrative and the evidence linked to it. This is where answers are recorded: the SSP, the POA&M and the dashboard all read from here.",
      {
        cmmc: 'A requirement is Met only when every one of its assessment objectives is met. Open a requirement to mark its objectives one by one.',
        nist53: 'A control is Met only when each of its assessment objectives is satisfied. Open a control to work through them.',
        general: 'Open a control to record its status, narrative and evidence.',
      },
    ],
    assessor: [
      'A narrative per control that says how it is done in this system, by whom and with what, not a copy of the requirement text.',
      'Evidence for each Met control that can be examined, and people who can be interviewed about it.',
      'Not applicable used only where the requirement truly cannot apply, with the reason written down.',
      {
        cmmc: 'Each assessment objective judged on its own: one objective not met makes the requirement Not met.',
        nist53: 'Each control assessed against its NIST SP 800-53A objectives, with the method used (examine, interview or test).',
      },
    ],
    sources: [
      {
        cmmcL1: 'FAR 52.204-21, Basic Safeguarding of Covered Contractor Information Systems',
        cmmcL2: 'NIST SP 800-171 Rev. 2, Protecting Controlled Unclassified Information in Nonfederal Systems and Organizations',
        nist53: 'NIST SP 800-53 Rev. 5, Security and Privacy Controls for Information Systems and Organizations',
        general: GENERAL_SOURCE,
      },
      {
        cmmcL1: 'CMMC Assessment Guide, Level 1',
        cmmcL2: 'NIST SP 800-171A, Assessing Security Requirements for Controlled Unclassified Information',
        nist53: 'NIST SP 800-53A Rev. 5, Assessing Security and Privacy Controls in Information Systems and Organizations',
      },
      { cmmcL2: 'CMMC Assessment Guide, Level 2' },
    ],
    goodToKnow: [
      'Suggestions from imports, scans or the AI helper never change a status here by themselves: a person accepts each one.',
    ],
  },
  assets: {
    title: 'Asset Inventory & Fleet',
    purpose: [
      'The devices and systems in the boundary: servers, workstations, network equipment and cloud resources, each with its category, owner and location. Discovered assets wait here until a person classifies them.',
      'Below it, the software inventory lists the applications in use and whether each is approved; it is shared by every program in this organization.',
      {
        cmmcL1: 'For CMMC Level 1, the assets that process, store or transmit Federal Contract Information (FCI) are in scope.',
        cmmcL2: 'For CMMC Level 2 each asset gets a scoping category: CUI asset, Security Protection Asset, Contractor Risk Managed Asset, Specialized Asset or Out of scope.',
        nist53: 'For NIST SP 800-53 this is the system component inventory of the authorization boundary.',
      },
    ],
    assessor: [
      'An inventory that matches what is really on the network, with no unknown devices.',
      {
        cmmc: 'A scoping category for every asset, and a reason for each one marked Out of scope.',
        nist53: 'Components recorded at the level of detail the organization defined, each with an owner.',
        general: 'An owner and a location for every asset.',
      },
      {
        cmmcL2: 'Hardware and software inventories kept current (requirement 3.4.1) and a rule for which software may run (3.4.8).',
        nist53: 'Baseline configurations and an authorized software list (CM-2, CM-7(5)) that match the inventory.',
      },
    ],
    sources: [
      { cmmc: '32 CFR 170.19, CMMC scoping', nist53: 'NIST SP 800-53 Rev. 5, CM-8 System Component Inventory', general: GENERAL_SOURCE },
      { cmmcL1: 'CMMC Scoping Guide, Level 1', cmmcL2: 'CMMC Scoping Guide, Level 2', nist53: 'NIST SP 800-53 Rev. 5, CM-7(5) Authorized Software' },
      { cmmcL2: 'NIST SP 800-171 Rev. 2, requirements 3.4.1 and 3.4.8' },
    ],
    goodToKnow: [
      'Assets found by discovery are suggestions until someone classifies them; they are counted in the Review queue.',
    ],
  },
  tools: {
    title: 'Tools & Services',
    purpose: [
      'The tools and services your system relies on: what each does, where it runs, who provides it, how many people use it and which controls it supports. Below it, the vendor register records the providers behind them: contracts, renewal dates and the responsibility documents they gave you.',
      "Both registers are shared by every program in this organization. Whether a tool is in a program's boundary, and which controls it supports there, belongs to each program.",
      {
        cmmc: 'Each tool gets a CMMC asset category, and cloud and managed service providers are recorded as external service providers.',
        nist53: 'Services run by others are external system services: record who provides them and what they are responsible for.',
      },
    ],
    assessor: [
      'Every tool that touches the boundary, including security tools and cloud services, not only the ones that store data.',
      'For each provider, a written split of responsibilities: what they do for each control and what is left to you.',
      {
        cmmcL2: 'For a cloud service that stores CUI, evidence that it meets the FedRAMP Moderate baseline or its equivalent.',
        nist53: 'For external services, the controls the provider must employ and how you check that they do (SA-9).',
      },
      'User and privileged-user counts that match the accounts you actually manage.',
    ],
    sources: [
      { cmmc: '32 CFR 170.19, CMMC scoping (including external service providers)', nist53: 'NIST SP 800-53 Rev. 5, SA-9 External System Services', general: GENERAL_SOURCE },
      { cmmc: '32 CFR 170.4, definitions of external service provider and cloud service provider', nist53: 'NIST SP 800-53 Rev. 5, CM-8 System Component Inventory' },
      { cmmcL2: 'DFARS 252.204-7012 (b)(2)(ii)(D), cloud service providers and the FedRAMP Moderate baseline' },
    ],
    goodToKnow: [
      'The data inventory (the kinds of information this program handles) is part of the system security plan. With a program open, the Data inventory button on this page opens it.',
    ],
  },
  evidence: {
    title: 'Evidence Vault',
    purpose: [
      'Files that show a control is in place: screenshots, exports, signed documents and scan reports. Each file is linked to the controls it supports, and its SHA-256 is recorded when it is uploaded, so a copy of the file can later be compared with that record. This screen shows the record; it does not re-check files on its own.',
      'Evidence belongs to the open program. In an organization kept only in this browser, the files are kept in this browser too, and a SHA-256 is recorded only when the page is opened over HTTPS or on this computer.',
      'When files are stored on the server, Check file now compares one stored file with its record and adds the result to the program history.',
    ],
    assessor: [
      'Evidence for each Met control that shows the control working, not only a policy that says it should.',
      'Recent evidence: dated, from the systems in scope and from the period being assessed.',
      'Files that can be opened and examined; the people who produced them may be asked about them in an interview.',
      { cmmc: 'Evidence for each assessment objective, since objectives are judged one by one.' },
    ],
    sources: [
      {
        cmmcL1: 'CMMC Assessment Guide, Level 1',
        cmmcL2: 'NIST SP 800-171A, Assessing Security Requirements for Controlled Unclassified Information (the examine, interview and test methods)',
        nist53: 'NIST SP 800-53A Rev. 5, Assessing Security and Privacy Controls in Information Systems and Organizations',
        general: GENERAL_SOURCE,
      },
      { cmmcL1: '32 CFR 170.15, Level 1 self-assessment', cmmcL2: '32 CFR 170.16 and 170.17, Level 2 self-assessment and certification assessment' },
    ],
  },
  policies: {
    title: 'Living Policy Library',
    purpose: [
      "Policy text for each family of controls, generated from your technology survey answers and kept in step with the program's framework.",
      'Use it as a starting draft: edit it to describe what your organization actually does, then store the version you approve in the Document Register.',
    ],
    assessor: [
      'Policies that match how the system really works; they are compared with interviews and system settings.',
      'An approval, an owner and a review date for each policy.',
      'Procedures that say who does what, not only statements of intent.',
    ],
    sources: [
      {
        cmmcL1: 'CMMC Assessment Guide, Level 1 (policies and procedures are among the objects an assessor examines)',
        cmmcL2: 'NIST SP 800-171 Rev. 2, Appendix E (policy and procedure controls are expected of every nonfederal organization)',
        nist53: 'NIST SP 800-53 Rev. 5, the first control of each family (for example AC-1, Policy and Procedures)',
        general: GENERAL_SOURCE,
      },
      { cmmcL2: 'NIST SP 800-171A (policies, procedures and plans are among the specifications an assessor examines)' },
    ],
    goodToKnow: ['Generated text is a draft, not evidence, until your organization approves it.'],
  },
  documents: {
    title: 'Document Register',
    purpose: [
      'Plans, policies, procedures and other governance documents: who owns each, which version is current, when it was approved and when it is next due for review. The register is shared by every program; control links, files and the expected-documents checklist belong to each program.',
      'The expected-documents checklist lists the documents an assessment of this framework usually asks for, so you can see what is still missing.',
    ],
    assessor: [
      'The documents named in your plan exist, are approved and are the versions in use.',
      'Reviews done on time: a document past its review date suggests the process is not followed.',
      {
        cmmcL1: 'Records that back each practice, such as the list of authorized users and how media is sanitized before disposal.',
        cmmcL2: 'At minimum a system security plan (requirement 3.12.4) and plans of action (3.12.2).',
        nist53: 'The security plan (PL-2), the plan of action and milestones (CA-5) and the policy and procedures of each family.',
      },
    ],
    sources: [
      { cmmcL1: 'CMMC Assessment Guide, Level 1', cmmcL2: 'NIST SP 800-171 Rev. 2, requirements 3.12.2 and 3.12.4', nist53: 'NIST SP 800-53 Rev. 5, PL-2 and CA-5', general: GENERAL_SOURCE },
      { cmmcL2: 'NIST SP 800-171A, Assessing Security Requirements for Controlled Unclassified Information', nist53: 'NIST SP 800-53 Rev. 5, the first control of each family (Policy and Procedures)' },
    ],
    goodToKnow: ['A document marked as AI-assisted still needs a person to read and approve it before it counts.'],
  },
  ssp: {
    title: 'System Security Plan (SSP)',
    purpose: [
      'The system security plan describes the system: its boundary, its environment, the information it handles, its connections to other systems and how each requirement is met.',
      'This page assembles it from the answers, inventories and registers of this program, including the data inventory of the information the program handles, plus the sections you write here.',
      {
        cmmcL1: 'CMMC Level 1 does not require a system security plan. Writing one still helps: it records the scope you affirm each year.',
        cmmcL2: 'For CMMC Level 2 there is no SPRS score without a plan: requirement 3.12.4 carries no points, but the assessment cannot be scored until it is met.',
      },
    ],
    assessor: [
      'A plan that matches the system as it is today: the same boundary, assets and tools.',
      'For each requirement, how it is implemented, not a restatement of the requirement.',
      'Connections to other systems and the providers you depend on, with who is responsible for what.',
      'A version history: who approved the plan and when.',
    ],
    sources: [
      {
        cmmcL1: '32 CFR 170.15, Level 1 self-assessment',
        cmmcL2: 'NIST SP 800-171 Rev. 2, requirement 3.12.4 (system security plan)',
        nist53: 'NIST SP 800-53 Rev. 5, PL-2 System Security and Privacy Plans',
        general: GENERAL_SOURCE,
      },
      {
        cmmc: 'NIST SP 800-18 Rev. 1, Guide for Developing Security Plans for Federal Information Systems',
        nist53: 'NIST SP 800-18 Rev. 1, Guide for Developing Security Plans for Federal Information Systems',
      },
      { cmmcL2: 'DoD Assessment Methodology (a plan is needed before a score can be given)' },
    ],
    goodToKnow: [
      'Not sure which CUI categories apply? In the data inventory, "Suggest categories from questions" asks a few yes or no questions; nothing is added until you add it.',
    ],
  },
  configresults: {
    title: 'Configuration Results',
    purpose: [
      'Configuration scan results (XCCDF and ARF files) received by this server, and the control statuses they suggest. Scans cover the whole organization; the suggestions follow the open program.',
      'A suggestion changes nothing by itself. A Tenant Owner or Admin chooses Apply and confirms it, and the decision is saved under their name in the control history.',
    ],
    assessor: [
      'Scans of the systems in scope, recent enough to show their current state.',
      'Failing rules that are fixed, or explained and tracked until they are.',
      {
        cmmcL2: 'Security configuration settings set and enforced (requirement 3.4.2), and the baseline they come from (3.4.1).',
        nist53: 'Configuration settings established and checked against the baseline (CM-6, CM-2).',
      },
    ],
    sources: [
      'NIST SP 800-126 Rev. 3, The Technical Specification for the Security Content Automation Protocol (SCAP)',
      { cmmcL2: 'NIST SP 800-171 Rev. 2, requirements 3.4.1 and 3.4.2', nist53: 'NIST SP 800-53 Rev. 5, CM-2 Baseline Configuration and CM-6 Configuration Settings' },
    ],
    goodToKnow: [
      { cmmcL1: 'CMMC Level 1 has no configuration-settings practice, so these results are supporting information rather than a requirement at this level.' },
      'Results need a server-backed organization: one kept only in this browser cannot receive scans.',
    ],
  },
  sspimport: {
    title: 'SSP Import',
    purpose: [
      'Upload a system security plan you already have. This server reads it and suggests which controls each passage answers. Nothing is written to a control until a person accepts the suggestion.',
      'The document stays on this server: it is never sent to an outside service.',
    ],
    assessor: [
      'Narratives that describe this system as it is now; text carried over from an older plan or another system is a common finding.',
      'Each accepted narrative reviewed by a person who knows the system.',
      'Gaps the import found dealt with: either answered or listed as open.',
    ],
    sources: [
      {
        cmmcL1: 'CMMC Assessment Guide, Level 1',
        cmmcL2: 'NIST SP 800-171 Rev. 2, requirement 3.12.4 (system security plan)',
        nist53: 'NIST SP 800-53 Rev. 5, PL-2 System Security and Privacy Plans',
        general: GENERAL_SOURCE,
      },
    ],
    goodToKnow: [
      'AI suggestions can be wrong. Each one is marked as a suggestion and needs Accept or Reject: read the passage it came from before accepting.',
      'Some roles do not see this page, because an imported plan can contain CUI.',
    ],
  },
  poam: {
    title: 'Plan of Action & Milestones (POA&M)',
    purpose: [
      'Every open item in one table: controls that are not Met, vulnerabilities waiting for a fix and end-of-life systems still in use. Each entry needs an owner, the resources it takes, milestones and the date it will be closed.',
      {
        cmmcL1: 'CMMC Level 1 does not allow a POA&M for the assessment: every practice must be Met before the self-assessment is affirmed. You can still use this table to track the work.',
        cmmcL2: 'For CMMC Level 2 a POA&M supports a Conditional status only within limits: a score of at least 88 of 110, no open requirement worth more than 1 point (CUI encryption is the one exception), a few named 1-point requirements that may not be deferred either, and every item closed within 180 days.',
        nist53: 'For NIST SP 800-53 the POA&M is part of the authorization package: it lists the weaknesses found, the planned fixes and their milestones.',
        general: 'Use it to plan and track the work needed to close each gap.',
      },
    ],
    assessor: [
      'An entry for every requirement that is not Met, with nothing missing from the list.',
      'Realistic milestones and dates, an owner for each item and evidence of progress.',
      {
        cmmcL1: 'No open items when the yearly affirmation is made.',
        cmmcL2: 'Items closed within 180 days of the Conditional status, confirmed by a POA&M close-out assessment.',
        nist53: 'Updates on the schedule the organization set, based on assessments and continuous monitoring (CA-5).',
      },
    ],
    sources: [
      { cmmc: '32 CFR 170.21, POA&M requirements', nist53: 'NIST SP 800-53 Rev. 5, CA-5 Plan of Action and Milestones', general: GENERAL_SOURCE },
      { cmmcL2: 'NIST SP 800-171 Rev. 2, requirement 3.12.2 (plans of action)', nist53: 'NIST SP 800-53 Rev. 5, PM-4 Plan of Action and Milestones Process' },
      { cmmcL2: 'DoD Assessment Methodology (the point value of each requirement)' },
    ],
    goodToKnow: [
      'End-of-life drafts wait for a person to review them before they become entries.',
      'This view is part of Deliverables. The POA&M exports always list every entry, whatever the filters on screen.',
    ],
  },
  export: {
    title: 'Deliverables',
    purpose: [
      'Compile the documents an assessment needs from what is recorded in this program: the system security plan, the POA&M, inventories and an evidence package, previewed here before you download them.',
      {
        cmmcL2: 'For CMMC Level 2 it also calculates the SPRS score and keeps a record of the scores you submitted.',
        nist53: 'For NIST SP 800-53 it can also export the controls as a control matrix (CSV).',
      },
    ],
    assessor: [
      'Documents that agree with each other and with the system: the same boundary, assets and statuses in the plan, the POA&M and the inventories.',
      'A dated, approved version of each document.',
      { cmmcL2: 'The SPRS score you submitted, its date and the plan version it was based on.' },
    ],
    sources: [
      {
        cmmcL1: '32 CFR 170.15, Level 1 self-assessment (results entered in SPRS)',
        cmmcL2: 'DFARS 252.204-7019 and 252.204-7020 (posting the score in SPRS)',
        nist53: 'NIST SP 800-37 Rev. 2, Risk Management Framework for Information Systems and Organizations (the authorization package)',
        general: GENERAL_SOURCE,
      },
      { cmmcL2: 'DoD Assessment Methodology', nist53: 'NIST SP 800-18 Rev. 1, Guide for Developing Security Plans for Federal Information Systems' },
      { cmmcL2: 'NIST SP 800-171 Rev. 2, requirements 3.12.2 and 3.12.4' },
    ],
    goodToKnow: ['A generated document is a snapshot: generate it again after you change answers.'],
  },
  rbac: {
    title: 'Team & Role RBAC',
    purpose: [
      'Who can use this organization and what each person may do. Tenant Owners and Admins change compliance data; Assessors read everything and review SSP imports; Viewers only read.',
      'Change roles here when people join, move or leave, so access always matches the job.',
    ],
    assessor: [
      'Access limited to people who need it, each with their own account: no shared logins.',
      'The least privilege each job needs: few people with Owner or Admin rights.',
      'Access removed promptly when someone leaves or changes role.',
      {
        cmmcL2: 'Duties separated for sensitive work, so no one person can misuse it alone (requirement 3.1.4).',
        nist53: 'Separation of duties (AC-5) for sensitive work.',
      },
    ],
    sources: [
      {
        cmmcL1: 'FAR 52.204-21 (limit system access to authorized users and to the transactions they are permitted to perform)',
        cmmcL2: 'NIST SP 800-171 Rev. 2, requirements 3.1.1, 3.1.2, 3.1.4 and 3.1.5',
        nist53: 'NIST SP 800-53 Rev. 5, AC-2 Account Management, AC-5 Separation of Duties and AC-6 Least Privilege',
        general: GENERAL_SOURCE,
      },
      { cmmcL2: 'NIST SP 800-171 Rev. 2, requirement 3.9.2 (protect CUI when people leave or transfer)', nist53: 'NIST SP 800-53 Rev. 5, PS-4 Personnel Termination' },
    ],
    goodToKnow: ['These roles control this application only. Access to your own systems is managed, and assessed, in those systems.'],
  },
  audit_logs: {
    title: 'Audit Trail',
    purpose: [
      'A record of what was done in this application in this browser: who changed which answer, removed evidence or exported a document, and when. Each entry is chained to the one before it with a SHA-256 hash, so an entry that was changed or taken out of the middle can be detected.',
      'It does not hold the text of notes, narratives or files: only what happened and to which item.',
    ],
    assessor: [
      "Who changed a control's status and when, especially just before an assessment.",
      'Records that cannot be edited or deleted by the people they describe.',
      {
        cmmcL1: 'Level 1 has no audit-logging practice; the trail still shows who recorded each answer and when.',
        cmmcL2: 'Audit records kept long enough to investigate an incident (requirement 3.3.1) and protected from change (3.3.8).',
        nist53: 'Audit records retained as the organization defined (AU-11) and protected from change (AU-9).',
      },
    ],
    sources: [
      {
        cmmcL1: 'No Level 1 requirement: the trail supports the accuracy of the yearly affirmation (32 CFR 170.22)',
        cmmcL2: 'NIST SP 800-171 Rev. 2, requirements 3.3.1, 3.3.2 and 3.3.8',
        nist53: 'NIST SP 800-53 Rev. 5, AU-2 Event Logging, AU-9 Protection of Audit Information and AU-11 Audit Record Retention',
        general: GENERAL_SOURCE,
      },
    ],
    goodToKnow: [
      'If this application holds sensitive data, it is part of your boundary, and this trail is one of the audit records an assessor may ask for.',
      'For an organization kept on the server, Program history lists the changes the server recorded for the open program. Those records are not part of the hash chain, and the JSON audit package does not include them.',
      'The trail is kept in this browser only. It can show that an entry was altered, but it cannot stop someone with access to this browser from deleting the whole trail. Export it if you need to keep it.',
    ],
  },
  guidance: {
    title: 'Framework Guidance & Authority',
    purpose: [
      "A practitioner's guide to the program's framework: how it is scoped, assessed and scored, and the documents it comes from. It changes with the framework of the open program.",
      'Read it to understand the rules before you record answers; the requirements themselves are on the Control Matrix.',
    ],
    assessor: [
      'A team that knows which framework, level or baseline applies, and why.',
      {
        cmmc: 'An assessment type (self-assessment or certification) and schedule that match the contract.',
        nist53: "A baseline (Low, Moderate or High) that follows the system's security categorization.",
      },
      'Scope decisions written down, not only understood.',
    ],
    sources: [
      'The sources listed at the end of the guide on this page.',
      { cmmc: '32 CFR Part 170, Cybersecurity Maturity Model Certification (CMMC) Program', nist53: 'NIST SP 800-53B, Control Baselines for Information Systems and Organizations' },
      { nist53: 'FIPS 199, Standards for Security Categorization of Federal Information and Information Systems' },
    ],
  },
  settings: {
    title: 'Enclave Settings',
    purpose: [
      'The technology your system runs on and your organization-defined parameters, values such as how long audit records are kept. The policy library and the suggested narratives use them, so set them before relying on generated text.',
      'It also holds the written boundary statement of the system.',
    ],
    assessor: [
      "Each organization-defined value actually set, and the same value used in the policies, the plan and the system's real settings.",
      'Where a requirement leaves a value to you, a defined value and the reason for it.',
      "A boundary statement that matches the program's assets and connections.",
    ],
    sources: [
      { cmmc: '32 CFR 170.19, CMMC scoping', nist53: 'NIST SP 800-53 Rev. 5 (organization-defined parameters in the controls)', general: GENERAL_SOURCE },
      { cmmcL2: 'NIST SP 800-171 Rev. 2, requirement 3.12.4 (the plan describes the boundary and environment)', nist53: 'NIST SP 800-37 Rev. 2 (the authorization boundary)' },
    ],
    goodToKnow: ['Only a Tenant Owner or Admin can change these settings; other roles see them read-only.'],
  },
  programs: {
    title: 'Programs & Boundaries',
    purpose: [
      'A program is one assessment: one system boundary, one framework with its level or baseline, and its own answers, evidence, plan and POA&M. Most organizations need one; create another for a separate boundary or a different framework.',
      'Archived programs are kept read-only and can be restored. Registers such as Tools & Services and the Document Register are shared by every program.',
    ],
    assessor: [
      'One clearly defined boundary per assessment, matching the plan and the inventories.',
      {
        cmmc: 'The CMMC level the contract requires.',
        nist53: 'The baseline the authorizing official approved.',
        general: 'The framework the contract or customer requires.',
      },
      'No assets or data left out of the boundary without a reason.',
    ],
    sources: [
      { cmmc: '32 CFR 170.19, CMMC scoping', nist53: 'NIST SP 800-37 Rev. 2, Risk Management Framework (the authorization boundary)', general: GENERAL_SOURCE },
      { cmmcL1: 'CMMC Scoping Guide, Level 1', cmmcL2: 'CMMC Scoping Guide, Level 2', nist53: 'NIST SP 800-53B, Control Baselines for Information Systems and Organizations' },
    ],
    goodToKnow: ['A Tenant Owner or Admin creates, edits and archives programs; only a Tenant Owner deletes one.'],
  },
  responsibilities: {
    title: 'My Responsibilities',
    purpose: [
      'What is assigned to you and to your teams: the controls, registers and other items you are accountable for. Assignments follow the open program.',
      'It needs a server-backed organization.',
    ],
    assessor: [
      'A named person responsible for each requirement, who can explain how it is done when interviewed.',
      'Responsibilities that match the roles described in the plan and the policies.',
    ],
    sources: [
      {
        cmmcL1: 'CMMC Assessment Guide, Level 1 (the interview method)',
        cmmcL2: 'NIST SP 800-171A (the interview method: assessors talk to the people responsible)',
        nist53: 'NIST SP 800-53A Rev. 5, Assessing Security and Privacy Controls in Information Systems and Organizations (the interview method)',
        general: GENERAL_SOURCE,
      },
    ],
  },
  reviewqueue: {
    title: 'Review Queue',
    purpose: [
      'Counts of everything waiting for a person to confirm, in the open program and across the organization: suggested controls from SSP imports, discovered assets, end-of-life drafts, scan results that need a decision and more. Open a source to see and confirm its items.',
      'This page only counts. Nothing is accepted, rejected or dismissed here.',
    ],
    assessor: [
      'Automated and AI suggestions checked by a person before they became answers.',
      'No forgotten backlog: the oldest waiting item shows how far behind review is.',
    ],
    sources: ["No requirement of its own: each item's requirement is cited on the page where it is confirmed."],
    goodToKnow: ['It needs a server-backed organization. Some roles do not see SSP imports, because an imported plan can contain CUI.'],
  },
};

/** The framework family whose wording a program reads. NIST SP 800-171 Rev. 3, SOC 2, HIPAA and unknown ids read the general wording. */
export function pageHelpVariant(framework: string | null | undefined): PageHelpVariant {
  switch (framework) {
    case 'CMMC_L1': return 'CMMC_L1';
    case 'CMMC_L2': return 'CMMC_L2';
    case 'NIST_800_53_REV5':
    case 'nist-800-53-r5': return 'NIST_800_53';
    default: return 'GENERAL';
  }
}

function pick(line: HelpLine, v: PageHelpVariant): string | null {
  if (typeof line === 'string') return line;
  if (v === 'CMMC_L1') return line.cmmcL1 ?? line.cmmc ?? null;
  if (v === 'CMMC_L2') return line.cmmcL2 ?? line.cmmc ?? null;
  if (v === 'NIST_800_53') return line.nist53 ?? null;
  return line.general ?? null;
}

const resolve = (list: readonly HelpLine[] | undefined, v: PageHelpVariant): string[] =>
  (list ?? []).map((l) => pick(l, v)).filter((s): s is string => typeof s === 'string' && s.length > 0);

/** The help a tab shows for a framework, or null for a tab without help (the legacy `stigs`). */
export function pageHelpView(tab: NavigationTab, framework: string | null | undefined): PageHelpView | null {
  const id = PAGE_HELP_TAB[tab];
  if (!id) return null;
  const e = PAGE_HELP[id];
  const v = pageHelpVariant(framework);
  return { title: e.title, variant: v, purpose: resolve(e.purpose, v), assessor: resolve(e.assessor, v), sources: resolve(e.sources, v), goodToKnow: resolve(e.goodToKnow, v) };
}

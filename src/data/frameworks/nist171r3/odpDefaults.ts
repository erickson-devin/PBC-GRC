/**
 * DoD default values for the organization-defined parameters (ODPs) of NIST SP 800-171 Rev. 3, from the DoD CIO memorandum
 * "Department of Defense Organization-Defined Parameters for National Institute of Standards and Technology Special Publication
 * 800-171 Revision 3" (signed 2025-04-10), Attachment A.
 *
 * THE TABLE IS VERIFIED AND IN USE (2026-11-24): the owner checked all 80 values against the memo, see
 * docs/DOD_ODP_VERIFICATION.md. The rules for any later change:
 *   - a value is used only when `meta.verified` and the entry's own `verified` are both true (see odp.ts);
 *   - the values below were transcribed (2026-11-24) from the text layer of the PDF whose sha256 is in `meta`, never from memory;
 *     a person checks a value against the memo page in `page` before its `verified` is set. A new or changed value goes in with
 *     `verified: false` (use `draft(...)` below) until a person has checked it;
 *   - `meta` records where the memo came from (date, url, sha256 of the PDF) and who transcribed and verified it; the generator's
 *     --check fails when `meta.verified` is true and date, url or sha256 is empty;
 *   - the key is the bracket ODP id ("A.03.01.01.ODP[01]"), `memoId` the identifier the memo prints for it ("03.01.01.f.02") and
 *     `page` the memo page its value is on. The nth memo entry of a requirement is the nth tag of its statement;
 *   - an ODP whose placement is NESTED or OBJECTIVES has no statement tag of its own and cannot take a default.
 *
 * Transcription notes for the person checking:
 *   - the memo marks the word "significant" with footnote 1 ("having or likely to have influence or effect") and "external service
 *     providers" in 03.16.03.a with footnote 2; the footnote marks are left out of the values;
 *   - a value the memo sets as a list keeps one line per item; other line breaks of the memo's table cells are joined;
 *   - four values start with "Guidance:" (03.01.20.b, 03.04.06.b, 03.13.10, 03.16.01): the memo gives guidance there, not a value;
 *   - 03.01.08.b and 03.12.05.a are selections, and 03.01.10.a is an assignment nested in a selection: the value is the memo's
 *     text for the whole selection;
 *   - the PDF's text layer has encoding faults, so look closely at punctuation and at the reference that ends 03.03.01.a
 *     ("OMB21-31 ML 1" is what the text layer gives).
 */
export interface DodOdpEntry {
  value: string;
  page: number;
  verified: boolean;
  /** The identifier the memo prints for the ODP, for the person checking the value. */
  memoId?: string;
}

export interface DodOdpDefaults {
  meta: {
    source: string;
    date: string;
    url: string;
    sha256: string;
    transcribedBy: string;
    verifiedBy: string;
    verified: boolean;
  };
  values: Record<string, DodOdpEntry>;
}

const EVERY_12_MONTHS = 'at least every 12 months';
const EVERY_12_MONTHS_OR_RISK = 'at least every 12 months, or when there are significant incidents or significant changes to risks';
const NOVEL_INCIDENTS = 'significant, novel incidents, or significant changes to risks';

/** An entry a person has checked against the memo. */
const e = (memoId: string, page: number, value: string): DodOdpEntry => ({ value, page, verified: true, memoId });
/** An entry nobody has checked yet: it is kept in the table but not used. */
export const draft = (memoId: string, page: number, value: string): DodOdpEntry => ({ value, page, verified: false, memoId });

export const DOD_ODP_DEFAULTS: DodOdpDefaults = {
  meta: {
    source: 'DoD CIO memorandum, Department of Defense Organization-Defined Parameters for National Institute of Standards and Technology Special Publication 800-171 Revision 3',
    date: '2025-04-10',
    url: 'https://dodcio.defense.gov/Portals/0/Documents/CMMC/OrgDefinedParmsNISTSP800-171.pdf',
    sha256: 'fd83ecf4e0998f0b29d5e6f222e7364ce67eb6fdedb5ac4f34ec4310ba495916',
    transcribedBy: 'Claude, from the text layer of the PDF (2026-11-24)',
    verifiedBy: 'Devin Erickson (2026-11-24)',
    verified: true,
  },
  values: {
    // Access Control
    'A.03.01.01.ODP[01]': e('03.01.01.f.02', 3, 'at most 90 days'),
    'A.03.01.01.ODP[02]': e('03.01.01.g.01', 3, '24 hours'),
    'A.03.01.01.ODP[03]': e('03.01.01.g.02', 3, '24 hours'),
    'A.03.01.01.ODP[04]': e('03.01.01.g.03', 3, '24 hours'),
    'A.03.01.01.ODP[05]': e('03.01.01.h.01', 3, 'at most 24 hours'),
    'A.03.01.01.ODP[06]': e('03.01.01.h.02', 3, 'the work period ends, for privileged users at a minimum'),
    'A.03.01.05.ODP[01]': e('03.01.05.b.01', 4, 'at a minimum and if applicable: establishing system accounts and assigning privileges, configuring access authorizations, configuring settings for events to be audited, establishing vulnerability scanning parameters, establishing intrusion detection parameters, and managing audit information'),
    'A.03.01.05.ODP[02]': e('03.01.05.b.02', 4, 'at a minimum and if applicable: threat and vulnerability information, filtering rules for routers or firewalls, configuration parameters for security services, cryptographic key management information, security architecture, access control lists, and audit information'),
    'A.03.01.05.ODP[03]': e('03.01.05.c', 4, EVERY_12_MONTHS),
    'A.03.01.06.ODP[01]': e('03.01.06.a', 5, 'only defined and authorized personnel or administrative roles'),
    'A.03.01.08.ODP[01]': e('03.01.08.a.01', 6, 'at most five (5)'),
    'A.03.01.08.ODP[02]': e('03.01.08.a.02', 6, 'period of five (5) minutes'),
    'A.03.01.08.ODP[03]': e('03.01.08.b', 6, '[Selection (one or more): lock the account or node for an at least 15-minute time period; lock the account or node until released by an administrator and notify a system administrator]'),
    'A.03.01.10.ODP[01]': e('03.01.10.a', 7, 'initiating a device lock after "at most 15 minutes" of inactivity and requiring the user to initiate a device lock before leaving the system unattended'),
    'A.03.01.11.ODP[01]': e('03.01.11', 8, 'a specified duration (maximum of 24 hours) of inactivity, misbehavior (end the session due to an attempted policy violation), and maintenance (terminate sessions to prevent issues with an upgrade or service outage)'),
    'A.03.01.20.ODP[01]': e('03.01.20.b', 9, 'Guidance: Organizations establish specific terms and conditions for the use of external systems in accordance with organizational security policies and procedures. At a minimum, terms and conditions address the specific types of applications that can be accessed on organizational systems from external systems and the highest security category of information that can be processed, stored, or transmitted on external systems. If the terms and conditions with the owners of the external systems cannot be established, organizations may impose restrictions on organizational personnel using those external systems. If applicable, use NIST SP 800-47 as a guide for establishing information exchanges between organizations.'),

    // Awareness and Training
    'A.03.02.01.ODP[01]': e('03.02.01.a.01', 10, EVERY_12_MONTHS),
    'A.03.02.01.ODP[02]': e('03.02.01.a.02', 10, NOVEL_INCIDENTS),
    'A.03.02.01.ODP[03]': e('03.02.01.b.01', 10, EVERY_12_MONTHS),
    'A.03.02.01.ODP[04]': e('03.02.01.b.02', 10, NOVEL_INCIDENTS),
    'A.03.02.02.ODP[01]': e('03.02.02.a.01', 11, EVERY_12_MONTHS),
    'A.03.02.02.ODP[02]': e('03.02.02.a.02', 11, NOVEL_INCIDENTS),
    'A.03.02.02.ODP[03]': e('03.02.02.b.01', 11, EVERY_12_MONTHS),
    'A.03.02.02.ODP[04]': e('03.02.02.b.02', 11, NOVEL_INCIDENTS),

    // Audit and Accountability
    'A.03.03.01.ODP[01]': e(
      '03.03.01.a',
      12,
      [
        'at a minimum and where applicable:',
        '1) Authentication events:',
        '  a) Logons (Success/Failure)',
        '  b) Logoffs (Success)',
        '2) Security Relevant File and Objects events:',
        '  a) Create (Success/Failure)',
        '  b) Access (Success/Failure)',
        '  c) Delete (Success/Failure)',
        '  d) Modify (Success/Failure)',
        '  e) Permission Modification (Success/Failure)',
        '  f) Ownership Modification (Success/Failure)',
        '3) Export/Writes/downloads to devices/digital media (e.g., CD/DVD, USB, SD) (Success/Failure)',
        '4) Import/Uploads from devices/digital media (e.g., CD/DVD, USB, SD) (Success/Failure)',
        '5) User and Group Management events:',
        '  a) User add, delete, modify, disable, lock (Success/Failure)',
        '  b) Group/Role add, delete, modify (Success/Failure)',
        '6) Use of Privileged/Special Rights events:',
        '  a) Security or audit policy changes (Success/Failure)',
        '  b) Configuration changes (Success/Failure)',
        '7) Admin or root-level access (Success/Failure)',
        '8) Privilege/Role escalation (Success/Failure)',
        '9) Audit and security relevant log data accesses (Success/Failure)',
        '10) System reboot, restart, and shutdown (Success/Failure)',
        '11) Print to a device (Success/Failure)',
        '12) Print to a file (e.g., pdf format) (Success/Failure)',
        '13) Application (e.g., Adobe, Firefox, MS Office Suite) initialization (Success/Failure)',
        'For additional guidance, see: OMB21-31 ML 1',
      ].join('\n')
    ),
    'A.03.03.01.ODP[02]': e('03.03.01.b', 13, 'at least every 12 months and after any significant incidents or significant changes to risks'),
    'A.03.03.04.ODP[01]': e('03.03.04.a', 14, 'near real time or as soon as practicable upon discovery'),
    'A.03.03.04.ODP[02]': e('03.03.04.b', 14, 'document the failure and resolution, troubleshoot, repair/restart the audit logging process, and report as incident if applicable'),
    'A.03.03.05.ODP[01]': e('03.03.05.a', 15, 'at least weekly'),
    'A.03.03.07.ODP[01]': e('03.03.07.b', 16, 'a granularity of one (1) second or smaller'),

    // Configuration Management
    'A.03.04.01.ODP[01]': e('03.04.01.b', 17, 'at least every 12 months and after any significant incidents or significant changes occur'),
    'A.03.04.02.ODP[01]': e('03.04.02.a', 18, 'Apply the appropriate use of common security configurations available from the National Institute of Standards and Technology\'s National Checklist Program (NCP) website (https://ncp.nist.gov/repository) and prevent remote devices from simultaneously establishing non-remote connections with organizational systems and communicating via some other unauthorized connection to resources in external networks. Document any deviations from the published standard or source document.'),
    'A.03.04.06.ODP[01]': e('03.04.06.b', 19, 'Guidance: Where feasible, organizations should limit component functionality to a single function per component. Organizations should consider removing unused or unnecessary software and disabling unused or unnecessary physical and logical ports and protocols to prevent unauthorized connection of components, transfer of information, and tunneling. Organizations should employ network scanning tools, intrusion detection and prevention systems, and end-point protection technologies, such as firewalls and host-based intrusion detection systems, to identify and prevent the use of prohibited functions, protocols, ports, and services. Least functionality should also be achieved as part of the fundamental design and development of the system.'),
    'A.03.04.06.ODP[06]': e('03.04.06.c', 19, 'at least every 12 months, when any system functions, ports, protocols, or services changes are made, and after any significant incidents or significant changes to risks'),
    'A.03.04.08.ODP[01]': e('03.04.08.c', 20, 'at least quarterly'),
    'A.03.04.10.ODP[01]': e('03.04.10.b', 21, 'at least quarterly'),
    'A.03.04.12.ODP[01]': e('03.04.12.a', 22, 'a configuration that has no CUI or FCI stored on the system and prevents the processing, storing, and transmission of CUI and FCI, unless a specific exception is granted in writing by the Contracting Officer'),
    'A.03.04.12.ODP[02]': e('03.04.12.b', 22, 'examine the system for signs of physical tampering and take the appropriate actions, and then either purge and reimage all storage media or destroy the system'),

    // Identification and Authentication
    'A.03.05.01.ODP[01]': e('03.05.01.b', 23, 'roles, authenticators, or credentials change (including modification of user privilege); when security categories of systems change; when the execution of privileged functions occurs; and after a session termination'),
    'A.03.05.02.ODP[01]': e('03.05.02', 24, 'all devices for identification, where feasible for authentication, and document when not feasible'),
    'A.03.05.05.ODP[01]': e('03.05.05.c', 25, 'at least ten (10) years'),
    'A.03.05.05.ODP[02]': e('03.05.05.d', 25, 'privileged or non-privileged users; contractors, foreign nationals, and/or non-organizational users'),
    'A.03.05.07.ODP[01]': e('03.05.07.a', 26, 'at least quarterly'),
    'A.03.05.07.ODP[02]': e('03.05.07.f', 26, ['1) Must have a minimum length of 16 characters.', '2) Contains a string of characters that does not include the user\'s account name or full name.'].join('\n')),
    'A.03.05.12.ODP[01]': e('03.05.12.e.01', 27, 'never for passwords where MFA is employed, at least every five (5) years for hard tokens and identification badges, and at least every three (3) years for all other authenticators'),
    'A.03.05.12.ODP[02]': e('03.05.12.e.02', 27, 'after a relevant security incident or any evidence of compromise or loss'),

    // Incident Response
    'A.03.06.02.ODP[01]': e('03.06.02.b', 28, 'near real time or as soon as practicable upon discovery'),
    'A.03.06.02.ODP[02]': e('03.06.02.c', 28, 'all applicable personnel and entities as specified by the contract, and in accordance with any incident response plan notification procedures'),
    'A.03.06.03.ODP[01]': e('03.06.03', 29, EVERY_12_MONTHS),
    'A.03.06.04.ODP[01]': e('03.06.04.a.01', 30, 'ten (10) days for privileged users, thirty (30) days for all other roles'),
    'A.03.06.04.ODP[02]': e('03.06.04.a.03', 30, EVERY_12_MONTHS),
    'A.03.06.04.ODP[03]': e('03.06.04.b.01', 30, EVERY_12_MONTHS),
    'A.03.06.04.ODP[04]': e('03.06.04.b.02', 30, NOVEL_INCIDENTS),

    // Media Protection
    'A.03.08.07.ODP[01]': e('03.08.07.a', 31, 'any removable media not managed by or on behalf of the organization'),

    // Personnel Security
    'A.03.09.01.ODP[01]': e('03.09.01.b', 32, 'an organizational policy requiring rescreening when there is a significant incident, or change in status, related to an individual'),
    'A.03.09.02.ODP[01]': e('03.09.02.a.01', 33, 'four (4) hours'),

    // Physical Protection
    'A.03.10.01.ODP[01]': e('03.10.01.c', 34, EVERY_12_MONTHS_OR_RISK),
    'A.03.10.02.ODP[01]': e('03.10.02.b.01', 35, 'at least every 45 days'),
    'A.03.10.02.ODP[02]': e('03.10.02.b.02', 35, NOVEL_INCIDENTS),
    'A.03.10.06.ODP[01]': e('03.10.06.b', 36, 'adequate security, comparable to organizational security requirements at the primary work site where practical, documented in policy, and covered by training'),

    // Risk Assessment
    'A.03.11.01.ODP[01]': e('03.11.01.b', 37, EVERY_12_MONTHS_OR_RISK),
    'A.03.11.02.ODP[01]': e('03.11.02.a', 38, 'at least monthly, or when there are significant incidents or significant changes to risks'),
    'A.03.11.02.ODP[03]': e('03.11.02.b', 38, 'thirty (30) days from date of discovery for high-risk vulnerabilities (including both critical and high); 90 days from date of discovery for moderate-risk vulnerabilities; and 180 days from date of discovery for low-risk vulnerabilities'),
    'A.03.11.02.ODP[04]': e('03.11.02.c', 38, 'no more than 24 hours prior to running the scans'),

    // Security Assessment and Monitoring
    'A.03.12.01.ODP[01]': e('03.12.01', 39, EVERY_12_MONTHS_OR_RISK),
    'A.03.12.05.ODP[01]': e('03.12.05.a', 40, 'requirements as described in the contract'),
    'A.03.12.05.ODP[02]': e('03.12.05.c', 40, EVERY_12_MONTHS),

    // System and Communications Protection
    'A.03.13.09.ODP[01]': e('03.13.09', 41, 'no longer than 15 minutes'),
    'A.03.13.10.ODP[01]': e('03.13.10', 42, 'Guidance: At a minimum, establish a policy and procedure in line with the latest Cryptographic key management guidance'),
    'A.03.13.11.ODP[01]': e('03.13.11', 43, 'FIPS Validated Cryptography (https://csrc.nist.gov/Projects/Cryptographic-Module-Validation-Program/Validated-Modules)'),
    'A.03.13.12.ODP[01]': e('03.13.12.a', 44, 'only as enumerated and justified in the System Security Plan before such remote activation occurs, and only when there are no other options, and the remote activation is operationally critical'),

    // System and Information Integrity
    'A.03.14.01.ODP[01]': e('03.14.01.b', 45, 'thirty (30) days for high-risk flaws (including both critical and high), 90 days for moderate-risk flaws, and 180 days for low-risk flaws'),
    'A.03.14.02.ODP[01]': e('03.14.02.c.01', 46, 'at least weekly'),

    // Planning
    'A.03.15.01.ODP[01]': e('03.15.01.b', 47, EVERY_12_MONTHS_OR_RISK),
    'A.03.15.02.ODP[01]': e('03.15.02.b', 48, EVERY_12_MONTHS_OR_RISK),
    'A.03.15.03.ODP[01]': e('03.15.03.d', 49, EVERY_12_MONTHS_OR_RISK),

    // System and Services Acquisition
    'A.03.16.01.ODP[01]': e('03.16.01', 50, 'Guidance: At a minimum, documentation that provides user and administrator guidance for the implementation and operation of controls. The level of detail required in such documentation should be based on the degree to which organizations depend on the capabilities, functions, or mechanisms to meet risk response expectations. Requirements can include mandated configuration settings that specify allowed functions, ports, protocols, and services. Acceptance criteria for systems, system components, and system services are defined in the same manner as the criteria for any organizational acquisition or procurement.'),
    'A.03.16.03.ODP[01]': e(
      '03.16.03.a',
      51,
      [
        '1. For cloud service providers:',
        '  (i) FedRAMP Authorized at the FedRAMP Moderate (or higher) baseline in accordance with the FedRAMP Marketplace; or',
        '  (ii) meets security requirements established by the government equivalent to the FedRAMP Moderate (or higher) baseline.',
        '2. All other external service providers must meet NIST SP 800-171 R2.',
      ].join('\n')
    ),

    // Supply Chain Risk Management
    'A.03.17.01.ODP[01]': e('03.17.01.b', 52, EVERY_12_MONTHS_OR_RISK),
    'A.03.17.03.ODP[01]': e('03.17.03.b', 53, 'at a minimum, integrate Supply Chain Risk Management (SCRM) into acquisition/procurement policies, provide adequate SCRM resources, define the SCRM control baseline, establish processes to ensure suppliers disclose significant vulnerabilities and significant incidents'),
  },
};

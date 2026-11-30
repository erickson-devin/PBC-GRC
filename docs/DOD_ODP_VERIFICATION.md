# DoD ODP values for NIST SP 800-171 Rev. 3: verification checklist

**Status: verified.** Devin Erickson checked all 80 values against the memo on 2026-11-24, with no corrections, and the table is in use.

The 80 values in `src/data/frameworks/nist171r3/odpDefaults.ts` were transcribed on 2026-11-24 from the text layer of the DoD CIO memorandum "Department of Defense Organization-Defined Parameters for National Institute of Standards and Technology Special Publication 800-171 Revision 3" (signed 2025-04-10), Attachment A.

- PDF file: `OrgDefinedParmsNISTSP800-171.pdf`
- Downloaded from: https://dodcio.defense.gov/Portals/0/Documents/CMMC/OrgDefinedParmsNISTSP800-171.pdf
- SHA-256: `fd83ecf4e0998f0b29d5e6f222e7364ce67eb6fdedb5ac4f34ec4310ba495916`

A value is shown in the app only after a person has checked it. This file is the record of that check. A test compares it with the table, so a value cannot change in one without the other.

## How to verify a new or changed value

1. Open the PDF and confirm its SHA-256 matches the one above. For a newer memo, record its date, address and SHA-256 in `meta`.
2. Put the value into `odpDefaults.ts` with `draft(...)`, which keeps it out of use, and add or change its row below with an empty box.
3. Open the memo page in the "Page" column, find the identifier, and compare the value word for word. Tick the row.
4. Change `draft(...)` to `e(...)` for the rows you ticked, and run `npx tsx tests/nist171r3Odp.test.ts` and `npx tsx scripts/generateNist171r3.ts --check`.

## What was already checked by machine

- Every identifier is on the page recorded for it.
- 79 of the 80 values appear in the PDF's text as one unbroken run of words (ignoring spacing, punctuation and the footnote marks). The other one, 03.03.01.a, runs across pages 12 and 13 with the table header repeated in between; each of its lines was found.

That check cannot see punctuation, capital letters or a character the PDF encodes wrongly. Those need eyes.

## Look closely at these

- **03.03.01.a, last line:** the text layer gives "OMB21-31 ML 1". Confirm the reference as printed.
- **03.01.10.a:** the quotation marks around "at most 15 minutes" are in the memo.
- **03.05.07.f:** the memo lists two rules only.
- **03.04.06.b:** "end-point" is hyphenated at a line break in the memo; confirm whether the hyphen belongs to the word.
- **Footnotes:** the memo marks "significant" with footnote 1 and "external service providers" (03.16.03.a) with footnote 2. The marks are left out of the values.
- **Guidance entries:** 03.01.20.b, 03.04.06.b, 03.13.10 and 03.16.01 start with "Guidance:". The memo gives guidance there, not a value.
- **Selections:** 03.01.08.b, 03.01.10.a and 03.12.05.a replace a whole selection in the requirement.

## Values

| Memo identifier | Page | App parameter | Value as transcribed | Checked |
| --- | --- | --- | --- | --- |
| 03.01.01.f.02 | 3 | `A.03.01.01.ODP[01]` | at most 90 days | [X] |
| 03.01.01.g.01 | 3 | `A.03.01.01.ODP[02]` | 24 hours | [X] |
| 03.01.01.g.02 | 3 | `A.03.01.01.ODP[03]` | 24 hours | [X] |
| 03.01.01.g.03 | 3 | `A.03.01.01.ODP[04]` | 24 hours | [X] |
| 03.01.01.h.01 | 3 | `A.03.01.01.ODP[05]` | at most 24 hours | [X] |
| 03.01.01.h.02 | 3 | `A.03.01.01.ODP[06]` | the work period ends, for privileged users at a minimum | [X] |
| 03.01.05.b.01 | 4 | `A.03.01.05.ODP[01]` | at a minimum and if applicable: establishing system accounts and assigning privileges, configuring access authorizations, configuring settings for events to be audited, establishing vulnerability scanning parameters, establishing intrusion detection parameters, and managing audit information | [X] |
| 03.01.05.b.02 | 4 | `A.03.01.05.ODP[02]` | at a minimum and if applicable: threat and vulnerability information, filtering rules for routers or firewalls, configuration parameters for security services, cryptographic key management information, security architecture, access control lists, and audit information | [X] |
| 03.01.05.c | 4 | `A.03.01.05.ODP[03]` | at least every 12 months | [X] |
| 03.01.06.a | 5 | `A.03.01.06.ODP[01]` | only defined and authorized personnel or administrative roles | [X] |
| 03.01.08.a.01 | 6 | `A.03.01.08.ODP[01]` | at most five (5) | [X] |
| 03.01.08.a.02 | 6 | `A.03.01.08.ODP[02]` | period of five (5) minutes | [X] |
| 03.01.08.b | 6 | `A.03.01.08.ODP[03]` | [Selection (one or more): lock the account or node for an at least 15-minute time period; lock the account or node until released by an administrator and notify a system administrator] | [X] |
| 03.01.10.a | 7 | `A.03.01.10.ODP[01]` | initiating a device lock after "at most 15 minutes" of inactivity and requiring the user to initiate a device lock before leaving the system unattended | [X] |
| 03.01.11 | 8 | `A.03.01.11.ODP[01]` | a specified duration (maximum of 24 hours) of inactivity, misbehavior (end the session due to an attempted policy violation), and maintenance (terminate sessions to prevent issues with an upgrade or service outage) | [X] |
| 03.01.20.b | 9 | `A.03.01.20.ODP[01]` | Guidance: Organizations establish specific terms and conditions for the use of external systems in accordance with organizational security policies and procedures. At a minimum, terms and conditions address the specific types of applications that can be accessed on organizational systems from external systems and the highest security category of information that can be processed, stored, or transmitted on external systems. If the terms and conditions with the owners of the external systems cannot be established, organizations may impose restrictions on organizational personnel using those external systems. If applicable, use NIST SP 800-47 as a guide for establishing information exchanges between organizations. | [X] |
| 03.02.01.a.01 | 10 | `A.03.02.01.ODP[01]` | at least every 12 months | [X] |
| 03.02.01.a.02 | 10 | `A.03.02.01.ODP[02]` | significant, novel incidents, or significant changes to risks | [X] |
| 03.02.01.b.01 | 10 | `A.03.02.01.ODP[03]` | at least every 12 months | [X] |
| 03.02.01.b.02 | 10 | `A.03.02.01.ODP[04]` | significant, novel incidents, or significant changes to risks | [X] |
| 03.02.02.a.01 | 11 | `A.03.02.02.ODP[01]` | at least every 12 months | [X] |
| 03.02.02.a.02 | 11 | `A.03.02.02.ODP[02]` | significant, novel incidents, or significant changes to risks | [X] |
| 03.02.02.b.01 | 11 | `A.03.02.02.ODP[03]` | at least every 12 months | [X] |
| 03.02.02.b.02 | 11 | `A.03.02.02.ODP[04]` | significant, novel incidents, or significant changes to risks | [X] |
| 03.03.01.a | 12 | `A.03.03.01.ODP[01]` | at a minimum and where applicable:<br>1) Authentication events:<br>  a) Logons (Success/Failure)<br>  b) Logoffs (Success)<br>2) Security Relevant File and Objects events:<br>  a) Create (Success/Failure)<br>  b) Access (Success/Failure)<br>  c) Delete (Success/Failure)<br>  d) Modify (Success/Failure)<br>  e) Permission Modification (Success/Failure)<br>  f) Ownership Modification (Success/Failure)<br>3) Export/Writes/downloads to devices/digital media (e.g., CD/DVD, USB, SD) (Success/Failure)<br>4) Import/Uploads from devices/digital media (e.g., CD/DVD, USB, SD) (Success/Failure)<br>5) User and Group Management events:<br>  a) User add, delete, modify, disable, lock (Success/Failure)<br>  b) Group/Role add, delete, modify (Success/Failure)<br>6) Use of Privileged/Special Rights events:<br>  a) Security or audit policy changes (Success/Failure)<br>  b) Configuration changes (Success/Failure)<br>7) Admin or root-level access (Success/Failure)<br>8) Privilege/Role escalation (Success/Failure)<br>9) Audit and security relevant log data accesses (Success/Failure)<br>10) System reboot, restart, and shutdown (Success/Failure)<br>11) Print to a device (Success/Failure)<br>12) Print to a file (e.g., pdf format) (Success/Failure)<br>13) Application (e.g., Adobe, Firefox, MS Office Suite) initialization (Success/Failure)<br>For additional guidance, see: OMB21-31 ML 1 | [X] |
| 03.03.01.b | 13 | `A.03.03.01.ODP[02]` | at least every 12 months and after any significant incidents or significant changes to risks | [X] |
| 03.03.04.a | 14 | `A.03.03.04.ODP[01]` | near real time or as soon as practicable upon discovery | [X] |
| 03.03.04.b | 14 | `A.03.03.04.ODP[02]` | document the failure and resolution, troubleshoot, repair/restart the audit logging process, and report as incident if applicable | [X] |
| 03.03.05.a | 15 | `A.03.03.05.ODP[01]` | at least weekly | [X] |
| 03.03.07.b | 16 | `A.03.03.07.ODP[01]` | a granularity of one (1) second or smaller | [X] |
| 03.04.01.b | 17 | `A.03.04.01.ODP[01]` | at least every 12 months and after any significant incidents or significant changes occur | [X] |
| 03.04.02.a | 18 | `A.03.04.02.ODP[01]` | Apply the appropriate use of common security configurations available from the National Institute of Standards and Technology's National Checklist Program (NCP) website (https://ncp.nist.gov/repository) and prevent remote devices from simultaneously establishing non-remote connections with organizational systems and communicating via some other unauthorized connection to resources in external networks. Document any deviations from the published standard or source document. | [X] |
| 03.04.06.b | 19 | `A.03.04.06.ODP[01]` | Guidance: Where feasible, organizations should limit component functionality to a single function per component. Organizations should consider removing unused or unnecessary software and disabling unused or unnecessary physical and logical ports and protocols to prevent unauthorized connection of components, transfer of information, and tunneling. Organizations should employ network scanning tools, intrusion detection and prevention systems, and end-point protection technologies, such as firewalls and host-based intrusion detection systems, to identify and prevent the use of prohibited functions, protocols, ports, and services. Least functionality should also be achieved as part of the fundamental design and development of the system. | [X] |
| 03.04.06.c | 19 | `A.03.04.06.ODP[06]` | at least every 12 months, when any system functions, ports, protocols, or services changes are made, and after any significant incidents or significant changes to risks | [X] |
| 03.04.08.c | 20 | `A.03.04.08.ODP[01]` | at least quarterly | [X] |
| 03.04.10.b | 21 | `A.03.04.10.ODP[01]` | at least quarterly | [X] |
| 03.04.12.a | 22 | `A.03.04.12.ODP[01]` | a configuration that has no CUI or FCI stored on the system and prevents the processing, storing, and transmission of CUI and FCI, unless a specific exception is granted in writing by the Contracting Officer | [X] |
| 03.04.12.b | 22 | `A.03.04.12.ODP[02]` | examine the system for signs of physical tampering and take the appropriate actions, and then either purge and reimage all storage media or destroy the system | [X] |
| 03.05.01.b | 23 | `A.03.05.01.ODP[01]` | roles, authenticators, or credentials change (including modification of user privilege); when security categories of systems change; when the execution of privileged functions occurs; and after a session termination | [X] |
| 03.05.02 | 24 | `A.03.05.02.ODP[01]` | all devices for identification, where feasible for authentication, and document when not feasible | [X] |
| 03.05.05.c | 25 | `A.03.05.05.ODP[01]` | at least ten (10) years | [X] |
| 03.05.05.d | 25 | `A.03.05.05.ODP[02]` | privileged or non-privileged users; contractors, foreign nationals, and/or non-organizational users | [X] |
| 03.05.07.a | 26 | `A.03.05.07.ODP[01]` | at least quarterly | [X] |
| 03.05.07.f | 26 | `A.03.05.07.ODP[02]` | 1) Must have a minimum length of 16 characters.<br>2) Contains a string of characters that does not include the user's account name or full name. | [X] |
| 03.05.12.e.01 | 27 | `A.03.05.12.ODP[01]` | never for passwords where MFA is employed, at least every five (5) years for hard tokens and identification badges, and at least every three (3) years for all other authenticators | [X] |
| 03.05.12.e.02 | 27 | `A.03.05.12.ODP[02]` | after a relevant security incident or any evidence of compromise or loss | [X] |
| 03.06.02.b | 28 | `A.03.06.02.ODP[01]` | near real time or as soon as practicable upon discovery | [X] |
| 03.06.02.c | 28 | `A.03.06.02.ODP[02]` | all applicable personnel and entities as specified by the contract, and in accordance with any incident response plan notification procedures | [X] |
| 03.06.03 | 29 | `A.03.06.03.ODP[01]` | at least every 12 months | [X] |
| 03.06.04.a.01 | 30 | `A.03.06.04.ODP[01]` | ten (10) days for privileged users, thirty (30) days for all other roles | [X] |
| 03.06.04.a.03 | 30 | `A.03.06.04.ODP[02]` | at least every 12 months | [X] |
| 03.06.04.b.01 | 30 | `A.03.06.04.ODP[03]` | at least every 12 months | [X] |
| 03.06.04.b.02 | 30 | `A.03.06.04.ODP[04]` | significant, novel incidents, or significant changes to risks | [X] |
| 03.08.07.a | 31 | `A.03.08.07.ODP[01]` | any removable media not managed by or on behalf of the organization | [X] |
| 03.09.01.b | 32 | `A.03.09.01.ODP[01]` | an organizational policy requiring rescreening when there is a significant incident, or change in status, related to an individual | [X] |
| 03.09.02.a.01 | 33 | `A.03.09.02.ODP[01]` | four (4) hours | [X] |
| 03.10.01.c | 34 | `A.03.10.01.ODP[01]` | at least every 12 months, or when there are significant incidents or significant changes to risks | [X] |
| 03.10.02.b.01 | 35 | `A.03.10.02.ODP[01]` | at least every 45 days | [X] |
| 03.10.02.b.02 | 35 | `A.03.10.02.ODP[02]` | significant, novel incidents, or significant changes to risks | [X] |
| 03.10.06.b | 36 | `A.03.10.06.ODP[01]` | adequate security, comparable to organizational security requirements at the primary work site where practical, documented in policy, and covered by training | [X] |
| 03.11.01.b | 37 | `A.03.11.01.ODP[01]` | at least every 12 months, or when there are significant incidents or significant changes to risks | [X] |
| 03.11.02.a | 38 | `A.03.11.02.ODP[01]` | at least monthly, or when there are significant incidents or significant changes to risks | [X] |
| 03.11.02.b | 38 | `A.03.11.02.ODP[03]` | thirty (30) days from date of discovery for high-risk vulnerabilities (including both critical and high); 90 days from date of discovery for moderate-risk vulnerabilities; and 180 days from date of discovery for low-risk vulnerabilities | [X] |
| 03.11.02.c | 38 | `A.03.11.02.ODP[04]` | no more than 24 hours prior to running the scans | [X] |
| 03.12.01 | 39 | `A.03.12.01.ODP[01]` | at least every 12 months, or when there are significant incidents or significant changes to risks | [X] |
| 03.12.05.a | 40 | `A.03.12.05.ODP[01]` | requirements as described in the contract | [X] |
| 03.12.05.c | 40 | `A.03.12.05.ODP[02]` | at least every 12 months | [X] |
| 03.13.09 | 41 | `A.03.13.09.ODP[01]` | no longer than 15 minutes | [X] |
| 03.13.10 | 42 | `A.03.13.10.ODP[01]` | Guidance: At a minimum, establish a policy and procedure in line with the latest Cryptographic key management guidance | [X] |
| 03.13.11 | 43 | `A.03.13.11.ODP[01]` | FIPS Validated Cryptography (https://csrc.nist.gov/Projects/Cryptographic-Module-Validation-Program/Validated-Modules) | [X] |
| 03.13.12.a | 44 | `A.03.13.12.ODP[01]` | only as enumerated and justified in the System Security Plan before such remote activation occurs, and only when there are no other options, and the remote activation is operationally critical | [X] |
| 03.14.01.b | 45 | `A.03.14.01.ODP[01]` | thirty (30) days for high-risk flaws (including both critical and high), 90 days for moderate-risk flaws, and 180 days for low-risk flaws | [X] |
| 03.14.02.c.01 | 46 | `A.03.14.02.ODP[01]` | at least weekly | [X] |
| 03.15.01.b | 47 | `A.03.15.01.ODP[01]` | at least every 12 months, or when there are significant incidents or significant changes to risks | [X] |
| 03.15.02.b | 48 | `A.03.15.02.ODP[01]` | at least every 12 months, or when there are significant incidents or significant changes to risks | [X] |
| 03.15.03.d | 49 | `A.03.15.03.ODP[01]` | at least every 12 months, or when there are significant incidents or significant changes to risks | [X] |
| 03.16.01 | 50 | `A.03.16.01.ODP[01]` | Guidance: At a minimum, documentation that provides user and administrator guidance for the implementation and operation of controls. The level of detail required in such documentation should be based on the degree to which organizations depend on the capabilities, functions, or mechanisms to meet risk response expectations. Requirements can include mandated configuration settings that specify allowed functions, ports, protocols, and services. Acceptance criteria for systems, system components, and system services are defined in the same manner as the criteria for any organizational acquisition or procurement. | [X] |
| 03.16.03.a | 51 | `A.03.16.03.ODP[01]` | 1. For cloud service providers:<br>  (i) FedRAMP Authorized at the FedRAMP Moderate (or higher) baseline in accordance with the FedRAMP Marketplace; or<br>  (ii) meets security requirements established by the government equivalent to the FedRAMP Moderate (or higher) baseline.<br>2. All other external service providers must meet NIST SP 800-171 R2. | [X] |
| 03.17.01.b | 52 | `A.03.17.01.ODP[01]` | at least every 12 months, or when there are significant incidents or significant changes to risks | [X] |
| 03.17.03.b | 53 | `A.03.17.03.ODP[01]` | at a minimum, integrate Supply Chain Risk Management (SCRM) into acquisition/procurement policies, provide adequate SCRM resources, define the SCRM control baseline, establish processes to ensure suppliers disclose significant vulnerabilities and significant incidents | [X] |

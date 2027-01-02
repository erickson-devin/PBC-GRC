# Release notes

What changes for the people who run and use an installation, newest release first. This is not a list of every change:
it covers what behaves differently after an upgrade and what a person has to do or know. For the upgrade steps
themselves see [GO_LIVE_CHECKLIST.md](GO_LIVE_CHECKLIST.md) section 9, and for database changes
[ON_PREM_DATABASE.md](ON_PREM_DATABASE.md).

## 1.0.0

The first release numbered 1.0. It runs the same code as 0.7.0: nothing behaves differently, the database is not changed,
and there is nothing to do after upgrading except to check the version. Coming from 0.6.1 or older, everything listed
under 0.7.0 below applies. The upgrade steps are in "Upgrading from 0.7.0 to 1.0.0" in
[ON_PREM_DATABASE.md](ON_PREM_DATABASE.md).

## 0.7.0

### Do this after upgrading

- **Ask people who were removed from an organization before this release to clear the site data** for the application's
  address in their browser, if they still use that browser. From this release the application removes a removed
  member's cached copy by itself (see "Browser data of removed members"), but it cannot do so for a removal that
  happened earlier when the person had already signed out: the browser kept no record that the organization was stored
  on the server.
  **Warning:** clearing site data also erases every browser-only organization in that browser. A browser-only
  organization has no other copy. Export it first.
- **Check which organizations you meant to have suspended.** Before this release "Suspend Enclave" only set a mark in
  the administrator's own browser and stopped nobody. Those marks are not carried over: after the upgrade every
  organization is active until a platform administrator suspends it again.
- **Reload browser tabs that were open during the upgrade.** A tab left open can say that a page could not be loaded.
- **Check scripts that upload evidence or read API errors.** See "Evidence files" and "Errors and member changes".
  Scripts that add members through the API must send invitations instead.

### Organization suspension

- Suspension is enforced by the server. While an organization is suspended, its members are refused on every request
  for its data, reads and writes, including sessions that were already open. Scanner pushes with its service tokens are
  refused as well. The tokens are not revoked, so pushes work again after reactivation. Nothing is deleted.
- Members see a notice in place of the pages, and can still sign in and switch to another organization.
- Only a platform administrator can suspend or reactivate, and each change needs their two-step verification code. A
  platform administrator who has not set up two-step verification cannot do it.
- Platform administrators who are members of a suspended organization keep access to it.
- The administration console lists every organization on the server, including those the administrator has not joined.
  For those it shows the name, the number of active memberships and the status, and offers only Suspend or Reactivate.
  It lists at most 500 organizations and says so when there are more.
- Each change is written to the account events as "Organization suspended" or "Organization reactivated".
- **Rolling back to an older image stops enforcing a suspension**, because the older image ignores the new column. See
  "Upgrading from 0.6.1 to 0.7.0" in [ON_PREM_DATABASE.md](ON_PREM_DATABASE.md).

### Database changes

- The upgrade adds five tables, a few columns and one read-only policy.
- **It also updates existing rows once.** Copies of an evidence record on equivalent controls of other frameworks could show
  "Not recorded" in place of a SHA-256. At the first start each such copy takes the SHA-256 and size of its original. The
  originals and the files are not changed.

### SSP versions, SPRS submissions and report options

- An Owner, Admin or MSP Admin can save the SSP as a numbered version and approve it. A version keeps the SHA-256 of the
  document and the facts it was made from, such as the score and the section sign-offs. **It does not keep the document**:
  store the downloaded file yourself.
- For CMMC Level 2 programs the scores submitted to SPRS can be recorded with a date, a score and a short note. An entry is
  never edited; a wrong one is voided and stays in the list. PBC-GRC does not send anything to SPRS.
- The report options of the SSP export can be saved for a program, so that everyone starts from the same choice.
- The SSP can be downloaded as a Word file.

### Assignments

- An assignment can have a due date. A register can have a reviewer and a tool can have an owner. An assignment is a label
  for follow-up and grants no access.
- **Before going back to 0.6.1**, remove the register and tool assignments: they break its My Responsibilities screen.

### Provider responsibility matrix

- A provider's responsibility matrix (CSV) can be imported from the vendor register. It suggests Shared and Inherited labels
  for objectives. Nothing changes until a person accepts a suggestion, and a label never changes a status or a score.

### SSP import

- For CMMC, the AI comparison of an imported document now uses the same objectives as the objective checklist, with the
  same letters. Before, it used a shorter list (179 objectives at Level 2 where the checklist has 320), so some checklist
  objectives were never compared and letters could differ. A Level 2 import now asks the model more questions and takes
  longer: about 19% on our test document, more for a document that touches many controls. Imports already analysed keep
  their objectives and the caption that says the letters can differ; upload the document again to compare it with the
  checklist's. `SSP_AI_GAP_OBJECTIVES=registry` brings the shorter list back.
- A document that takes too long to map to controls is stopped after one minute and its import fails with "Mapping the
  document to controls took too long and was stopped." The rest of the application keeps working meanwhile. Before, a
  document with unusual lines could make the server stop answering everyone, also after a restart.
- An import that is interrupted by a server restart is started again at most twice. After that it fails with "The
  import was interrupted more than once and was stopped. Upload the document again."
- A Word document that unpacks to more than 200 MB is refused as too large before it is read.
- A suggestion that someone else rejected or changed while a commit was running is no longer written to the control. The
  commit result says how many were skipped. Saving a decision on a suggestion that changed meanwhile answers 409
  (`suggestion_changed`) and shows its current state. The same holds for accepting a provider responsibility suggestion
  that someone else has just rejected.
- An import closes only when no suggestion in it still needs a decision. A decision that arrives after the import closed
  is refused (409) instead of being left in a closed import. Two reviewers who edit the same suggestion no longer
  overwrite each other: the second save is refused and shows the first.
- A document whose reading needs more than about 1.5 GB of memory is stopped and refused as too large. Before, a small
  PDF could make the document reader use several gigabytes.

### Sign-in, invitations and first-time setup

- **Changing the email address of an invitation creates a new link.** The link sent to the old address stops working.
  The new link is copied when the change is saved, and Copy Link gives it again. Changing only the role keeps the link.
- Wrong passwords and codes entered at the same moment all count toward the lockout, and an attempt made while an
  account is locked no longer shortens or clears the lock.
- The invitation links shown at the end of the setup wizard have the same form as every other invitation link. Links
  from an earlier setup keep working.
- **Set `SETUP_TOKEN` before the first start of a new installation.** The setup wizard then asks for it, so nobody else
  who reaches a fresh installation can complete the setup. `offline-load.sh` generates it (read it with
  `grep '^SETUP_TOKEN=' .env`). The server log warns at startup while setup is open without a token.
- `offline-load.sh` can be run again after an interrupted first run: the secrets are written before `.env` gets its
  name, so a half-finished run leaves no `.env` without them.
- Requests that sign in, sign out, register or complete the setup are refused (403 `csrf_rejected`) when the browser
  names another site as their origin, also over plain HTTP where browsers send less information. **A reverse proxy in
  front of a plain-HTTP installation must pass the original `Host` header, including a port other than 80**, or these
  requests are refused. HTTPS installations with the sample nginx configuration need no change.
- The API accepts JSON only: form-encoded request bodies are no longer read. Bodies sent to the sign-in, setup and
  invitation addresses are limited to 100 kB (413 above that). Every other request body is read only after the caller
  is signed in: a request without a valid session is answered 401 whatever its body contains.
- A correct password or code no longer clears a lock that was set while the request was on its way: the answer is the
  same as for any locked account. This includes confirming a new authenticator app.
- Changing an invitation's email to an address that already has an open invitation withdraws that other invitation,
  as inviting the address again does. One address never has two working links.

### Deployment

- The app container has a memory ceiling of 3 GB (`mem_limit` in `docker-compose.yml`). Docker stops and restarts the
  container when it is exceeded. Set `APP_MEMORY_LIMIT` in `.env` to change it.

### Evidence files

- An evidence record takes its file once. Uploading a different file to the same record is refused (409): add the new file
  as a new evidence record. Sending the same file again is accepted.
- Evidence written by the vulnerability snapshot cannot be replaced by an upload.
- "Check file now" asks the server to compare a stored file with the SHA-256 recorded at upload. Every role can use it.
- The server no longer returns the storage path of an evidence file.

### Errors and member changes

- A control can no longer end up as Met when an objective is changed to not met at the same moment.
- Two member changes made at the same moment can no longer leave an organization without an Owner.
- An Owner whose account is disabled or dormant no longer counts as the organization's remaining Owner: the last Owner
  who can sign in cannot be removed or demoted. If every Owner is disabled or dormant, have a platform administrator
  enable one again, or ask an MSP Admin of that organization to make another member a Tenant Owner.
- When a platform administrator disables an account, the console now says how many organizations are left with no Tenant
  Owner who can sign in. The account is disabled either way. The daily check for dormant accounts writes the same
  number to the server log.
- A member change is decided on the role the person holds when it is written. Someone whose role was lowered or removed
  a moment earlier is refused (403).
- Creating, sending again, extending, changing and revoking an invitation are decided the same way: on the role the person
  holds when the invitation is written, not the role held when the request arrived.
- New members join only by accepting an invitation. A request that adds an account directly by its id is refused (403
  `invitation_required`). Changing the role of an existing member works as before.
- An Owner or MSP Admin can restore a dormant account only if the person was already a member when the account went
  dormant. Otherwise a platform administrator restores it.
- Changing a member's role no longer changes the email and name stored for that member. A request that sends different
  ones changes the role only.
- When the database cannot say whether a person belongs to an organization, the request is refused with 503 and can be tried
  again.
- Requests that fail before they are processed are answered with JSON and a fixed message. Nothing from the request is
  written to the log.

### Browser data of removed members

- When a person is removed from an organization that is stored on the server, or their access end date passes, the
  copy of that organization's data cached in their browser is removed the next time the application gets a complete
  answer from the server for their account, normally at their next sign-in. This includes the cached assessment data
  of all programs, asset lists, the audit trail kept in that browser for that organization, the evidence files kept in
  that browser, and what a failed "Move to server" left behind (answers, notes and asset lists).
- **Evidence files marked "Only in this browser" are deleted too, and they have no other copy.** They are files whose
  upload to the server did not finish. Upload them before a person's access ends or is removed.
- The audit trail and those files do not come back if the person is added again later.
- Organizations that exist only in a browser are never removed this way.
- A browser-only organization from old browser data that still carries the first-run placeholder id is no longer mistaken
  for an unfinished draft. Before, the first sync with the server, or a sign-in with another email domain, dropped it
  and the next page load deleted its implementation notes.
- Two browser-only organizations with the same email domain, or with names that differ only in a legal suffix such as
  LLC or Inc., are no longer merged into one entry. Before, one of them left the list and the next page load deleted
  its implementation notes. Only an unfinished first-run draft is merged away now.
- **Signing out no longer loses a browser-only organization.** In earlier releases signing out, or a session ended by
  the server, took such an organization out of the list, and the next page load deleted its implementation notes. It
  is now kept in that browser, hidden while nobody is signed in, and shown again with the same role when the same
  account signs in. Another account on that browser does not see it. Notes lost this way before the upgrade do not
  come back.
- **Organizations left in a browser can be recovered by a platform administrator.** The platform console lists, for the
  browser it is opened in, organizations kept at sign-out that nobody can open (the account is gone, or none was
  stored) and data that an earlier release left behind at sign-out. Each is shown by a short reference, the date last
  saved and the number of evidence files, never by name. The administrator can take one over as a browser-only
  organization or remove it from that browser, and either is written to the audit trail. The server must be reachable,
  because it confirms the administrator and rules out data of organizations it holds. Data of an organization from a
  server that was since reinstalled can appear in this list. **Do not discard an "orphan" asset list of an organization
  you may want to recover.** Data cannot be re-attached under a name that an organization in the list already has.
- The notice for asset lists left by an earlier move shows each list by a short reference, and no longer by the id it
  was stored under: that id is built from an organization's name. New audit entries for a claim or a discard carry the
  same reference. It is the reference the platform console shows for the same organization.
- On a browser shared by several accounts, the copy stays while another account on that browser still belongs to the
  organization.
- **Before you restore or replace the server's database**, have every user upload their "Only in this browser" files.
  A server that correctly answers that a person belongs to no organization causes that person's browser to remove
  everything it kept for the organizations it knew.

### Audit trail and document exports

- Every download or print of a generated document (the SSP, POA&M, control matrix, SPRS record, compliance package,
  backups, registers, policies, STIG files, the audit trail export and the handover package) is recorded in the audit
  trail with the kind of document, its format and the program. Downloads of uploaded evidence files, copied text and
  printing from the browser's own menu are not recorded.
- The audit trail is kept in the browser that made the entries. It is tamper-evident: a changed or removed entry breaks
  the chain and "Verify Chain" reports it. It is not immutable: clearing the browser's data deletes it, and another
  browser does not see it. The page and the sidebar now say "Audit Trail" and state this.
- An export from a program stored on the server is now also written to that program's history, where every member can
  see it: the kind of document, the format and who exported. Archived programs are included, and the all-programs
  handover package adds one entry to each program. The entry is reported by the browser that made the export, so a
  missing entry does not prove that nothing was exported.
- Two entries written at the same moment could previously lose one of them without any error. Entries are now written
  one after another.

### Control matrix export

- The CSV has three renamed or new columns: "Record Last Updated", "Evidence Files (count)" and "POA&M Scheduled
  Completion". A spreadsheet or script that reads the file by column name or position needs to be checked.

### Removing an organization and handover packages

- "Sanitize & Destroy" is now "Remove from This Browser". It is offered only for an organization that exists only in
  the browser. For an organization stored on the server the console explains that its database records and evidence
  files stay until the operator of the server removes them there.
- **Certificates of Destruction issued by earlier versions for an organization stored on the server did not remove any
  server data.** Only the browser's copy was removed. Do not rely on such a certificate as proof that the server's
  records are gone.
- The integrity checksum of a handover package is now computed over exactly the content that is written to the file. A
  package exported by an earlier version can fail a check that recomputes the checksum from the file. Export it again
  if you need one that verifies.

### Legal documents

- The wording of the Privacy Policy and the Terms of Service was corrected to describe an installation you run
  yourself: what is stored where, that you hold the data and Pitch Black Cyber cannot delete it at the end of a
  contract, and what the security statements cover. The dates were not changed: the application still shows
  "Effective Sept 2026", and the copies in the docs folder still say "Last Updated: September 1, 2026".

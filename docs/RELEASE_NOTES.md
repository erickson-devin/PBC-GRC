# Release notes

What changes for the people who run and use an installation, newest release first. This is not a list of every change:
it covers what behaves differently after an upgrade and what a person has to do or know. For the upgrade steps
themselves see [GO_LIVE_CHECKLIST.md](GO_LIVE_CHECKLIST.md) section 9, and for database changes
[ON_PREM_DATABASE.md](ON_PREM_DATABASE.md).

## 0.6.2 (not yet released)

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
- **Rolling back to an older image stops enforcing a suspension**, because the older image ignores the new column. The
  upgrade adds one column and one read-only database policy and changes no existing rows.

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
  contract, and what the security statements cover. The "Last Updated" date shown in both documents was not changed.

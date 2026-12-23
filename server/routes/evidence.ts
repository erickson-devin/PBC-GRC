import express, { Router, Request, Response, NextFunction } from 'express';
import type pg from 'pg';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { queryWithProgram, type ProgramScope } from '../db';
import { requireWriteRole } from '../middleware/roleGuard';
import { getEquivalentControlIds } from '../../src/data/frameworks/controlMappings';
import { ensureControlInFrameworkPolicy } from '../middleware/frameworkGuard';
import { VM_SNAPSHOT_ACTOR } from '../vm/snapshot';
import { localStorageRoot, resolveWithin, resolveTenantLocalPath } from '../evidence/storage';
import { isPlatformAdminUser } from '../auth/platformAdmin';
import { evidenceHashMismatch, inheritedCopyId, inheritedCopyPrefix, isInheritedEvidenceCopy, recordedSha256, type EvidenceFileCheckResult } from '../../src/data/evidenceRecordView';
import { recordProgramInventoryEvent } from '../inventory/programInventoryStore';
import { createRateLimiter } from '../middleware/rateLimit';
import type { InventoryActor } from '../inventory/events';

const router = Router();

// Evidence is controlled data: never let a browser or proxy cache a response (set before send, so sendFile keeps it).
router.use((_req: Request, res: Response, next: NextFunction): void => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

// "Check file now" (#387) sits before the write guard: every role that can open a file may check it. It changes no evidence; it reads the
// whole file and adds one history row, so it is limited per user.
const checkLimiter = createRateLimiter({ windowMs: 60_000, max: 30, key: (req) => `${req.tenantId ?? ''}:${req.user?.uid ?? req.ip ?? 'unknown'}` });
router.post('/:evidenceId/check', checkLimiter, checkEvidenceFile);

// Read-only roles (ASSESSOR, VIEWER) may GET but never POST / PUT / DELETE (uploads included); the file check above is the one exception.
router.use(requireWriteRole);

// Storage: local disk only (server/index.ts refuses any other STORAGE_PROVIDER at startup).
// The `storageProvider` / `provider` response fields stay (always 'local') so existing clients keep working.
const storageProvider = 'local' as const;
// The root and the path guards come from server/evidence/storage.ts (read per call), the one storage root for the whole server.

// Ensure the local evidence directory exists
try {
  fs.mkdirSync(localStorageRoot(), { recursive: true });
  console.log(`[Evidence Storage] Local Enclave Storage active at: ${localStorageRoot()}`);
} catch (err: unknown) {
  console.warn(`[Evidence Storage] Local storage directory setup notice (code ${errorCode(err)})`);
}

/** The pg SQLSTATE / fs error code of a thrown value, for logging (never its message: that can carry paths or row values). */
function errorCode(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : 'unknown';
}

/** The tenant and program of the request (set by authMiddleware and the programContext middleware that is mounted before this router). */
const scopeOf = (req: Request): ProgramScope => ({ tenantId: req.tenantId!, programId: req.programId! });

const actorOf = (req: Request): InventoryActor => ({
  actor: req.user?.name || req.user?.email || req.user?.uid || 'Compliance Assessor',
  userId: req.user?.uid ?? null,
});

const CONTROL_ID_PATTERN = /^[A-Za-z0-9._-]+$/;
const EVIDENCE_ID_PATTERN = /^[A-Za-z0-9_-]+$/;

// #402: gcs_path is the server's absolute disk path: it never leaves the server
function mapRowToEvidence(row: pg.QueryResultRow) {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    controlId: row.control_id,
    name: row.file_name,
    fileSize: typeof row.file_size === 'number' ? row.file_size : parseInt(row.file_size, 10) || 0,
    mimeType: row.mime_type || 'application/octet-stream',
    fileHash: row.file_hash,
    syncStatus: row.sync_status || 'local_storage',
    description: row.description || '',
    uploadedBy: row.uploaded_by || '',
    uploadedAt: row.uploaded_at || new Date().toISOString(),
  };
}

/**
 * GET /api/v1/evidence/config/storage-info
 * Returns storage provider status, path, and air-gapped configuration.
 */
router.get('/config/storage-info', async (req: Request, res: Response): Promise<void> => {
  // #325: the host directory is shown to platform administrators only
  const admin = await isPlatformAdminUser(req.user);
  res.json({
    provider: storageProvider,
    ...(admin ? { localStoragePath: localStorageRoot() } : {}),
    isAirGapped: true,
    status: 'ACTIVE',
  });
});

/**
 * POST /api/v1/evidence/upload-url
 * Generates an upload URL for evidence artifacts:
 * Generates a relative local upload endpoint (/upload-local/:id).
 * Saves initial metadata to evidence table.
 */
router.post('/upload-url', async (req: Request, res: Response): Promise<void> => {
  const tenantId = req.tenantId!;
  const {
    controlId,
    fileName,
    fileSize,
    mimeType,
    fileHash, // SHA-256 cryptographic hash computed on client or pipeline
    description,
  } = req.body;

  if (!controlId || !fileName || !fileHash) {
    res.status(400).json({
      error: 'Missing required parameters: controlId, fileName, and fileHash (SHA-256) are required',
    });
    return;
  }

  if (typeof controlId !== 'string' || !CONTROL_ID_PATTERN.test(controlId) || controlId === '.' || controlId === '..') {
    res.status(400).json({
      error: 'Invalid controlId: only letters, digits, dots, underscores and hyphens are allowed',
    });
    return;
  }

  if (typeof fileName !== 'string' || typeof fileHash !== 'string') {
    res.status(400).json({ error: 'Invalid fileName or fileHash: expected strings' });
    return;
  }

  // Framework segregation: evidence can only be attached to a control inside this tenant's assessment program
  if (!(await ensureControlInFrameworkPolicy(req, res, controlId))) return;

  const evidenceId = `ev_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const cleanFileName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
  const objectPath = `tenants/${tenantId}/controls/${controlId}/${evidenceId}_${cleanFileName}`;
  const effectiveMime = mimeType || 'application/octet-stream';
  const effectiveSize = fileSize || 0;
  const effectiveUser = req.user?.name || req.user?.email || 'Compliance Assessor';

  // On-premises enclave: upload to the local Express handler
  const safeLocalPath = resolveWithin(localStorageRoot(), objectPath);
  if (!safeLocalPath) {
    res.status(400).json({ error: 'Invalid evidence path: resolved location is outside the evidence store' });
    return;
  }
  const signedUploadUrl = `/api/v1/evidence/upload-local/${evidenceId}`;
  const storedStoragePath = safeLocalPath;
  const initialSyncStatus = 'local_storage';

  try {
    // Save record to evidence_metadata guarded by RLS tenant context
    const insertQuery = `
      INSERT INTO evidence_metadata (
        id, tenant_id, control_id, file_name, file_size, mime_type,
        gcs_path, file_hash, sync_status, description, uploaded_by, uploaded_at, program_id
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW(), $12
      )
      RETURNING *;
    `;

    const scope = scopeOf(req);
    const result = await queryWithProgram(scope, insertQuery, [
      evidenceId,
      tenantId,
      controlId,
      fileName,
      effectiveSize,
      effectiveMime,
      storedStoragePath,
      fileHash,
      initialSyncStatus,
      description || `Audit Evidence for ${controlId}`,
      effectiveUser,
      scope.programId,
    ]);

    const savedRecord = mapRowToEvidence(result.rows[0]);

    // Cross-Framework Evidence Inheritance:
    try {
      const mappedControlIds = getEquivalentControlIds(controlId);
      for (const mappedId of mappedControlIds) {
        const inhId = inheritedCopyId(evidenceId, mappedId);
        const inhDesc = `[Inherited from ${controlId}] ${description || `Audit Evidence for ${controlId}`}`;
        const inhInsert = `
          INSERT INTO evidence_metadata (
            id, tenant_id, control_id, file_name, file_size, mime_type,
            gcs_path, file_hash, sync_status, description, uploaded_by, uploaded_at, program_id
          ) VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8, 'inherited', $9, $10, NOW(), $11
          )
          ON CONFLICT (id) DO NOTHING;
        `;
        await queryWithProgram(scope, inhInsert, [
          inhId,
          tenantId,
          mappedId,
          fileName,
          effectiveSize,
          effectiveMime,
          storedStoragePath,
          fileHash,
          inhDesc,
          effectiveUser,
          scope.programId,
        ]);
      }
    } catch (inhErr: unknown) {
      console.warn(`[Evidence API] Cross-framework inheritance notice (code ${errorCode(inhErr)})`);
    }

    res.status(201).json({
      message: 'Evidence record created for local enclave storage',
      uploadUrl: signedUploadUrl,
      storageProvider,
      evidenceId,
      evidence: savedRecord,
      inheritedTo: getEquivalentControlIds(controlId),
    });
  } catch (dbErr: unknown) {
    // Fixed message plus the SQLSTATE only: a raw error can carry row values (CUI)
    console.error(`[Evidence API] Failed to store evidence metadata (code ${errorCode(dbErr)})`);
    res.status(500).json({
      error: 'Failed to record evidence in database',
    });
  }
});

/**
 * PUT /api/v1/evidence/upload-local/:evidenceId
 * Handles direct binary uploads for On-Premises and Air-Gapped Enclaves.
 * Persists raw file to LOCAL_STORAGE_PATH, computes SHA-256 hash, and verifies integrity.
 * A record takes its file once (#436): different bytes for a record that has its file, or any bytes for a record the
 * vulnerability snapshot wrote, are refused. The same bytes again are a retry whose first answer was lost, and pass.
 */
const handleLocalBinaryUpload = async (req: Request, res: Response): Promise<void> => {
  const tenantId = req.tenantId!;
  const evidenceId = String(req.params.evidenceId);

  if (!EVIDENCE_ID_PATTERN.test(evidenceId)) {
    res.status(400).json({ error: 'Invalid evidence ID' });
    return;
  }

  try {
    const result = await queryWithProgram(
      scopeOf(req),
      'SELECT * FROM evidence_metadata WHERE id = $1 AND tenant_id = $2 AND (program_id = $3 OR program_id IS NULL)',
      [evidenceId, tenantId, req.programId!]
    );

    if (result.rows.length === 0) {
      res.status(404).json({ error: `Evidence record ${evidenceId} not found` });
      return;
    }

    const record = result.rows[0];
    if (record.uploaded_by === VM_SNAPSHOT_ACTOR) {
      res.status(409).json({
        error: 'This evidence is generated by the vulnerability snapshot and cannot be replaced',
        code: 'evidence_system_managed',
      });
      return;
    }
    const buffer = req.body as Buffer;

    if (!buffer || buffer.length === 0) {
      res.status(400).json({ error: 'No binary data received in request body' });
      return;
    }

    // Calculate SHA-256 integrity hash from the buffer
    const computedHash = crypto.createHash('sha256').update(buffer).digest('hex');
    // #398: both sides computed a real SHA-256 and they differ (read before the UPDATE replaces the client's value)
    const hashesDiffer = evidenceHashMismatch(record.file_hash, computedHash);

    // Determine target local file destination
    let targetFilePath = resolveTenantLocalPath(tenantId, record.gcs_path);
    if (!targetFilePath) {
      const cleanFileName = (record.file_name || 'evidence.bin').replace(/[^a-zA-Z0-9._-]/g, '_');
      if (!CONTROL_ID_PATTERN.test(String(record.control_id))) {
        res.status(400).json({ error: 'Evidence record has an invalid control ID' });
        return;
      }
      targetFilePath = resolveWithin(
        localStorageRoot(),
        `tenants/${tenantId}/controls/${record.control_id}/${evidenceId}_${cleanFileName}`
      );
    }
    if (!targetFilePath) {
      res.status(400).json({ error: 'Evidence storage path is outside the evidence store' });
      return;
    }

    // Nothing is awaited between this check and the rename below, so two uploads cannot both pass it
    if (fs.existsSync(targetFilePath)) {
      const storedHash = crypto.createHash('sha256').update(fs.readFileSync(targetFilePath)).digest('hex');
      if (storedHash !== computedHash) {
        res.status(409).json({
          error: 'This evidence record already has its file. Upload the new file as a new evidence record.',
          code: 'evidence_already_uploaded',
        });
        return;
      }
    } else {
      const targetDir = path.dirname(targetFilePath);
      fs.mkdirSync(targetDir, { recursive: true });
      // Written beside the target and renamed, so a write that fails part-way leaves no file that would block the retry
      const partPath = `${targetFilePath}.${crypto.randomBytes(6).toString('hex')}.part`;
      try {
        fs.writeFileSync(partPath, buffer);
        fs.renameSync(partPath, targetFilePath);
      } finally {
        fs.rmSync(partPath, { force: true });
      }
    }

    // Verify hash match with metadata
    const hashMatch = !record.file_hash || record.file_hash.toLowerCase() === computedHash.toLowerCase();

    // Update metadata record with verified file size, verified hash, and local_storage status
    await queryWithProgram(
      scopeOf(req),
      'UPDATE evidence_metadata SET file_size = $1, file_hash = $2, gcs_path = $3, sync_status = $4 WHERE id = $5 AND tenant_id = $6 AND (program_id = $7 OR program_id IS NULL)',
      [buffer.length, computedHash, targetFilePath, 'local_storage', evidenceId, tenantId, req.programId!]
    );

    // The cross-framework copies were made with the browser's size and hash: they get the verified ones (their status and path stay)
    if (!isInheritedEvidenceCopy(evidenceId)) {
      await queryWithProgram(
        scopeOf(req),
        'UPDATE evidence_metadata SET file_size = $1, file_hash = $2 WHERE tenant_id = $3 AND starts_with(id, $4::text) AND (program_id = $5 OR program_id IS NULL)',
        [buffer.length, computedHash, tenantId, inheritedCopyPrefix(evidenceId), req.programId!]
      );
    }

    // The control id and the fact only: no file name, evidence id or hash. The file is already saved, so a failed event does not fail the upload.
    if (hashesDiffer) {
      await recordProgramInventoryEvent(scopeOf(req), 'evidence_hash_mismatch', String(record.control_id), actorOf(req), {}).catch(() => undefined);
    }

    res.status(200).json({
      success: true,
      message: 'Evidence successfully saved to local enclave disk',
      evidenceId,
      fileSize: buffer.length,
      fileHash: computedHash,
      hashVerified: hashMatch,
    });
  } catch (err: unknown) {
    // The fs error message carries the target path (with the file name): log the code only
    console.error(`[Local Evidence Upload Error] code ${errorCode(err)}`);
    res.status(500).json({
      error: 'Failed to write evidence to local disk',
    });
  }
};

router.put('/upload-local/:evidenceId', express.raw({ type: () => true, limit: '100mb' }), handleLocalBinaryUpload);
router.post('/upload-local/:evidenceId', express.raw({ type: () => true, limit: '100mb' }), handleLocalBinaryUpload);

/**
 * GET /api/v1/evidence/:evidenceId/file
 * Downloads or previews evidence file from local disk or redirects.
 */
router.get('/:evidenceId/file', async (req: Request, res: Response): Promise<void> => {
  const tenantId = req.tenantId!;
  const { evidenceId } = req.params;

  try {
    const result = await queryWithProgram(
      scopeOf(req),
      'SELECT * FROM evidence_metadata WHERE id = $1 AND tenant_id = $2 AND (program_id = $3 OR program_id IS NULL)',
      [evidenceId, tenantId, req.programId!]
    );

    if (result.rows.length === 0) {
      res.status(404).json({ error: 'Evidence not found' });
      return;
    }

    const record = result.rows[0];
    const filePath = resolveTenantLocalPath(tenantId, record.gcs_path);

    if (filePath && fs.existsSync(filePath)) {
      const safeDownloadName = String(record.file_name || 'evidence').replace(/[^a-zA-Z0-9._-]/g, '_');
      res.setHeader('Content-Type', record.mime_type || 'application/octet-stream');
      // attachment + a sandboxing CSP: a stored HTML/SVG file must never run in the app's origin (the SPA rebuilds the blob with a safe type)
      res.setHeader('Content-Disposition', `attachment; filename="${safeDownloadName}"`);
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.sendFile(filePath);
      return;
    }

    res.status(404).json({ error: 'File not found on local storage path' });
  } catch (err: unknown) {
    res.status(500).json({ error: 'Failed to read evidence file' });
  }
});

/** The evidence row of the request's tenant and program, or null. */
async function findEvidence(req: Request): Promise<pg.QueryResultRow | null> {
  const result = await queryWithProgram(
    scopeOf(req),
    'SELECT * FROM evidence_metadata WHERE id = $1 AND tenant_id = $2 AND (program_id = $3 OR program_id IS NULL)',
    [String(req.params.evidenceId), req.tenantId!, req.programId!]
  );
  return result.rows[0] ?? null;
}

/** Hashes the stored file and compares it with the recorded SHA-256. */
async function compareStoredFile(tenantId: string, record: pg.QueryResultRow): Promise<{ result: EvidenceFileCheckResult; currentHash: string | null }> {
  const filePath = resolveTenantLocalPath(tenantId, record.gcs_path);
  if (!filePath || !fs.existsSync(filePath)) return { result: 'missing', currentHash: null };
  const currentHash = crypto.createHash('sha256').update(await fs.promises.readFile(filePath)).digest('hex');
  const recorded = recordedSha256(record.file_hash);
  if (recorded === null) return { result: 'no_hash', currentHash };
  return { result: recorded.toLowerCase() === currentHash ? 'match' : 'mismatch', currentHash };
}

/**
 * GET /api/v1/evidence/:evidenceId/verify-integrity
 * Recalculates the SHA-256 hash from local disk and validates against recorded hash.
 */
router.get('/:evidenceId/verify-integrity', async (req: Request, res: Response): Promise<void> => {
  const { evidenceId } = req.params;

  try {
    const record = await findEvidence(req);
    if (!record) {
      res.status(404).json({ error: 'Evidence record not found' });
      return;
    }

    const { result, currentHash } = await compareStoredFile(req.tenantId!, record);
    if (result === 'missing') {
      res.status(404).json({ error: 'Local file does not exist on disk for verification' });
      return;
    }
    const isMatch = result === 'match';

    res.json({
      evidenceId,
      fileName: record.file_name,
      storedHash: record.file_hash,
      currentHash,
      verified: isMatch,
      status: isMatch ? 'INTEGRITY_VERIFIED' : 'INTEGRITY_MISMATCH',
      verifiedAt: new Date().toISOString(),
    });
  } catch (err: unknown) {
    res.status(500).json({ error: 'Failed to verify evidence integrity' });
  }
});

/**
 * POST /api/v1/evidence/:evidenceId/check (every role; registered above the write guard)
 * A person asked to check one file (#387). 200 { result: match | mismatch | missing | no_hash, checkedAt }; no name, path or hash. The check goes to
 * the program history with the control id and the result only. 404 unknown record, 409 program_archived (programContext), 429 too many checks.
 */
async function checkEvidenceFile(req: Request, res: Response): Promise<void> {
  try {
    const record = await findEvidence(req);
    if (!record) {
      res.status(404).json({ error: 'Evidence record not found' });
      return;
    }
    const { result } = await compareStoredFile(req.tenantId!, record);
    const checkedAt = new Date().toISOString();
    // The answer stands even when the history row could not be written: only that fact is logged
    await recordProgramInventoryEvent(scopeOf(req), 'evidence_file_checked', String(record.control_id), actorOf(req), { result }).catch((histErr: unknown) =>
      console.warn(`[Evidence API] A file check was not added to the program history (code ${errorCode(histErr)})`)
    );
    res.json({ result, checkedAt });
  } catch (err: unknown) {
    console.error(`[Evidence API] Error checking an evidence file (code ${errorCode(err)})`);
    res.status(500).json({ error: 'Failed to check the evidence file' });
  }
}

/**
 * GET /api/v1/evidence
 * Retrieves all evidence artifacts of the active program.
 */
router.get('/', async (req: Request, res: Response): Promise<void> => {
  const tenantId = req.tenantId!;
  const { control_id } = req.query;

  try {
    const result = await queryWithProgram(
      scopeOf(req),
      'SELECT * FROM evidence_metadata WHERE tenant_id = $1 AND (program_id = $2 OR program_id IS NULL) ORDER BY uploaded_at DESC',
      [tenantId, req.programId!]
    );

    let evidenceList = result.rows.map(mapRowToEvidence);

    if (control_id) {
      const targetId = control_id.toString().trim().toUpperCase();
      const mappedIds = new Set([targetId, ...getEquivalentControlIds(targetId).map(id => id.toUpperCase())]);
      evidenceList = evidenceList.filter(e => mappedIds.has(e.controlId.toUpperCase()));
    }

    res.json({
      tenantId,
      totalCount: evidenceList.length,
      evidence: evidenceList,
      storageProvider,
    });
  } catch (err: unknown) {
    console.error(`[Evidence API] Error fetching evidence (code ${errorCode(err)})`);
    res.status(500).json({
      error: 'Failed to fetch evidence records',
    });
  }
});

/**
 * GET /api/v1/evidence/:evidenceId
 */
router.get('/:evidenceId', async (req: Request, res: Response): Promise<void> => {
  const tenantId = req.tenantId!;
  const { evidenceId } = req.params;

  try {
    const result = await queryWithProgram(
      scopeOf(req),
      'SELECT * FROM evidence_metadata WHERE id = $1 AND tenant_id = $2 AND (program_id = $3 OR program_id IS NULL)',
      [evidenceId, tenantId, req.programId!]
    );

    if (result.rows.length === 0) {
      res.status(404).json({
        error: `Evidence artifact '${evidenceId}' not found`,
        tenantId,
      });
      return;
    }

    res.json(mapRowToEvidence(result.rows[0]));
  } catch (err: unknown) {
    console.error(`[Evidence API] Error fetching an evidence record (code ${errorCode(err)})`);
    res.status(500).json({
      error: 'Failed to fetch evidence record',
    });
  }
});

const EVIDENCE_DELETE = `
  DELETE FROM evidence_metadata
  WHERE tenant_id = $1 AND (id = $2 OR starts_with(id, $3::text)) AND (program_id = $4 OR program_id IS NULL)
  RETURNING id, gcs_path;
`;

/**
 * DELETE /api/v1/evidence/:evidenceId
 * Deletes an evidence record of the active program. A base record goes with its cross-framework copies (every id that starts with inheritedCopyPrefix(<id>));
 * an inherited copy goes alone. The file is unlinked only when no remaining row of the program points at the same path
 * (VM snapshot rows share files). Objective links are left alone. VM snapshot evidence is system managed: 409.
 * 400 invalid id, 404 unknown id (or another program), 403 read-only role / 409 archived program come from the middleware.
 * The log line carries ids and counts only: never a file name or path.
 */
router.delete('/:evidenceId', async (req: Request, res: Response): Promise<void> => {
  const tenantId = req.tenantId!;
  const evidenceId = String(req.params.evidenceId);

  if (!EVIDENCE_ID_PATTERN.test(evidenceId)) {
    res.status(400).json({ error: 'Invalid evidence ID' });
    return;
  }

  try {
    const found = await queryWithProgram(
      scopeOf(req),
      'SELECT * FROM evidence_metadata WHERE id = $1 AND tenant_id = $2 AND (program_id = $3 OR program_id IS NULL)',
      [evidenceId, tenantId, req.programId!]
    );
    if (found.rows.length === 0) {
      res.status(404).json({ error: 'Evidence not found' });
      return;
    }
    if (found.rows[0].uploaded_by === VM_SNAPSHOT_ACTOR) {
      res.status(409).json({
        error: 'This evidence is generated by the vulnerability snapshot and cannot be deleted',
        code: 'evidence_system_managed',
      });
      return;
    }

    const deleted = await queryWithProgram(
      scopeOf(req),
      EVIDENCE_DELETE,
      [tenantId, evidenceId, isInheritedEvidenceCopy(evidenceId) ? null : inheritedCopyPrefix(evidenceId), req.programId!]
    );
    const removedIds: string[] = deleted.rows.map((r) => String(r.id));
    const paths = [...new Set(deleted.rows.map((r) => r.gcs_path).filter((p): p is string => typeof p === 'string' && p !== ''))];

    let fileRemoved = false;
    if (paths.length > 0) {
      const remaining = await queryWithProgram(
        scopeOf(req),
        'SELECT * FROM evidence_metadata WHERE tenant_id = $1 AND (program_id = $2 OR program_id IS NULL) ORDER BY uploaded_at DESC',
        [tenantId, req.programId!]
      );
      const stillUsed = new Set(remaining.rows.map((r) => r.gcs_path));
      for (const storedPath of paths) {
        if (stillUsed.has(storedPath)) continue;
        const filePath = resolveTenantLocalPath(tenantId, storedPath);
        if (!filePath) continue;
        try {
          await fs.promises.unlink(filePath);
          fileRemoved = true;
        } catch (fsErr: unknown) {
          const code = (fsErr as NodeJS.ErrnoException)?.code;
          // A missing file is already gone; any other failure is logged by errno code only (Node fs errors embed the path)
          if (code !== 'ENOENT') console.warn(`[Evidence API] Could not remove an evidence file (${code ?? 'unknown'})`);
        }
      }
    }

    console.info(`[Evidence API] ${req.user?.uid} deleted evidence ${evidenceId} (${removedIds.length} rows, file removed: ${fileRemoved ? 'yes' : 'no'}) in ${tenantId}`);
    res.status(200).json({ deleted: true, evidenceId, removedIds, fileRemoved });
  } catch (err: unknown) {
    console.error(`[Evidence API] Error deleting an evidence record (code ${errorCode(err)})`);
    res.status(500).json({ error: 'Failed to delete the evidence record' });
  }
});

export default router;

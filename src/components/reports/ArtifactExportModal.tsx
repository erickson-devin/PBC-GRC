import React, { useState, useEffect, useMemo, useCallback, useId, useRef } from 'react';
import {
  X,
  FileText,
  Download,
  Printer,
  FileCode,
  FileSpreadsheet,
  Building,
  Shield,
  CheckCircle2,
  AlertTriangle,
  Eye,
  Edit3,
  Layers,
  Sparkles,
  Save,
  Check,
  Server,
  Info,
  HardDrive,
  Package,
  History,
  Loader2,
} from 'lucide-react';
import { SspGateBanner } from '../dashboard/SspGateBanner';
import { useAssessment } from '../../context/AssessmentContext';
import { useEnclaveAssets } from '../../hooks/useEnclaveAssets';
import { useSoftwareItems } from '../../hooks/useSoftwareItems';
import { useVmRemediationPolicy } from '../../hooks/useVmRemediationPolicy';
import { policyAsOf, sspPolicyNote } from '../../data/telemetry/vmRemediationView';
import { GeneratedParagraphText } from './GeneratedParagraphText';
import { softwareExportLine, scannerExportLine } from '../../data/softwareInventoryView';
import { useProgramObservedInventory } from '../../hooks/useProgramObservedInventory';
import { collectFipsModules } from '../../data/telemetry/fipsValidation';
import { useProgramAssets } from '../../hooks/useProgramAssets';
import { boundaryAssets } from '../../data/programAssets';
import { summarizeScope } from '../../data/telemetry/assetScope';
import { exportBoundaryLine } from '../../data/boundaryView';
import { useTenant } from '../../context/TenantContext';
import {
  ReportDocumentType,
  ReportMetadata,
  SystemOperationalStatus,
  DocumentClassificationLevel,
} from '../../types/report';
import {
  getDefaultDocumentTypeForFramework,
  compileReportDocument,
} from '../../data/reports/documentCompilers';
import {
  triggerBrowserPrint,
  downloadHtmlDocument,
  downloadJsonPackage,
  downloadPoamCsv,
  downloadInventoryCsv,
  generatePrintableHtml,
} from '../../data/reports/reportExporters';
import { isInventoryDocumentType } from '../../data/reports/inventoryDocuments';
import { getExportGaps } from '../../data/reports/exportReadiness';
import { exportGapTarget } from '../../data/ssp/sspBuilderView';
import type { SspSectionId } from '../../data/ssp/sspSections';
import { useSspProfile } from '../../hooks/useSspProfile';
import { useSspInventory } from '../../hooks/useSspInventory';
import { useSspDocuments } from '../../hooks/useSspDocuments';
import { useVendorRegister } from '../../hooks/useVendorRegister';
import { providerNameMap } from '../../data/objectiveResponsibility';
import {
  calculateSprsScore,
  formatSprsScore,
  downloadControlMatrixCsv,
  downloadSprsSummaryJson,
  sprsAppliesTo,
  controlMatrixCsvNotes,
  CONTROL_MATRIX_CSV_NOTE,
} from '../../data/reports/sprsCompiler';
import { useRecordExport } from '../../hooks/useRecordExport';
import { FRAMEWORK_REGISTRY } from '../../data/frameworks';
import { cmmcDisplayId } from '../../data/cmmcGuide/displayId';

import { DialogOverlay, DialogTitle } from '../common/DialogOverlay';
import { ErrorNotice } from '../common/ErrorNotice';
import { PoamWorkspace } from './PoamWorkspace';
import { useVmPoam } from '../../hooks/useVmPoam';
import { useControlPoam } from '../../hooks/useControlPoam';
import { controlPoamExportNotice, todayIso } from '../../data/reports/controlPoamForm';
import { vmPoamExportFor, poamTabLabel, poamTabAriaLabel } from '../../data/reports/vmPoamView';
import { useDeviceLifecycle } from '../../hooks/useDeviceLifecycle';
import { userDevicesExportLine } from '../../data/ssp/userDevicesPanelView';
import { osLifecyclePoamEntries } from '../../data/ssp/sspUserDevices';
import { osPoamExportItems, osPoamExportNotice } from '../../data/reports/osLifecyclePoamView';
import { useSspDiagramImages } from '../../hooks/useSspDiagramImages';
import { SSP_DIAGRAMS_COPY, diagramChecklistApplies, diagramFigureView, diagramsExportLine, sspDiagramFilesOf } from '../../data/ssp/sspDiagramsPanelView';
import { SMALL_BUTTON } from './PoamGroupPanel';
import { useSspVersions } from '../../hooks/useSspVersions';
import { useSprsSubmissions } from '../../hooks/useSprsSubmissions';
import { SspRevisionHistory } from './SspRevisionHistory';
import { SprsSubmissionsPanel } from './SprsSubmissionsPanel';
import { sspDocumentDigest } from '../../data/ssp/sspVersionsView';
import { SSP_RECORDS_COPY, saveVersionAvailability, savedVersionNotice, sspRecordErrorText, sprsRecordFailure } from '../../data/ssp/sspVersionsUiView';
import type { CreateSspVersionResponse } from '../../types/sspVersions';
import { SspReportOptionsFieldset, SspReportEditionNotice } from './SspReportOptionsFieldset';
import { savedSspReportOptionsKey, sspReportPreset, sspReportStartingOptions, type SspReportOptions } from '../../data/reports/sspReportOptions';
import { isTailoredSspReport } from '../../data/ssp/sspReportOptionsShape';
import { sspReportDefaultErrorMessage, sspReportDefaultLockedReason, sspReportDefaultView, type SspReportProgramDefault } from '../../data/reports/sspReportOptionsView';
interface ArtifactExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** When true, renders inline without modal overlay (for embedded tab views) */
  embedded?: boolean;
  /** Pre-select a specific document type when opening (e.g., 'POAM') */
  initialDocType?: string;
  /** Open on this view (the POA&M sidebar entry opens on the table) */
  initialTab?: 'preview' | 'poam';
}

export const ArtifactExportModal: React.FC<ArtifactExportModalProps> = ({ isOpen, onClose, embedded = false, initialDocType: propInitialDocType, initialTab: propInitialTab }) => {
  const {
    state,
    frameworkControls,
    updateSSPMetadata,
    sspMetadataEditable,
    exportModalInitialDocType,
    openSspSection,
    setPreviewEvidence,
  } = useAssessment();

  const {
    currentTenant,
    activeFramework,
    activeProgram,
    programs,
    canEdit,
    canManagePrograms,
    updateProgram,
    currentRole,
  } = useTenant();
  const recordExport = useRecordExport();

  // The SSP boundary summary and FIPS list: the active program's declared assets, or the whole inventory while it declares
  // none (issue #26, D2). Until both the inventory and the boundary have loaded (or if either cannot be loaded) the SSP
  // states no asset counts rather than a wrong zero or the wrong boundary.
  const { assets: inventory, summary: inventorySummary, loading: assetsLoading, error: assetsError } = useEnclaveAssets();
  const boundary = useProgramAssets({ enabled: isOpen });
  // The SSP profile (identifier, categorization, roles, maintenance) is edited in the SSP builder; the export prints it and lists what it lacks
  const sspProfile = useSspProfile();
  const boundaryList = useMemo(
    () => (boundary.status === 'ready' ? boundaryAssets(inventory, [...boundary.activeIds], boundary.declared) : inventory),
    [boundary.status, boundary.activeIds, boundary.declared, inventory]
  );
  const assetScope = useMemo(() => summarizeScope(boundaryList), [boundaryList]);
  const cryptoModules = useMemo(() => collectFipsModules(boundaryList), [boundaryList]);
  const scopeUnavailable = assetsLoading || Boolean(assetsError) || boundary.status === 'loading' || boundary.status === 'error';
  const boundaryLine = exportBoundaryLine({
    assetsLoading, assetsError: Boolean(assetsError), status: boundary.status, programName: activeProgram?.name ?? null,
    declared: boundary.declared, boundary: assetScope, inventory: inventorySummary,
  });

  // Document Type selection: default dynamically to the active framework's standard report
  const [selectedDocType, setSelectedDocType] = useState<ReportDocumentType>(() => {
    return exportModalInitialDocType || getDefaultDocumentTypeForFramework(activeFramework);
  });

  // Active View Tab: 'preview' | 'metadata' | 'poam' | 'sprs' | 'versions'
  const [activeTab, setActiveTab] = useState<'preview' | 'metadata' | 'poam' | 'sprs' | 'versions'>(propInitialTab ?? 'preview');

  // The inventory documents have no POA&M or SPRS / control matrix view: leave those tabs if one is selected
  const isInventoryDoc = isInventoryDocumentType(selectedDocType);
  // The tenant's software entries (server-backed organizations): tenant-wide ones, and those on an asset in the boundary
  const software = useSoftwareItems({ enabled: isOpen && selectedDocType === 'SOFTWARE_INVENTORY' });
  const softwareInScope = useMemo(() => {
    const ids = new Set(boundaryList.map((a) => a.id));
    return software.items.filter((item) => item.assetId === null || ids.has(item.assetId));
  }, [software.items, boundaryList]);
  // What the scanners report for the program (issue #279), for the two inventory documents
  const scanner = useProgramObservedInventory({ enabled: isOpen && isInventoryDoc });
  const scannerObserved = scanner.observed;
  // The Tools and Services register and the data inventory (SSP 1.3 and 1.4), for the SSP only
  const sspInventory = useSspInventory({ enabled: isOpen && selectedDocType === 'NIST_SP_800_18_SSP' });
  const inventorySnapshot = selectedDocType === 'NIST_SP_800_18_SSP' && sspInventory.status !== 'loading' ? sspInventory.snapshot : undefined;
  // The approved governance documents of the Document Register (SSP 1.3.2), for the SSP only
  const sspDocs = useSspDocuments({ enabled: isOpen && selectedDocType === 'NIST_SP_800_18_SSP' });
  const documentsSnapshot = selectedDocType === 'NIST_SP_800_18_SSP' && sspDocs.status !== 'loading' ? sspDocs.snapshot : undefined;
  // #244: the SSP's diagram images, fetched for the SSP only and held in React state; they go into the printed / downloaded HTML, never into the compiled document or the JSON
  const sspDiagramFiles = useMemo(() => sspDiagramFilesOf(sspDocs.snapshot.diagrams), [sspDocs.snapshot.diagrams]);
  const sspDiagramImages = useSspDiagramImages(sspDiagramFiles, isOpen && selectedDocType === 'NIST_SP_800_18_SSP' && sspDocs.status === 'ready');
  const diagramImagesForExport = selectedDocType === 'NIST_SP_800_18_SSP' ? sspDiagramImages.images : undefined;
  // The vendor register's names, for the objectives' responsibility lines in the SSP (#252)
  const vendorReg = useVendorRegister({ enabled: isOpen });
  const providerNames = useMemo(() => providerNameMap(vendorReg.vendors), [vendorReg.vendors]);
  // The vulnerability remediation policy (#268) of a server-backed organization, for the paragraph a CMMC SSP appends to RA.L2-3.11.3 and SI.L1-3.14.1
  const vmPolicyApplies = isOpen && Boolean(currentTenant.serverBacked) && (activeFramework === 'CMMC_L1' || activeFramework === 'CMMC_L2');
  const vmPolicy = useVmRemediationPolicy({ enabled: vmPolicyApplies });
  const vmPolicyAsOf = vmPolicy.load.status === 'ready' ? policyAsOf(vmPolicy.load.data, Date.now()) : null;
  const vmPolicyStatus = vmPolicy.load.status === 'idle' ? 'loading' : vmPolicy.load.status;
  const policyNoteText = selectedDocType === 'NIST_SP_800_18_SSP' ? sspPolicyNote(activeFramework, vmPolicyStatus, vmPolicyAsOf) : null;
  const scannerAssetCount = useMemo(() => new Set(scannerObserved.hosts.filter((h) => h.softwareReported).map((h) => h.assetId)).size, [scannerObserved]);
  const scannerLine = scannerExportLine({ status: scanner.status, packages: scannerObserved.software.length, assets: scannerAssetCount, truncated: scannerObserved.truncated });
  useEffect(() => {
    if (isInventoryDoc && (activeTab === 'poam' || activeTab === 'sprs')) setActiveTab('preview');
  }, [isInventoryDoc, activeTab]);
  // #274: the program's vulnerability POA&M items, for the POA&M table and the POA&M exports (server-backed organizations)
  const vmPoam = useVmPoam({ enabled: isOpen && !isInventoryDoc && (activeTab === 'poam' || selectedDocType === 'POAM') });
  const vmPoamExport = useMemo(() => vmPoamExportFor(vmPoam.load, activeFramework), [vmPoam.load, activeFramework]);
  const vmEntries = vmPoamExport?.status === 'ready' ? vmPoamExport.entries : [];
  // #304: what was recorded on the controls' POA&M entries (dates, owners, resources, plans, milestones): every document that prints POA&M entries reads it
  const controlPoam = useControlPoam({ enabled: isOpen && !isInventoryDoc });
  const controlPoamRecorded = controlPoam.byControl;
  const controlPoamNotice = controlPoamExportNotice(controlPoam.load);
  // #245: user devices by operating system (SSP 2.1.3) and the accepted end-of-life POA&M items
  const deviceLifecycle = useDeviceLifecycle({ enabled: isOpen && !isInventoryDoc });
  const userDevicesSummary = deviceLifecycle.summary ?? undefined;
  const osLifecyclePoam = useMemo(() => (deviceLifecycle.data ? osPoamExportItems(deviceLifecycle.data.drafts) : undefined), [deviceLifecycle.data]);
  const osPoamNotice = osPoamExportNotice(deviceLifecycle.status, deviceLifecycle.errorKind);
  const retryOsLifecycle = () => { void deviceLifecycle.reload(); };
  const viewDiagram = (id: string) => { const item = state.evidenceIndex.find((e) => e.id === id); if (item) setPreviewEvidence(item); };
  // The CSV adds the accepted items after the control and vulnerability entries; they are not part of the document's own entries (that would change the workspace's counts)
  const osPoamEntries = useMemo(() => (osLifecyclePoam ? osLifecyclePoamEntries(osLifecyclePoam, activeFramework) : []), [osLifecyclePoam, activeFramework]);

  // Compute live DoD SPRS scoring metrics (CMMC Level 2 only)
  const sprsResult = useMemo(() => {
    return sprsAppliesTo(activeFramework) ? calculateSprsScore(frameworkControls, state.controls, state.sspMetadata) : null;
  }, [activeFramework, frameworkControls, state.controls, state.sspMetadata]);

  // Metadata form local state (allows editing before generation and live preview)
  const meta = state.sspMetadata;
  const [formData, setFormData] = useState<ReportMetadata>({
    systemName: meta.systemName || currentTenant.systemName || '',
    organizationName: meta.organizationName || currentTenant.name || '',
    cageCode: meta.cageCode || currentTenant.cageCode || '',
    samStatus: meta.samStatus || currentTenant.samStatus || '',
    systemOwner: meta.systemOwner || currentTenant.systemOwner || '',
    primaryAssessor: meta.authorName || '',
    boundaryDescription: meta.systemBoundaryScope || activeProgram?.boundarySummary || currentTenant.systemBoundaryScope || '',
    systemEnvironment: meta.systemEnvironment || '',
    operationalStatus: 'Operational' as SystemOperationalStatus,
    cloudServiceProviders: meta.cloudServiceProviders || '',
    serviceCommitments: meta.serviceCommitments || '',
    classificationLevel: (activeFramework === 'SOC_2_TYPE_II'
      ? 'CONFIDENTIAL'
      : activeFramework === 'HIPAA_SECURITY'
      ? 'RESTRICTED // LAW ENFORCEMENT SENSITIVE'
      : 'UNCLASSIFIED // CUI') as DocumentClassificationLevel,
    assessmentDate: meta.assessmentDate || new Date().toISOString().split('T')[0],
    version: meta.version || '1.0.0',
    framework: activeFramework,
  });

  // The profile rides on the form values (set only when one exists) so the compiled SSP, the control matrix CSV and the SPRS summary print it
  useEffect(() => {
    setFormData((prev) => {
      if (prev.sspProfile === (sspProfile.profile ?? undefined)) return prev;
      const next = { ...prev };
      delete next.sspProfile;
      return sspProfile.profile ? { ...next, sspProfile: sspProfile.profile } : next;
    });
  }, [sspProfile.profile]);

  // The register snapshot rides on the form values the same way (set only while one exists) so the compiled SSP and the Markdown print 1.3 and 1.4
  useEffect(() => {
    setFormData((prev) => {
      if (prev.sspInventory === inventorySnapshot) return prev;
      const next = { ...prev };
      delete next.sspInventory;
      return inventorySnapshot ? { ...next, sspInventory: inventorySnapshot } : next;
    });
  }, [inventorySnapshot]);

  // The documents snapshot rides on the form values the same way, so the compiled SSP and the Markdown print 1.3.2
  useEffect(() => {
    setFormData((prev) => {
      if (prev.sspDocuments === documentsSnapshot) return prev;
      const next = { ...prev };
      delete next.sspDocuments;
      return documentsSnapshot ? { ...next, sspDocuments: documentsSnapshot } : next;
    });
  }, [documentsSnapshot]);

  // The policy rides on the form values too (set only while it is loaded, never saved with the metadata) so the compiled SSP appends its labelled paragraph
  const vmPolicyData = vmPolicy.load.status === 'ready' ? vmPolicy.load.data.policy : null;
  useEffect(() => {
    const next = vmPolicyData && vmPolicyAsOf ? { policy: vmPolicyData, asOf: vmPolicyAsOf } : undefined;
    setFormData((prev) => {
      if (JSON.stringify(prev.vmRemediationPolicy) === JSON.stringify(next)) return prev;
      const rest = { ...prev };
      delete rest.vmRemediationPolicy;
      return next ? { ...rest, vmRemediationPolicy: next } : rest;
    });
  }, [vmPolicyData, vmPolicyAsOf]);

  const [savedSuccess, setSavedSuccess] = useState<boolean>(false);
  const [isExportingJson, setIsExportingJson] = useState<boolean>(false);
  const [jsonExportError, setJsonExportError] = useState<string | null>(null);
  const [isExportingDocx, setIsExportingDocx] = useState<boolean>(false);
  const [docxExportError, setDocxExportError] = useState<string | null>(null);
  const sprsApplies = sprsAppliesTo(activeFramework);
  const matrixHeadingId = useId();
  // #361 / #362: the saved SSP versions (Revision history, and the version choice of an SPRS submission) and the recorded SPRS submissions; loaded only while their view is open
  const archived = Boolean(activeProgram?.archived);
  const sspVersions = useSspVersions({ enabled: isOpen && (activeTab === 'versions' || (activeTab === 'sprs' && sprsApplies)) });
  const sprsSubs = useSprsSubmissions({ enabled: isOpen && activeTab === 'sprs' && sprsApplies });
  const [savingVersion, setSavingVersion] = useState(false);
  const [saveVersionError, setSaveVersionError] = useState<string | null>(null);
  const [savedVersion, setSavedVersion] = useState<{ response: CreateSspVersionResponse; doc: typeof compiledDoc; images: typeof diagramImagesForExport } | null>(null);
  useEffect(() => { setSavedVersion(null); setSaveVersionError(null); }, [currentTenant.id, activeProgram?.id, selectedDocType, isOpen]);
  // #363: the report options of this export, starting from the program's saved default (null: the full plan). A toggle changes this export only; the
  // default changes only on its own button. The key, not the program object, is the dependency: the object is replaced after any program change.
  const savedSspKey = savedSspReportOptionsKey(activeProgram?.sspReportOptions);
  const [sspOptions, setSspOptions] = useState<SspReportOptions>(() => sspReportStartingOptions(activeProgram?.sspReportOptions));
  useEffect(() => { setSspOptions(sspReportStartingOptions(activeProgram?.sspReportOptions)); }, [currentTenant.id, activeProgram?.id, isOpen, savedSspKey]);
  const [sspDefaultSave, setSspDefaultSave] = useState<{ saving: boolean; error: string | null; savedJustNow: boolean }>({ saving: false, error: null, savedJustNow: false });
  const sspDefaultSeq = useRef(0);
  const sspDefaultBusy = useRef<number | null>(null);
  useEffect(() => { sspDefaultSeq.current++; setSspDefaultSave({ saving: false, error: null, savedJustNow: false }); }, [currentTenant.id, activeProgram?.id, isOpen]);

  useEffect(() => { if (!isOpen) setJsonExportError(null); }, [isOpen]);

  // Sync state whenever activeFramework or exportModalInitialDocType changes
  useEffect(() => {
    if (propInitialDocType) {
      setSelectedDocType(propInitialDocType as ReportDocumentType);
    } else if (exportModalInitialDocType) {
      setSelectedDocType(exportModalInitialDocType);
    } else {
      setSelectedDocType(getDefaultDocumentTypeForFramework(activeFramework));
    }
  }, [activeFramework, activeProgram?.id, exportModalInitialDocType, propInitialDocType, isOpen]);

  // Sync initial metadata from current tenant when opening modal
  useEffect(() => {
    if (isOpen) {
      setFormData(prev => ({
        ...prev,
        systemName: meta.systemName || currentTenant.systemName || prev.systemName,
        organizationName: meta.organizationName || currentTenant.name || prev.organizationName,
        cageCode: meta.cageCode || currentTenant.cageCode || prev.cageCode,
        samStatus: meta.samStatus || currentTenant.samStatus || prev.samStatus,
        systemOwner: meta.systemOwner || currentTenant.systemOwner || prev.systemOwner,
        primaryAssessor: meta.authorName || prev.primaryAssessor,
        boundaryDescription: meta.systemBoundaryScope || activeProgram?.boundarySummary || currentTenant.systemBoundaryScope || prev.boundaryDescription,
        systemEnvironment: meta.systemEnvironment || prev.systemEnvironment,
        cloudServiceProviders: meta.cloudServiceProviders || prev.cloudServiceProviders,
        serviceCommitments: meta.serviceCommitments || prev.serviceCommitments,
        framework: activeFramework,
      }));
    }
  }, [isOpen, currentTenant, meta, activeFramework, activeProgram?.id, activeProgram?.boundarySummary]);

  // Save metadata to tenant state
  const handleSaveMetadata = useCallback(() => {
    // A server-backed program's details cannot be saved until the server copy is loaded: say so, and never show "Saved"
    if (!sspMetadataEditable) {
      alert('The SSP details are not loaded from the server, so they cannot be saved right now. Reload the page and try again.');
      return;
    }
    updateSSPMetadata({
      systemName: formData.systemName,
      organizationName: formData.organizationName,
      cageCode: formData.cageCode,
      samStatus: formData.samStatus,
      authorName: formData.primaryAssessor,
      systemBoundaryScope: formData.boundaryDescription,
      systemEnvironment: formData.systemEnvironment,
      cloudServiceProviders: formData.cloudServiceProviders,
      serviceCommitments: formData.serviceCommitments ?? '',
      version: formData.version,
      assessmentDate: formData.assessmentDate,
    });
    setSavedSuccess(true);
    setTimeout(() => setSavedSuccess(false), 2500);
  }, [formData, updateSSPMetadata, sspMetadataEditable]);

  // Dynamic Live Document Compilation
  const compiledDoc = useMemo(() => {
    return compileReportDocument(
      selectedDocType,
      {
        ...formData,
        assetScope: scopeUnavailable ? undefined : assetScope,
        cryptoModules: scopeUnavailable ? undefined : cryptoModules,
        providerNames,
        userDevices: userDevicesSummary,
        osLifecyclePoam,
      },
      frameworkControls,
      state.controls,
      state.evidenceIndex,
      scopeUnavailable ? undefined : { assets: boundaryList, software: softwareInScope, observed: scanner.status === 'loading' ? undefined : scannerObserved },
      state.objectives ?? {},
      { vmPoam: vmPoamExport, controlPoam: controlPoamRecorded }, sspOptions
    );
  }, [selectedDocType, formData, assetScope, cryptoModules, providerNames, boundaryList, softwareInScope, scopeUnavailable, frameworkControls, state.controls, state.evidenceIndex, state.objectives, vmPoamExport, controlPoamRecorded, scanner.status, scannerObserved, userDevicesSummary, osLifecyclePoam, sspOptions]);

  // #361: Save as version waits for every input of the SSP to finish loading, so the fingerprint is of the document the user then downloads
  const saveVersion = saveVersionAvailability({
    isSsp: selectedDocType === 'NIST_SP_800_18_SSP',
    serverBacked: Boolean(currentTenant.serverBacked),
    canEdit,
    archived,
    inputsLoading: scopeUnavailable || sspProfile.status === 'loading' || sspInventory.status === 'loading' || sspDocs.status === 'loading' || sspDiagramImages.status === 'loading'
      || (vmPolicyApplies && vmPolicyStatus === 'loading') || controlPoam.load.status === 'loading' || deviceLifecycle.status === 'loading',
    saving: savingVersion,
    tailored: selectedDocType === 'NIST_SP_800_18_SSP' && isTailoredSspReport(sspOptions),
  });

  // Export readiness (#151, B-1): advisory only, exports stay allowed. Labels are fixed text; values are never echoed.
  const metaIdBase = useId();
  const metaId = (field: string) => `${metaIdBase}-meta-${field}`;
  const metaHeadingId = `${metaIdBase}-meta-heading`;
  const exportGaps = useMemo(() => getExportGaps(selectedDocType, formData, { profile: sspProfile.profile, framework: activeFramework, inventory: sspInventory.completenessInput, documents: sspDocs.completenessInput }), [selectedDocType, formData, sspProfile.profile, activeFramework, sspInventory.completenessInput, sspDocs.completenessInput]);
  const requiredGapCount = exportGaps.filter((g) => !g.advisory).length;
  const [pendingFocusField, setPendingFocusField] = useState<string | null>(null);
  const handleGapClick = useCallback((field: string) => {
    setActiveTab('metadata');
    setPendingFocusField(field);
  }, []);
  // A gap that is filled in on the SSP builder opens that section (the builder takes focus); an unsaved edit in this window is lost, as when it is closed
  const handleSspGapClick = useCallback((section: SspSectionId) => {
    openSspSection(section);
    if (!embedded) onClose();
  }, [openSspSection, embedded, onClose]);
  useEffect(() => {
    if (activeTab !== 'metadata' || !pendingFocusField) return;
    const target = (canEdit ? document.getElementById(metaId(pendingFocusField)) : null) ?? document.getElementById(metaHeadingId);
    target?.focus();
    setPendingFocusField(null);
  }, [activeTab, pendingFocusField, metaIdBase]);

  // Export handlers
  const handleDownloadHtml = () => {
    downloadHtmlDocument(compiledDoc, diagramImagesForExport);
    void recordExport(compiledDoc.documentType, 'html');
  };

  // #363: back to the full plan from the notice; focus goes to the main export button (the notice disappears)
  const downloadButtonRef = useRef<HTMLButtonElement>(null);
  // A changed option is not saved: the last save's message and error go
  const changeSspOptions = (next: SspReportOptions) => {
    setSspOptions(next);
    setSspDefaultSave((s) => (s.savedJustNow || s.error ? { ...s, savedJustNow: false, error: null } : s));
  };
  const handleResetSspOptions = () => {
    changeSspOptions(sspReportPreset('full'));
    requestAnimationFrame(() => downloadButtonRef.current?.focus());
  };
  // #363: saves the options on screen as the program's default (an explicit click, never a toggle); the full plan is sent as null. A result that arrives
  // after the organization, program or window changed is dropped (the save stands, for the program it was made for). Double clicks are ignored.
  const handleSaveSspDefault = async () => {
    const program = activeProgram;
    const seq = sspDefaultSeq.current;
    if (!currentTenant.serverBacked || !program || sspDefaultBusy.current === seq) return;
    if (sspReportDefaultLockedReason({ archived: Boolean(program.archived), canManagePrograms }) !== null) return;
    if (savedSspReportOptionsKey(sspOptions) === savedSspKey) return;
    sspDefaultBusy.current = seq;
    setSspDefaultSave({ saving: true, error: null, savedJustNow: false });
    try {
      await updateProgram(program.id, { sspReportOptions: isTailoredSspReport(sspOptions) ? sspOptions : null });
      if (seq === sspDefaultSeq.current) setSspDefaultSave({ saving: false, error: null, savedJustNow: true });
    } catch (err) {
      if (seq === sspDefaultSeq.current) setSspDefaultSave({ saving: false, error: sspReportDefaultErrorMessage(err), savedJustNow: false });
    } finally {
      if (sspDefaultBusy.current === seq) sspDefaultBusy.current = null;
    }
  };
  const sspProgramDefault: SspReportProgramDefault | null = currentTenant.serverBacked && activeProgram
    ? { saved: activeProgram.sspReportOptions ?? null, lockedReason: sspReportDefaultLockedReason({ archived, canManagePrograms }), ...sspDefaultSave }
    : null;
  const sspFromSavedDefault = sspProgramDefault !== null && sspReportDefaultView(sspOptions, sspProgramDefault).state === 'matchesSaved';

  // #361: records the SHA-256 and size of the HTML document exactly as Download Official Document produces it; the document's text is never sent
  const handleSaveVersion = async () => {
    if (!saveVersion.show || saveVersion.disabled) return;
    const doc = compiledDoc;
    const images = diagramImagesForExport;
    setSaveVersionError(null);
    setSavingVersion(true);
    try {
      const { sha256, length } = await sspDocumentDigest(generatePrintableHtml(doc, { theme: 'light', diagramImages: images }));
      const response = await sspVersions.create({ documentType: 'NIST_SP_800_18_SSP', contentSha256: sha256, contentLength: length, fileFormat: 'html', clientSprsScore: sprsResult ? sprsResult.score : null });
      setSavedVersion({ response, doc, images });
    } catch (err) {
      setSaveVersionError(sspRecordErrorText(err, 'The version could not be saved, so nothing was stored. Try again.'));
    } finally {
      setSavingVersion(false);
    }
  };

  const handlePrint = () => {
    triggerBrowserPrint(compiledDoc, diagramImagesForExport);
    void recordExport(compiledDoc.documentType, 'print');
  };

  const handleDownloadDocx = async () => {
    setDocxExportError(null);
    setIsExportingDocx(true);
    try {
      const { downloadDocxDocument } = await import('../../data/reports/docxWriter');
      await downloadDocxDocument(compiledDoc, diagramImagesForExport);
      void recordExport(compiledDoc.documentType, 'docx');
    } catch {
      // Fixed text only: the error is never shown or logged
      setDocxExportError('The Word document could not be created, so nothing was downloaded. Try again; if it keeps failing, use Download Official Document or Print / Save PDF instead.');
    } finally {
      setIsExportingDocx(false);
    }
  };

  const handleExportJson = async () => {
    setJsonExportError(null);
    setIsExportingJson(true);
    try {
      await downloadJsonPackage(compiledDoc, state, { serverBacked: Boolean(currentTenant.serverBacked) });
      void recordExport('COMPLIANCE_PACKAGE', 'json');
    } catch {
      // Fixed text only: the error is never shown or logged
      setJsonExportError('The JSON package could not be created, so nothing was downloaded. Try again; if it keeps failing, use Download Official Document or Print / Save PDF instead.');
    } finally {
      setIsExportingJson(false);
    }
  };

  const handleExportPoamCsv = () => {
    const entries = [...(compiledDoc.poamEntries || []), ...vmEntries, ...osPoamEntries];
    downloadPoamCsv(entries, formData.systemName);
    void recordExport('POAM', 'csv');
  };

  const handleDownloadSavedVersion = () => {
    if (!savedVersion) return;
    downloadHtmlDocument(savedVersion.doc, savedVersion.images);
    void recordExport(savedVersion.doc.documentType, 'html');
  };

  const handleDownloadSprs = () => {
    downloadSprsSummaryJson(frameworkControls, state.controls, formData, compiledDoc.poamEntries);
    void recordExport('SPRS_SUMMARY', 'json');
  };

  const handleDownloadInventory = () => {
    downloadInventoryCsv(compiledDoc);
    void recordExport(compiledDoc.documentType, 'csv');
  };

  // #280 / #419: the export is recorded in the audit ledger by document kind and format only (no system name, file name or narrative)
  const handleDownloadControlMatrix = () => {
    downloadControlMatrixCsv(frameworkControls, state.controls, formData, state.objectives, { evidence: state.evidenceIndex, controlPoam: controlPoamRecorded });
    void recordExport('CONTROL_MATRIX_CSV', 'csv');
  };

  if (!isOpen) return null;

  const frameworkDef = FRAMEWORK_REGISTRY[activeFramework] || FRAMEWORK_REGISTRY.CMMC_L1;

  const docTypeOptions: { id: ReportDocumentType; label: string; icon: React.ComponentType<{ className?: string }>; badge: string; desc: string }[] = [
    {
      id: 'NIST_SP_800_18_SSP',
      label: 'NIST SP 800-18 / 171 SSP',
      icon: Shield,
      badge: 'CMMC / NIST',
      desc: 'System Security Plan formatted into standard NIST SP 800-18 sections with implementation statements.',
    },
    {
      id: 'POAM',
      label: 'Plan of Action & Milestones',
      icon: AlertTriangle,
      badge: 'Deficiency Tracking',
      desc: 'Lists every control not yet met. Dates, owners, resources and milestones print as Not recorded until they are recorded.',
    },
    {
      id: 'SOC_2_SYSTEM_DESCRIPTION',
      label: 'SOC 2 Type II System Description',
      icon: Building,
      badge: 'AICPA DC 200',
      desc: 'System architecture, Trust Services Criteria (CC1–CC9, A1, C1), and third-party vendor boundaries.',
    },
    {
      id: 'HIPAA_SECURITY_ASSESSMENT',
      label: 'HIPAA Security Assessment',
      icon: Layers,
      badge: '45 CFR §164',
      desc: 'Evaluates Administrative (§164.308), Physical (§164.310), and Technical (§164.312) ePHI safeguards.',
    },
    {
      id: 'HARDWARE_INVENTORY',
      label: 'Hardware Inventory',
      icon: HardDrive,
      badge: 'CM.L2-3.4.1',
      desc: 'Every asset in the program boundary with recorded hardware details and what the scanners report (CM.L2-3.4.1).',
    },
    {
      id: 'SOFTWARE_INVENTORY',
      label: 'Software Inventory',
      icon: Package,
      badge: 'CM.L2-3.4.8',
      desc: "Manual software entries, scanner-reported packages and each asset's operating system, with approval state (CM.L2-3.4.8).",
    },
  ];

  // ── Inner content (shared between modal and embedded modes) ──
  const innerContent = (
    <div className={embedded ? 'bg-slate-900 border border-slate-800 rounded-3xl w-full flex flex-col shadow-2xl overflow-hidden' : 'bg-slate-900 border border-slate-800 rounded-3xl w-full max-w-6xl h-[92vh] flex flex-col shadow-2xl overflow-hidden'}>
        
        {/* Modal Top Bar */}
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-4 bg-slate-950/60 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-brand-500 to-indigo-600 flex items-center justify-center shadow-lg shadow-brand-500/20 text-white shrink-0">
              <FileText className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <DialogTitle as="h2" className="text-lg font-extrabold text-white tracking-tight">
                  Compliance Documentation & Artifact Export Center
                </DialogTitle>
                <span className="badge px-2 py-0.5 rounded-full text-xs font-bold uppercase tracking-wider bg-brand-500/20 text-brand-300 border border-brand-500/30">
                  {frameworkDef.shortName}
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Compile defense-grade audit packages, NIST SSPs, POA&Ms, and machine-readable JSON verification bundles for <strong>{currentTenant.name}</strong>.
              </p>
            </div>
          </div>

          <button aria-label="Close"
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-white bg-slate-800/80 hover:bg-slate-700 rounded-xl transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Document Type Selector Bar */}
        <div className="px-5 py-3 border-b border-slate-800/80 bg-slate-900/90 flex items-center justify-between gap-3 flex-wrap shrink-0">
          <div className="flex items-center gap-2 overflow-x-auto py-1">
            {docTypeOptions.map((opt) => {
              const isSelected = selectedDocType === opt.id;
              const Icon = opt.icon;
              return (
                <button
                  key={opt.id}
                  onClick={() => setSelectedDocType(opt.id)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 transition-all whitespace-nowrap ${
                    isSelected
                      ? 'bg-brand-600 text-white shadow-md shadow-brand-600/30 border border-brand-500'
                      : 'bg-slate-800/80 text-slate-300 hover:bg-slate-800 hover:text-white border border-slate-700/60'
                  }`}
                  title={opt.desc}
                >
                  <Icon className={`w-3.5 h-3.5 ${isSelected ? 'text-white' : 'text-slate-400'}`} />
                  <span>{opt.label}</span>
                  <span className={`badge text-xs px-1.5 py-0.5 rounded font-bold uppercase tracking-wider ${
                    isSelected ? 'bg-white/20 text-white' : 'bg-slate-900 text-slate-400'
                  }`}>
                    {opt.badge}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Sub-view switcher: Preview vs Metadata Form vs POA&M Matrix */}
          <div className="bg-slate-950 p-1 rounded-xl border border-slate-800 flex items-center gap-1 shrink-0">
            <button
              onClick={() => setActiveTab('preview')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                activeTab === 'preview'
                  ? 'bg-brand-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Live Preview</span>
            </button>
            <button
              onClick={() => setActiveTab('metadata')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                activeTab === 'metadata'
                  ? 'bg-brand-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Edit3 className="w-3.5 h-3.5" />
              <span>Boundary Metadata</span>
            </button>
            {!isInventoryDoc && (
              <>
              <button
                onClick={() => setActiveTab('poam')}
                aria-label={poamTabAriaLabel(compiledDoc.poamEntries?.length ?? 0, vmPoam.load)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                  activeTab === 'poam'
                    ? 'bg-brand-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                <span>{poamTabLabel(compiledDoc.poamEntries?.length ?? 0, vmPoam.load)}</span>
              </button>
              <button
                onClick={() => setActiveTab('sprs')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                  activeTab === 'sprs'
                    ? 'bg-cyan-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-cyan-300" />
                <span>{sprsApplies ? 'SPRS / Control matrix' : 'Control matrix'}</span>
                {sprsApplies && sprsResult && (
                  <span className={`badge text-xs font-mono px-1.5 py-0.5 rounded font-bold ${
                    sprsResult.score === null
                      ? 'bg-amber-500/20 text-amber-300'
                      : sprsResult.score >= 0
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-rose-500/20 text-rose-300'
                  }`}>
                    {formatSprsScore(sprsResult)}
                  </span>
                )}
              </button>
              </>
            )}
            <button
              type="button"
              onClick={() => setActiveTab('versions')}
              aria-pressed={activeTab === 'versions'}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                activeTab === 'versions'
                  ? 'bg-brand-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <History className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{SSP_RECORDS_COPY.tab}</span>
            </button>
          </div>
        </div>

        {/* Modal Body / Scrollable Content Area */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 bg-slate-950/40">
          
          {/* TAB 1: LIVE DOCUMENT PREVIEW */}
          {activeTab === 'preview' && (
            <div className="max-w-4xl mx-auto space-y-6">
              {/* #363: report options, the SSP only; a toggle changes this export, the program's default changes only on its own button */}
              {selectedDocType === 'NIST_SP_800_18_SSP' && (
                <SspReportOptionsFieldset options={sspOptions} onChange={changeSspOptions} browserOnly={!currentTenant.serverBacked} programDefault={sspProgramDefault}
                  onSaveDefault={() => { void handleSaveSspDefault(); }} onUseSavedDefault={() => changeSspOptions(sspReportStartingOptions(activeProgram?.sspReportOptions))} />
              )}
              
              {/* Preview Document Cover Card */}
              <div className="p-6 sm:p-8 rounded-3xl bg-slate-900 border border-slate-800 shadow-xl space-y-6">
                <div className="border-b border-brand-500/30 pb-4">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <span className="badge px-2.5 py-0.5 rounded-md text-xs font-mono font-bold bg-brand-500/20 text-brand-300 border border-brand-500/30 uppercase">
                      {formData.classificationLevel}
                    </span>
                    <span className="text-xs text-slate-400">
                      Generated: {new Date().toLocaleDateString()}
                    </span>
                  </div>
                  <h3 className="text-2xl font-extrabold text-white mt-3">
                    {compiledDoc.title}
                  </h3>
                  <p className="text-sm text-slate-400 mt-1">
                    {compiledDoc.subtitle}
                  </p>
                </div>

                {/* System Metadata Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 p-4 rounded-2xl bg-slate-950 border border-slate-800/80 text-xs">
                  <div>
                    <span className="text-slate-400 font-semibold block uppercase text-xs">System Name</span>
                    <span className="text-white font-medium">{formData.systemName}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 font-semibold block uppercase text-xs">Governing Entity</span>
                    <span className="text-white font-medium">{formData.organizationName}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 font-semibold block uppercase text-xs">CAGE Code / SAM</span>
                    <span className="text-brand-300 font-mono">{formData.cageCode} • {formData.samStatus}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 font-semibold block uppercase text-xs">System Owner</span>
                    <span className="text-white font-medium">{formData.systemOwner}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 font-semibold block uppercase text-xs">Lead Assessor</span>
                    <span className="text-white font-medium">{formData.primaryAssessor}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 font-semibold block uppercase text-xs">Operational Status</span>
                    <span className="text-emerald-400 font-medium">{formData.operationalStatus}</span>
                  </div>
                </div>

                {/* Which assets this document states (issue #26) */}
                <p data-testid="ssp-boundary-scope" className="flex items-start gap-2 px-4 py-3 rounded-2xl bg-slate-950 border border-slate-800/80 text-xs text-slate-300">
                  <Server className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{boundaryLine}</span>
                </p>
                {policyNoteText && (
                  <p role="note" data-testid="vm-policy-paragraph-note" className="flex items-start gap-2 px-4 py-3 rounded-2xl bg-slate-950 border border-amber-500/30 text-xs text-amber-200">
                    <Info className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{policyNoteText}</span>
                  </p>
                )}
                {selectedDocType === 'NIST_SP_800_18_SSP' && (
                  <p data-testid="ssp-inventory-scope" aria-live="polite" className="text-xs text-slate-400">
                    {sspInventory.status === 'loading'
                      ? 'Tools and data inventory: loading…'
                      : sspInventory.status === 'unsupported'
                        ? 'Tools and data inventory: not available for an organization stored only in this browser.'
                        : sspInventory.status === 'error'
                          ? 'Tools and data inventory: could not be loaded, so sections 1.3 and 1.4 say not available.'
                          : `Tools and data inventory: ${sspInventory.snapshot.tools.length} tools, ${sspInventory.snapshot.categories.length} CUI categories.`}
                  </p>
                )}
                {selectedDocType === 'NIST_SP_800_18_SSP' && (
                  <p data-testid="ssp-documents-scope" aria-live="polite" className="text-xs text-slate-400">
                    {sspDocs.status === 'loading'
                      ? 'Governance documents: loading…'
                      : sspDocs.status === 'unsupported'
                        ? 'Governance documents: not available for an organization stored only in this browser.'
                        : sspDocs.status === 'error'
                          ? 'Governance documents: could not be loaded, so section 1.3.2 says not available.'
                          : `Governance documents: ${sspDocs.snapshot.rows.length} approved, ${sspDocs.snapshot.draftCount} drafts not listed.`}
                  </p>
                )}
                {selectedDocType === 'NIST_SP_800_18_SSP' && (
                  <p data-testid="ssp-user-devices-scope" aria-live="polite" className="text-xs text-slate-400">
                    {userDevicesExportLine({ status: deviceLifecycle.status, errorKind: deviceLifecycle.errorKind, browserLoad: deviceLifecycle.browserLoad, summary: deviceLifecycle.summary })}
                  </p>
                )}
                {selectedDocType === 'NIST_SP_800_18_SSP' && (
                  <p data-testid="ssp-diagrams-scope" aria-live="polite" className="text-xs text-slate-400">
                    {diagramsExportLine({ docsStatus: sspDocs.status, browserOnly: !currentTenant.serverBacked, checklistApplies: diagramChecklistApplies(activeFramework), diagrams: sspDocs.snapshot.diagrams, images: sspDiagramImages.images, imagesStatus: sspDiagramImages.status })}
                  </p>
                )}
                {selectedDocType === 'SOFTWARE_INVENTORY' && (
                  <p data-testid="software-inventory-scope" aria-live="polite" className="flex items-start gap-2 px-4 py-3 rounded-2xl bg-slate-950 border border-slate-800/80 text-xs text-slate-300">
                    <Package className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{softwareExportLine({ supported: software.supported, loading: software.loading, error: Boolean(software.error), count: softwareInScope.length })}</span>
                  </p>
                )}
                {selectedDocType === 'SOFTWARE_INVENTORY' && scannerLine !== null && (
                  <p data-testid="scanner-inventory-scope" aria-live="polite" className="flex items-start gap-2 px-4 py-3 rounded-2xl bg-slate-950 border border-slate-800/80 text-xs text-slate-300">
                    <Server className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{scannerLine}</span>
                  </p>
                )}

                {/* Executive Posture Score Box */}
                {!isInventoryDocumentType(selectedDocType) && (
                <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-between flex-wrap gap-3">
                  <div>
                    <div className="text-sm font-bold text-emerald-300">
                      Executive Compliance Readiness Posture
                    </div>
                    <div className="text-xs text-slate-400 mt-0.5">
                      {compiledDoc.summaryMetrics.metCount} of {compiledDoc.summaryMetrics.totalControls} Requirements MET ({compiledDoc.summaryMetrics.inProgressCount} in progress, {compiledDoc.summaryMetrics.notMetCount} deficiencies)
                    </div>
                  </div>
                  <div className="text-2xl font-mono font-black text-emerald-400">
                    {compiledDoc.summaryMetrics.completionPercentage}%
                  </div>
                </div>
                )}
              </div>

              {/* Sections Breakdown */}
              <div className="space-y-4">
                {compiledDoc.sections.map((sec) => (
                  <div
                    key={sec.id}
                    className="p-5 sm:p-6 rounded-2xl bg-slate-900 border border-slate-800 shadow-md space-y-3"
                  >
                    <h4 className="text-base font-bold text-white flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-brand-500" />
                      {sec.title}
                    </h4>

                    {sec.summary && (
                      <p className="text-xs text-slate-400 italic">
                        {sec.summary}
                      </p>
                    )}

                    {sec.content && (
                      <div className="text-xs text-slate-300 leading-relaxed whitespace-pre-wrap bg-slate-950 p-3.5 rounded-xl border border-slate-800/80 font-mono">
                        {sec.content}
                      </div>
                    )}

                    {/* Table Render */}
                    {sec.table && (
                      <div className="overflow-x-auto rounded-xl border border-slate-800">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-950 text-slate-400 text-xs uppercase tracking-wider border-b border-slate-800">
                            <tr>
                              {sec.table.headers.map((h, i) => (
                                <th key={i} className="p-2.5 font-semibold">{h}</th>
                              ))}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-800">
                            {sec.table.rows.map((row, rIdx) => {
                              const cells = Array.isArray(row) ? row : row.cells;
                              return (
                                <tr key={rIdx} className="hover:bg-slate-850/50">
                                  {cells.map((cell, cIdx) => (
                                    <td key={cIdx} className="p-2.5 text-slate-300">
                                      <GeneratedParagraphText text={String(cell)} />
                                    </td>
                                  ))}
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {/* Subsections Render */}
                    {sec.subsections && sec.subsections.length > 0 && (
                      <div className="space-y-3 pt-2">
                        {sec.subsections.map((sub, sIdx) => (
                          <div key={sIdx} className="p-3.5 rounded-xl bg-slate-950/70 border border-slate-800/70 space-y-2">
                            <h5 className="text-xs font-bold text-brand-300">
                              {sub.title}
                            </h5>

                            {sub.content && (
                              <p className="text-xs text-slate-300 leading-relaxed">
                                {sub.content}
                              </p>
                            )}

                            {sub.items && (
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs pt-1">
                                {sub.items.map((item, iIdx) => (
                                  <div key={iIdx} className="flex justify-between gap-2 border-b border-slate-800/60 pb-1">
                                    <span className="text-slate-400 font-medium">{item.label}:</span>
                                    <span className="text-slate-200 font-semibold">{item.value}</span>
                                  </div>
                                ))}
                              </div>
                            )}

                            {sub.table && (
                              <div className="overflow-x-auto rounded-lg border border-slate-800 mt-2">
                                <table className="w-full text-left text-xs">
                                  <thead className="bg-slate-900 text-slate-400 uppercase tracking-wider border-b border-slate-800">
                                    <tr>
                                      {sub.table.headers.map((h, i) => (
                                        <th key={i} className="p-2 font-semibold">{h}</th>
                                      ))}
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-800">
                                    {sub.table.rows.map((row, rIdx) => {
                                      const cells = Array.isArray(row) ? row : row.cells;
                                      return (
                                        <tr key={rIdx} className="hover:bg-slate-850/50">
                                          {cells.map((cell, cIdx) => (
                                            <td key={cIdx} className="p-2 text-slate-300">
                                              <GeneratedParagraphText text={String(cell)} />
                                            </td>
                                          ))}
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              </div>
                            )}

                            {sub.figures && sub.figures.length > 0 && (
                              <ul className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1" aria-label={`${sub.title}: diagrams`}>
                                {sub.figures.map((fig, fIdx) => {
                                  const fv = diagramFigureView(fig, sspDiagramImages.images, sspDiagramImages.status);
                                  const viewId = fv.viewId !== null && state.evidenceIndex.some((e) => e.id === fv.viewId) ? fv.viewId : null;
                                  return (
                                    <li key={fIdx}>
                                      <figure className="rounded-lg border border-slate-800 bg-slate-900 p-2 space-y-1.5">
                                        {fv.imageSrc && <img src={fv.imageSrc} alt={fv.alt} className="max-h-48 w-full object-contain rounded bg-white" />}
                                        {fv.placeholder && <p className="text-xs text-slate-400">{fv.placeholder}</p>}
                                        <figcaption className="text-xs text-slate-300"><span className="font-semibold text-white">{fv.caption}</span>{fv.detail && <span className="block text-slate-400 break-all">{fv.detail}</span>}</figcaption>
                                        {viewId !== null && (
                                          <button type="button" onClick={() => viewDiagram(viewId)} aria-label={fv.viewLabel} aria-haspopup="dialog" className={`${SMALL_BUTTON} inline-flex items-center gap-1.5`}>
                                            <Eye className="w-3.5 h-3.5" aria-hidden="true" /><span>{SSP_DIAGRAMS_COPY.view}</span>
                                          </button>
                                        )}
                                      </figure>
                                    </li>
                                  );
                                })}
                              </ul>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB 2: SYSTEM BOUNDARY METADATA FORM */}
          {activeTab === 'metadata' && (
            <div className="max-w-4xl mx-auto bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 space-y-6 shadow-xl">
              <div className="flex items-center justify-between flex-wrap gap-3 pb-4 border-b border-slate-800">
                <div>
                  <h3 id={metaHeadingId} tabIndex={-1} className="text-lg font-bold text-white flex items-center gap-2 focus:outline-none">
                    <Building className="w-5 h-5 text-brand-400" />
                    System Boundary & Governance Specification
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {canEdit
                      ? 'Modifications made here dynamically update the active audit document, live preview, and official cover page.'
                      : 'Read-only: these values come from the program and its SSP metadata. Only a Tenant Owner or Admin can change them.'}
                  </p>
                </div>

                {canEdit && (
                  <button
                    onClick={handleSaveMetadata}
                    className="px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-500 text-white font-bold text-xs flex items-center gap-2 transition-all shadow-md shadow-brand-600/20"
                  >
                    {savedSuccess ? <Check className="w-4 h-4 text-emerald-300" /> : <Save className="w-4 h-4" />}
                    <span>{savedSuccess ? 'Saved to Tenant!' : 'Save & Sync Metadata'}</span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {/* System Name */}
                <div>
                  <label htmlFor={metaId('systemName')} className="block text-xs font-semibold text-slate-300 mb-1.5">
                    System Name / Designation *
                  </label>
                  <input
                    id={metaId('systemName')}
                    disabled={!canEdit}
                    type="text"
                    value={formData.systemName}
                    onChange={(e) => setFormData({ ...formData, systemName: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white focus:border-brand-500 focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed"
                    placeholder="e.g. Defense Contracting Information Network (DCIN)"
                  />
                </div>

                {/* Organization Name */}
                <div>
                  <label htmlFor={metaId('organizationName')} className="block text-xs font-semibold text-slate-300 mb-1.5">
                    Organization / Legal Entity Name *
                  </label>
                  <input
                    id={metaId('organizationName')}
                    disabled={!canEdit}
                    type="text"
                    value={formData.organizationName}
                    onChange={(e) => setFormData({ ...formData, organizationName: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white focus:border-brand-500 focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed"
                    placeholder="e.g. Vanguard Defense Systems, LLC"
                  />
                </div>

                {/* System Owner */}
                <div>
                  <label htmlFor={metaId('systemOwner')} className="block text-xs font-semibold text-slate-300 mb-1.5">
                    System Owner (Formal Authority) *
                  </label>
                  <input
                    id={metaId('systemOwner')}
                    disabled={!canEdit}
                    type="text"
                    value={formData.systemOwner}
                    readOnly
                    aria-describedby={`${metaId('systemOwner')}-hint`}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950/60 border border-slate-800 text-sm text-slate-300 focus:border-brand-500 focus:outline-none cursor-default"
                    placeholder="e.g. Alex Mercer, CMMC CCA (CISO)"
                  />
                  <p id={`${metaId('systemOwner')}-hint`} className="mt-1.5 text-[11px] text-slate-400">
                    Set by the System Owner role in the SSP builder (1.2 Responsible organization and roles).{' '}
                    <button type="button" onClick={() => handleSspGapClick('roles')} className="text-brand-300 hover:text-brand-200 underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 rounded">Open roles</button>
                  </p>
                </div>

                {/* Primary Assessor */}
                <div>
                  <label htmlFor={metaId('primaryAssessor')} className="block text-xs font-semibold text-slate-300 mb-1.5">
                    Primary Assessor / Author *
                  </label>
                  <input
                    id={metaId('primaryAssessor')}
                    disabled={!canEdit}
                    type="text"
                    value={formData.primaryAssessor}
                    onChange={(e) => setFormData({ ...formData, primaryAssessor: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white focus:border-brand-500 focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed"
                    placeholder="e.g. Lead Certified C3PAO Assessor"
                  />
                </div>

                {/* CAGE Code */}
                <div>
                  <label htmlFor={metaId('cageCode')} className="block text-xs font-semibold text-slate-300 mb-1.5">
                    CAGE Code (Commercial & Government Entity)
                  </label>
                  <input
                    id={metaId('cageCode')}
                    disabled={!canEdit}
                    type="text"
                    value={formData.cageCode}
                    onChange={(e) => setFormData({ ...formData, cageCode: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white font-mono uppercase focus:border-brand-500 focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed"
                    placeholder="e.g. 8K3R1"
                  />
                </div>

                {/* SAM.gov Registration Status */}
                <div>
                  <label htmlFor={metaId('samStatus')} className="block text-xs font-semibold text-slate-300 mb-1.5">
                    SAM.gov Registration Status
                  </label>
                  <input
                    id={metaId('samStatus')}
                    disabled={!canEdit}
                    type="text"
                    value={formData.samStatus}
                    onChange={(e) => setFormData({ ...formData, samStatus: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white focus:border-brand-500 focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed"
                    placeholder="e.g. Active"
                  />
                </div>

                {/* Operational Status */}
                <div>
                  <label htmlFor={metaId('operationalStatus')} className="block text-xs font-semibold text-slate-300 mb-1.5">
                    Operational Status
                  </label>
                  <select
                    id={metaId('operationalStatus')}
                    disabled={!canEdit}
                    value={formData.operationalStatus}
                    onChange={(e) => setFormData({ ...formData, operationalStatus: e.target.value as SystemOperationalStatus })}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white focus:border-brand-500 focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    <option value="Operational">Operational (Live Production)</option>
                    <option value="Under Development">Under Development / Assessment</option>
                    <option value="Major Modification">Major Modification</option>
                    <option value="Decommissioning">Decommissioning</option>
                  </select>
                </div>

                {/* Classification Level */}
                <div>
                  <label htmlFor={metaId('classificationLevel')} className="block text-xs font-semibold text-slate-300 mb-1.5">
                    Document Classification Marking
                  </label>
                  <select
                    id={metaId('classificationLevel')}
                    disabled={!canEdit}
                    value={formData.classificationLevel}
                    onChange={(e) => setFormData({ ...formData, classificationLevel: e.target.value as DocumentClassificationLevel })}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white focus:border-brand-500 focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    <option value="UNCLASSIFIED // CUI">UNCLASSIFIED // CUI (Fed/DoD Standard)</option>
                    <option value="CONFIDENTIAL">CONFIDENTIAL (SOC 2 / Corporate Standard)</option>
                    <option value="RESTRICTED // LAW ENFORCEMENT SENSITIVE">RESTRICTED // ePHI (HIPAA Standard)</option>
                    <option value="PROPRIETARY">PROPRIETARY // INTERNAL AUDIT ONLY</option>
                  </select>
                </div>

                {/* Assessment Date */}
                <div>
                  <label htmlFor={metaId('assessmentDate')} className="block text-xs font-semibold text-slate-300 mb-1.5">
                    Assessment Attestation Date
                  </label>
                  <input
                    id={metaId('assessmentDate')}
                    disabled={!canEdit}
                    type="date"
                    value={formData.assessmentDate}
                    onChange={(e) => setFormData({ ...formData, assessmentDate: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white focus:border-brand-500 focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed"
                  />
                </div>
              </div>

              {/* Boundary Description Textarea */}
              <div>
                <label htmlFor={metaId('boundaryDescription')} className="block text-xs font-semibold text-slate-300 mb-1.5">
                  System Boundary & Scope Narrative *
                </label>
                <textarea
                  id={metaId('boundaryDescription')}
                  disabled={!canEdit}
                  rows={4}
                  value={formData.boundaryDescription}
                  onChange={(e) => setFormData({ ...formData, boundaryDescription: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white focus:border-brand-500 focus:outline-none leading-relaxed disabled:opacity-60 disabled:cursor-not-allowed"
                  placeholder="Detail all corporate endpoints, cloud tenants, subnets, firewalls, and data repositories that store, process, or transmit sensitive contract information..."
                />
              </div>

              {/* CSPs & Cloud Infrastructure */}
              <div>
                <label htmlFor={metaId('cloudServiceProviders')} className="block text-xs font-semibold text-slate-300 mb-1.5">
                  Cloud Service Providers (CSPs) & Infrastructure Components
                </label>
                <input
                  id={metaId('cloudServiceProviders')}
                  disabled={!canEdit}
                  type="text"
                  value={formData.cloudServiceProviders}
                  onChange={(e) => setFormData({ ...formData, cloudServiceProviders: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white focus:border-brand-500 focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed"
                  placeholder="e.g. Microsoft 365 GCC High (leave empty if none)"
                />
              </div>

              {/* Principal service commitments (SOC 2 only) */}
              {selectedDocType === 'SOC_2_SYSTEM_DESCRIPTION' && (
                <div>
                  <label htmlFor={metaId('serviceCommitments')} className="block text-xs font-semibold text-slate-300 mb-1.5">
                    Principal service commitments and system requirements
                  </label>
                  <textarea
                    id={metaId('serviceCommitments')}
                    disabled={!canEdit}
                    rows={4}
                    value={formData.serviceCommitments ?? ''}
                    onChange={(e) => setFormData({ ...formData, serviceCommitments: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white focus:border-brand-500 focus:outline-none leading-relaxed disabled:opacity-60 disabled:cursor-not-allowed"
                    placeholder="The commitments made to customers and the system requirements that support them (leave empty if none are recorded)"
                  />
                </div>
              )}
            </div>
          )}

          {/* TAB 3: POA&M (#278 grouped and filtered on screen; #274 vulnerability items). Exports always list every entry. */}
          {activeTab === 'poam' && (
            <PoamWorkspace key={activeProgram?.id ?? 'no-program'} entries={compiledDoc.poamEntries ?? []} framework={activeFramework}
              frameworkControls={frameworkControls} vm={vmPoam} controlPoam={controlPoam} osLifecycle={deviceLifecycle} osExportCount={osPoamEntries.length} vmEntries={vmEntries} programs={programs} onExportCsv={handleExportPoamCsv}
              onNavigateAway={embedded ? undefined : onClose} />
          )}

          {/* TAB 4: SPRS SCORE AND CONTROL MATRIX */}
          {activeTab === 'sprs' && sprsApplies && sprsResult && (
            <div className="max-w-4xl mx-auto space-y-6 animate-fadeIn">
              <SspGateBanner sprs={sprsResult} />

              {/* Executive Score Card */}
              <div className="p-6 sm:p-8 rounded-3xl bg-slate-900 border border-slate-800 shadow-2xl space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-5">
                  <div>
                    <div className="flex items-center gap-2 mb-1">
                      <span className="badge px-2.5 py-0.5 rounded-full text-xs font-mono font-bold bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 uppercase tracking-wider">
                        DFARS 252.204-7019 / 7020
                      </span>
                      <span className="badge px-2 py-0.5 rounded-full text-xs font-mono text-slate-400 bg-slate-800">
                        NIST SP 800-171 Rev 2
                      </span>
                    </div>
                    <h3 className="text-xl font-black text-white tracking-tight">
                      DoD Supplier Performance Risk System (SPRS) Score
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Official scoring methodology calculated for CAGE Code <strong>{formData.cageCode}</strong>.
                    </p>
                  </div>

                  {/* Primary Score Pill */}
                  <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 flex items-center gap-4 text-right sm:text-center">
                    <div>
                      <span className="text-xs font-mono uppercase text-slate-400 block">SPRS Score</span>
                      <span className={`${sprsResult.score === null ? 'text-2xl' : 'text-3xl'} font-black font-mono tracking-tight ${
                        sprsResult.score === null
                          ? 'text-amber-400'
                          : sprsResult.score >= 100
                          ? 'text-emerald-400'
                          : sprsResult.score >= 70
                          ? 'text-cyan-400'
                          : sprsResult.score >= 0
                          ? 'text-amber-400'
                          : 'text-rose-400'
                      }`}>
                        {formatSprsScore(sprsResult)}
                      </span>
                    </div>
                    <div className="h-10 w-px bg-slate-800" />
                    <div>
                      <span className="text-xs font-mono uppercase text-slate-400 block">Maximum</span>
                      <span className="text-3xl font-black font-mono text-slate-400">/ 110</span>
                    </div>
                  </div>
                </div>

                {/* Score Breakdown Metrics Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-3.5 rounded-xl bg-slate-950/80 border border-slate-800 text-center">
                    <span className="text-xs uppercase font-bold text-slate-400 block">Evaluated Controls</span>
                    <span className="text-xl font-extrabold text-white font-mono mt-0.5 block">{sprsResult.totalControls}</span>
                    <span className="text-xs text-slate-400">Total Requirements</span>
                  </div>
                  <div className="p-3.5 rounded-xl bg-emerald-950/20 border border-emerald-500/30 text-center">
                    <span className="text-xs uppercase font-bold text-emerald-400 block">Implemented</span>
                    <span className="text-xl font-extrabold text-emerald-400 font-mono mt-0.5 block">{sprsResult.metCount}</span>
                    <span className="text-xs text-emerald-300">0 Point Deductions</span>
                  </div>
                  <div className="p-3.5 rounded-xl bg-amber-950/20 border border-amber-500/30 text-center">
                    <span className="text-xs uppercase font-bold text-amber-400 block">In Progress</span>
                    <span className="text-xl font-extrabold text-amber-400 font-mono mt-0.5 block">{sprsResult.inProgressCount}</span>
                    <span className="text-xs text-amber-300">POA&M Remediation</span>
                  </div>
                  <div className="p-3.5 rounded-xl bg-rose-950/20 border border-rose-500/30 text-center">
                    <span className="text-xs uppercase font-bold text-rose-400 block">Total Deductions</span>
                    <span className="text-xl font-extrabold text-rose-400 font-mono mt-0.5 block">-{sprsResult.totalDeductions}</span>
                    <span className="text-xs text-rose-300">Points Subtracted</span>
                  </div>
                </div>

                {/* Deficiency Point Categories */}
                <div className="space-y-3">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                    Deficiencies Breakdown by DoD Point Weight
                  </h4>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {/* 5-Point Deductions */}
                    <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-rose-400">Critical 5-Point Deductions</span>
                        <span className="badge text-xs font-mono px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 font-bold">
                          {sprsResult.deductionsByWeight.fivePoint.length} Controls
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 leading-relaxed">
                        High-impact basic requirements (access control, cryptography, MFA, boundary firewalls).
                      </p>
                      <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto pt-1">
                        {sprsResult.deductionsByWeight.fivePoint.length === 0 ? (
                          <span className="text-xs text-emerald-400 font-mono">None (100% Satisfied)</span>
                        ) : (
                          sprsResult.deductionsByWeight.fivePoint.map(id => (
                            <span key={id} className="badge text-xs font-mono px-1.5 py-0.5 rounded bg-rose-500/10 text-rose-300 border border-rose-500/20" title={cmmcDisplayId(id, 'CMMC_L2') !== id ? `Stored as ${id}` : undefined}>
                              {cmmcDisplayId(id, 'CMMC_L2')}
                            </span>
                          ))
                        )}
                      </div>
                    </div>

                    {/* 3-Point Deductions */}
                    <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-amber-400">Intermediate 3-Point Deductions</span>
                        <span className="badge text-xs font-mono px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 font-bold">
                          {sprsResult.deductionsByWeight.threePoint.length} Controls
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 leading-relaxed">
                        Derived requirements (audit log review, configuration control, password complexity).
                      </p>
                      <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto pt-1">
                        {sprsResult.deductionsByWeight.threePoint.length === 0 ? (
                          <span className="text-xs text-emerald-400 font-mono">None (100% Satisfied)</span>
                        ) : (
                          sprsResult.deductionsByWeight.threePoint.map(id => (
                            <span key={id} className="badge text-xs font-mono px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/20" title={cmmcDisplayId(id, 'CMMC_L2') !== id ? `Stored as ${id}` : undefined}>
                              {cmmcDisplayId(id, 'CMMC_L2')}
                            </span>
                          ))
                        )}
                      </div>
                    </div>

                    {/* 1-Point Deductions */}
                    <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-slate-300">Standard 1-Point Deductions</span>
                        <span className="badge text-xs font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 font-bold">
                          {sprsResult.deductionsByWeight.onePoint.length} Controls
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 leading-relaxed">
                        Procedural specifications (visitor logs, training records, physical access badges).
                      </p>
                      <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto pt-1">
                        {sprsResult.deductionsByWeight.onePoint.length === 0 ? (
                          <span className="text-xs text-emerald-400 font-mono">None (100% Satisfied)</span>
                        ) : (
                          sprsResult.deductionsByWeight.onePoint.map(id => (
                            <span key={id} className="badge text-xs font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700" title={cmmcDisplayId(id, 'CMMC_L2') !== id ? `Stored as ${id}` : undefined}>
                              {cmmcDisplayId(id, 'CMMC_L2')}
                            </span>
                          ))
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Direct Exporter Actions Bar */}
                <div className="pt-4 border-t border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-3">
                  <div className="text-xs text-slate-400 flex items-center gap-2">
                    <Info className="w-4 h-4 text-cyan-400 shrink-0" aria-hidden="true" />
                    <span>{CONTROL_MATRIX_CSV_NOTE} The SPRS record is a summary for your files: enter the score in SPRS yourself.</span>
                  </div>

                  <div className="flex items-center gap-2.5 w-full sm:w-auto">
                    <button
                      onClick={handleDownloadControlMatrix}
                      className="flex-1 sm:flex-none px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-750 text-cyan-300 border border-cyan-500/40 text-xs font-bold flex items-center justify-center gap-2 transition-all shadow-sm"
                    >
                      <FileSpreadsheet className="w-4 h-4" />
                      <span>Download control matrix (CSV)</span>
                    </button>

                    <button
                      onClick={handleDownloadSprs}
                      className="btn-primary flex-1 sm:flex-none px-4 py-2 rounded-xl text-xs flex items-center justify-center gap-2"
                    >
                      <Download className="w-4 h-4" />
                      <span>Download SPRS Record (JSON)</span>
                    </button>
                  </div>
                </div>

              </div>

              {/* #362: the scores recorded as submitted to SPRS */}
              <SprsSubmissionsPanel
                status={sprsSubs.status}
                submissions={sprsSubs.submissions}
                approvedVersions={sspVersions.versions.filter((v) => v.status === 'APPROVED')}
                role={currentRole}
                archived={archived}
                currentScore={sprsResult.score}
                today={todayIso()}
                onRetry={() => { void sprsSubs.reload(); }}
                onRecord={async (input) => {
                  try { await sprsSubs.record(input); return { ok: true }; } catch (e) { return { ok: false, ...sprsRecordFailure(e) }; }
                }}
                onVoid={async (id) => {
                  try { await sprsSubs.voidOne(id); return null; } catch (e) { return sspRecordErrorText(e, 'The submission could not be voided. Try again.'); }
                }}
              />

            </div>
          )}

          {/* TAB 4 (other frameworks): control matrix export only, SPRS scoring is CMMC Level 2 only */}
          {activeTab === 'sprs' && !sprsApplies && (
            <div className="max-w-4xl mx-auto space-y-6 animate-fadeIn">
              <section aria-labelledby={matrixHeadingId} className="p-6 sm:p-8 rounded-3xl bg-slate-900 border border-slate-800 shadow-2xl space-y-5">
                <div className="border-b border-slate-800 pb-5">
                  <span className="badge px-2.5 py-0.5 rounded-full text-xs font-mono font-bold bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 uppercase tracking-wider">{frameworkDef.shortName}</span>
                  <h3 id={matrixHeadingId} className="text-xl font-black text-white tracking-tight mt-2">Control matrix (CSV)</h3>
                  <p className="text-xs text-slate-400 mt-0.5">One row for each of the {frameworkControls.length} controls of this program. {CONTROL_MATRIX_CSV_NOTE}</p>
                </div>
                <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-300 leading-relaxed">
                  <Info className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <p>SPRS scoring applies only to CMMC Level 2 (NIST SP 800-171), so there is no SPRS score for {frameworkDef.name}.</p>
                </div>
                <div className="space-y-2">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300">What the CSV contains</h4>
                  <ul className="list-disc pl-5 text-xs text-slate-400 space-y-1 leading-relaxed">
                    {controlMatrixCsvNotes(activeFramework).map((t) => <li key={t}>{t}</li>)}
                  </ul>
                </div>
                <div className="pt-4 border-t border-slate-800 flex justify-end">
                  <button type="button" onClick={handleDownloadControlMatrix}
                    className="w-full sm:w-auto px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-750 text-cyan-300 border border-cyan-500/40 text-xs font-bold flex items-center justify-center gap-2 transition-all shadow-sm">
                    <FileSpreadsheet className="w-4 h-4" aria-hidden="true" />
                    <span>Download control matrix (CSV)</span>
                  </button>
                </div>
              </section>
            </div>
          )}

          {/* #361: the saved versions of the SSP */}
          {activeTab === 'versions' && (
            <SspRevisionHistory
              status={sspVersions.status}
              versions={sspVersions.versions}
              role={currentRole}
              archived={archived}
              isSspSelected={selectedDocType === 'NIST_SP_800_18_SSP'}
              frameworkShortName={(id) => (FRAMEWORK_REGISTRY as Record<string, { shortName: string } | undefined>)[id]?.shortName ?? id}
              onRetry={() => { void sspVersions.reload(); }}
              onApprove={async (n) => {
                try { await sspVersions.approve(n); return null; } catch (e) { return sspRecordErrorText(e, 'The version could not be approved. Try again.'); }
              }}
              onDelete={async (n) => {
                try { await sspVersions.remove(n); return null; } catch (e) { return sspRecordErrorText(e, 'The version could not be deleted. Try again.'); }
              }}
            />
          )}

        </div>

        <ErrorNotice message={jsonExportError} className="mx-5 mb-3 shrink-0" />
        <ErrorNotice message={docxExportError} className="mx-5 mb-3 shrink-0" />
        <ErrorNotice message={saveVersionError} className="mx-5 mb-3 shrink-0" />
        {savedVersion && (() => {
          const n = savedVersionNotice(savedVersion.response);
          return (
            <div role="status" data-testid="ssp-version-saved" className="mx-5 mb-3 shrink-0 rounded-xl border border-cyan-500/30 bg-cyan-500/10 p-3 text-xs text-cyan-100 space-y-2">
              <p className="font-semibold">{n.title}</p>
              <p>{n.stored}</p>
              <p>{SSP_RECORDS_COPY.keepFile}</p>
              {n.differsText && (
                <p className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2 text-amber-200">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
                  {n.differsText}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={handleDownloadSavedVersion} className={SMALL_BUTTON}>{SSP_RECORDS_COPY.downloadExact}</button>
                <button type="button" onClick={() => setActiveTab('versions')} className={SMALL_BUTTON}>{SSP_RECORDS_COPY.viewHistory}</button>
                <button type="button" onClick={() => setSavedVersion(null)} className={SMALL_BUTTON}>{SSP_RECORDS_COPY.dismiss}</button>
              </div>
            </div>
          );
        })()}

        {/* #363: a tailored SSP says so next to the export buttons on every tab, and offers the way back */}
        {selectedDocType === 'NIST_SP_800_18_SSP' && (
          <SspReportEditionNotice options={sspOptions} saveBlocked={saveVersion.show} fromSavedDefault={sspFromSavedDefault} onReset={handleResetSspOptions} className="mx-5 mb-3 shrink-0" />
        )}

        {/* Export readiness (#151): advisory, never blocks an export, never echoes values */}
        <div role="status" data-testid="export-readiness"
          className={`mx-5 mb-3 shrink-0 flex items-start gap-2 rounded-xl border p-3 text-xs ${requiredGapCount > 0 ? 'border-amber-500/30 bg-amber-500/10 text-amber-200' : 'border-slate-800 bg-slate-900 text-slate-300'}`}>
          {exportGaps.length === 0 ? (
            <><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" /><span>All recorded values are present.</span></>
          ) : (
            <>
              {requiredGapCount > 0
                ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
                : <Info className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" aria-hidden="true" />}
              <div className="space-y-2 min-w-0">
                <p>
                  {exportGaps.length === 1 ? '1 value is' : `${exportGaps.length} values are`} not recorded, so this document will print "not recorded" there. Exporting is still allowed.
                  {canEdit ? ' Select a value to fill it in on Boundary Metadata or in the SSP builder.' : ' You have read-only access: ask a Tenant Owner or Admin to record these values.'}
                </p>
                <ul className="flex flex-wrap gap-1.5" aria-label="Values not recorded">
                  {exportGaps.map((gap) => (
                    <li key={gap.field}>
                      <button type="button" onClick={() => { const t = exportGapTarget(gap); if (t.kind === 'ssp') handleSspGapClick(t.section); else handleGapClick(t.field); }}
                        className={`px-2.5 py-1 rounded-lg border text-xs font-semibold flex items-center gap-1.5 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${gap.advisory ? 'border-dashed border-slate-600 bg-slate-900 text-slate-300 hover:bg-slate-800' : 'border-amber-500/40 bg-slate-900 text-amber-200 hover:bg-slate-800'}`}>
                        <Edit3 className="w-3 h-3" aria-hidden="true" />
                        <span>{gap.label}</span>
                        <span className="font-normal text-slate-400">{gap.advisory ? '(optional for this document)' : '(required)'}</span>
                        {gap.sspSection || gap.field === 'systemOwner' ? <span className="sr-only"> (opens the SSP builder)</span> : null}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            </>
          )}
        </div>

        {/* #304: the recorded control POA&M fields are still loading or failed to load: the POA&M would print Not recorded for them without saying why */}
        {selectedDocType === 'POAM' && activeTab !== 'poam' && controlPoamNotice && (
          <div role="status" data-testid="control-poam-notice" className="mx-5 mb-3 shrink-0 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
            <span className="flex-1">{controlPoamNotice.text}</span>
            {controlPoamNotice.retry && (
              <button type="button" onClick={() => { void controlPoam.reload(); }} className="shrink-0 px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors">Retry</button>
            )}
          </div>
        )}

        {/* #245: the accepted end-of-life POA&M items are still loading or failed to load: an export would leave them out without saying why */}
        {selectedDocType === 'POAM' && activeTab !== 'poam' && osPoamNotice && (
          <div role="status" data-testid="os-poam-notice" className="mx-5 mb-3 shrink-0 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
            <span className="flex-1">{osPoamNotice.text}</span>
            {osPoamNotice.retry && (
              <button type="button" onClick={retryOsLifecycle} className="shrink-0 px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors">Retry</button>
            )}
          </div>
        )}

        {/* Modal Bottom Action Footer */}
        <div className="px-5 py-4 border-t border-slate-800 bg-slate-950 flex flex-col sm:flex-row items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <Sparkles className="w-4 h-4 text-brand-400" />
            <span>
              Compiled for <strong>{currentTenant.name}</strong>{activeProgram ? <> • Program: <strong>{activeProgram.name}</strong></> : null} • Framework: <strong>{frameworkDef.name}</strong>
            </span>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap justify-end w-full sm:w-auto">
            {/* Download POA&M CSV */}
            {((compiledDoc.poamEntries?.length ?? 0) + vmEntries.length + osPoamEntries.length) > 0 && (
              <button
                onClick={handleExportPoamCsv}
                className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold flex items-center gap-1.5 transition-colors"
                title="Download standard POA&M spreadsheet table (.csv)"
              >
                <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
                <span className="hidden md:inline">Export POA&M (CSV)</span>
              </button>
            )}

            {/* Download inventory CSV */}
            {isInventoryDocumentType(selectedDocType) && (
              <button
                onClick={handleDownloadInventory}
                className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold flex items-center gap-1.5 transition-colors"
                title="Download the inventory table (.csv)"
              >
                <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
                <span className="hidden md:inline">Download CSV</span>
              </button>
            )}

            {/* Export JSON Audit Package */}
            <button
              type="button"
              onClick={handleExportJson}
              disabled={isExportingJson}
              aria-busy={isExportingJson || undefined}
              className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-60"
              title="Export machine-readable JSON package with SHA-256 integrity checksum"
            >
              <FileCode className="w-4 h-4 text-indigo-400" />
              <span>Export Package (JSON)</span>
            </button>

            {/* Print / Save as PDF */}
            <button
              onClick={handlePrint}
              className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold flex items-center gap-1.5 transition-colors"
              title="Open print dialog or save as PDF"
            >
              <Printer className="w-4 h-4 text-amber-400" />
              <span>Print / Save PDF</span>
            </button>

            {/* Download as an editable Word document */}
            <button
              type="button"
              onClick={handleDownloadDocx}
              disabled={isExportingDocx}
              aria-busy={isExportingDocx || undefined}
              className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-60"
              title="Download an editable Word document (.docx)"
            >
              <FileText className="w-4 h-4 text-sky-400" aria-hidden="true" />
              <span>{isExportingDocx ? 'Preparing Word…' : 'Download Word (.docx)'}</span>
            </button>

            {/* Save the SSP as a version (#361): its fingerprint, not its text */}
            {saveVersion.show && (
              <button
                type="button"
                onClick={() => { void handleSaveVersion(); }}
                disabled={saveVersion.disabled}
                aria-busy={savingVersion || undefined}
                title={saveVersion.hint}
                className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-cyan-200 border border-cyan-500/40 text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-60"
              >
                {savingVersion ? <Loader2 className="w-4 h-4 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Save className="w-4 h-4" aria-hidden="true" />}
                <span>{savingVersion ? SSP_RECORDS_COPY.saving : SSP_RECORDS_COPY.saveButton}</span>
                <span className="sr-only">{saveVersion.hint}</span>
              </button>
            )}

            {/* Download Official Document (HTML) */}
            <button
              type="button"
              ref={downloadButtonRef}
              onClick={handleDownloadHtml}
              className="btn-primary px-4 py-2 rounded-xl text-xs flex items-center gap-2"
              title="Download official self-contained HTML audit document"
            >
              <Download className="w-4 h-4" />
              <span>Download Official Document</span>
            </button>
          </div>
        </div>

      </div>
  );

  // ── Embedded mode: render inline without modal chrome ──
  if (embedded) {
    return innerContent;
  }

  // ── Modal mode: wrapped in fixed overlay ──
  if (!isOpen) return null;

  return (
    <DialogOverlay onClose={onClose} className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/85 backdrop-blur-md animate-fadeIn">
      {innerContent}
    </DialogOverlay>
  );
};

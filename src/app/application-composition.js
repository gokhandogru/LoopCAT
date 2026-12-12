import { buildTmBatchContexts } from "../features/editor/tm-batch-contexts.js";
import { runProjectOperation } from "../features/editor/project-operation.js";
// eslint-disable-next-line no-unused-vars -- LANGUAGE_CODES is consumed by the isolated workflow driver injected during its test build.
import { LANGUAGE_ENTRIES, LANGUAGE_CODES, LANGUAGE_ALIAS_CODES } from "../i18n/language-catalog.js";
import { createExchangeHost } from "../features/exchange/host.js";
import { installSpelling } from "../features/spelling/host.js";
import { createResourceLibraryController } from "../features/resources/resource-library-controller.js";
import { createResourceTransferService } from "../features/resources/resource-transfer-service.js";
import { createResourceUi } from "../features/resources/resource-ui.js";
import { SENSITIVE_TEXT_VALUE_PATTERN } from "../security/sensitive-value-pattern.js";
import { installSourceTermContextMenu } from "../features/editor/source-term-context-menu.js";
import { createInspectorSegmentInfo } from "../features/editor/inspector-segment-info.js";
import { createMatchContextMenu } from "../ui/match-context-menu.js";
import { createAiConsentDialog } from "../ui/ai-consent-dialog.js";
import { createTmBulkUpdateController } from "../features/editor/tm-bulk-update-controller.js";
import { createFileLifecycleService } from "../features/projects/file-lifecycle-service.js";
import { prepareXliffResegmentation } from "../features/import-export/resegment-xliff.js";
import { createFileManagementController } from "../features/projects/file-management-controller.js";
import { createProductivityBatch } from "../features/productivity/batch.js";
import { createProductivityTools } from "../features/productivity/tools.js";
import { installDelivery } from "../features/productivity/delivery.js";
import { installClientTools } from "../features/productivity/clients.js";
import { recoveryFile } from "../features/import-export/document-fidelity.js";
import { extendedChecks, unresolved } from "../features/productivity/consistency.js";
import { createWorkspaceToolbarController } from "../ui/workspace-toolbar-controller.js";
import { installWorkspaceShell } from "../ui/workspace-shell-controller.js";
import { linguistics } from "../features/linguistics/core.js";
import { createBatchImportController } from "../features/import-export/batch-import-controller.js";
import { createMultilingualExcelImportDialog } from "../features/import-export/multilingual-excel-import-dialog.js";
import { createStatisticsController } from "../features/statistics/statistics-controller.js";
import { createSegmentSelectionStore } from "../features/editor/segment-selection-store.js";
/* eslint-disable no-use-before-define -- Composition preserves call-time adapters to later checked boundaries. */
/* eslint-disable no-unused-vars -- The isolated workflow driver consumes test-only lexical bindings at build time. */
import { createReliabilityControls } from "./reliability-controls.js";
import { createVerifiedOutputService } from "../features/import-export/verified-output-service.js";
import { installProductivityReview } from "../features/quality/productivity-review.js";
import { createCommandPersistenceService } from "../features/editor/command-persistence-service.js";
import { createRecentProjectCache } from "../features/projects/recent-project-cache.js";
import { sortProjects } from "../features/projects/project-order.js";
import { installSubtitleController } from "../features/editor/subtitle-controller.js";
import { installSegmentContext } from "../features/editor/context-controller.js";
import { installTutorialInvitation } from "../features/workspace/tutorial-invitation-controller.js";
import { createAssignmentPackageService } from "../features/assignments/assignment-package-service.js";
import { createAssignmentService } from "../features/assignments/assignment-service.js";
import {
  createPackageWireService,
  readExchangePackage,
  writeExchangePackage,
  cancelPackageJobs
} from "../features/assignments/package-exchange-client.js";
import {
  createAssignmentController,
  installAssignmentWorkflowApi
} from "../features/assignments/assignment-controller.js";

function tmDocumentContextKey(segment, documentIndex = -1) {
  const explicit = String(segment?.contextKey || "").trim();
  if (explicit) return explicit;
  const documentName = String(segment?.documentName || segment?.documentId || "").trim();
  const stableIndex = Number.isFinite(Number(segment?.index)) ? Number(segment.index) : documentIndex;
  return documentName && stableIndex >= 0 ? `${documentName}#${stableIndex}` : documentName;
}

export function installApplicationComposition({ appRuntime, browserGlobals, compatibilityModules, window }) {
  const {
    Blob,
    Date,
    Intl,
    URL,
    caches,
    clearInterval,
    clearTimeout,
    console,
    crypto,
    document,
    fetch,
    localStorage,
    navigator,
    performance,
    requestAnimationFrame,
    sessionStorage,
    setInterval,
    setTimeout,
    structuredClone
  } = browserGlobals;
  const storageApi = compatibilityModules.storage;
  const encodingApi = compatibilityModules.encoding;
  const xliffApi = compatibilityModules.xliff;
  const { buildBilingualDocx, buildTargetDocx, detectProtectedTags, extractDocxSegments } = compatibilityModules.docx;
  const {
    appendProjectSegments,
    appendProjectSegmentsAndUpdateProject,
    createResource,
    createProject,
    deleteProject,
    deleteProjectDocument,
    deleteSegment,
    getProjectSegments,
    listResources,
    listProjects,
    duplicateResource,
    renameResource,
    setResourceArchived,
    replaceProjectSegments,
    saveSegment: saveSegmentRecord,
    saveSegments: saveSegmentRecords,
    saveSegmentStructure,
    updateProject
  } = compatibilityModules.project;
  const {
    bulkPut,
    constants: storageConstants,
    createPortableSanitizerContext,
    exportAllData,
    getAll,
    getAllByIndex,
    importAllData,
    importProjectPackageRecords,
    listActivityEvents,
    makeId,
    recordActivityEvent,
    sanitizePortableValue
  } = storageApi;
  const {
    confirmSegmentWithMainTm,
    restoreSegmentWithMainTm,
    deleteTmEntry,
    deleteTmEntries,
    getTmMatchCandidates,
    getTmMatchCandidateBatches,
    findTmFragments,
    searchTmEntries,
    importTmEntries,
    listTmEntries,
    rebuildAllTmIndexes,
    saveTmEntry,
    scoreTmEntries,
    updateTmEntry
  } = compatibilityModules.tm;
  const { buildTmx, parseTmx, parseTmxAsync } = compatibilityModules.tmx;
  const {
    deleteTerm,
    deleteTerms,
    findTerms,
    importTerms,
    listTerms,
    parseTermList,
    parseTermWorkbook,
    rebuildAllTermIndexes,
    saveTerm,
    saveTermPair,
    termRanges,
    updateTerm
  } = compatibilityModules.termbase;
  const { buildTbx, parseTbx, parseTbxAsync } = compatibilityModules.tbx;
  const { buildTargetXliff, buildXliff, buildXliff22, parseXliffFile, xliffMimeType } = xliffApi;
  const { buildLocalizationFile, parseLocalizationFile, inspectMultilingualExcel } = compatibilityModules.localization;
  const { runQaChecks } = compatibilityModules.qa;
  const {
    validateProjectPackage: validatePackage,
    validateBackupFile,
    planDeliveryExport,
    validateExportReadiness,
    reportCount,
    reportSummary
  } = compatibilityModules.validation;
  const { analyzeProject } = compatibilityModules.analysis;
  const {
    buildQualityPassportData,
    buildRiskQueue,
    defaultQualityProfile,
    qualityCategoryLabel: baseQualityCategoryLabel,
    scoreSegment
  } = compatibilityModules.quality;
  const {
    DEFAULT_LOCAL_AI_MODEL,
    GEMINI_DEFAULT_MODEL,
    LOCAL_AI_PROVIDER_PRESETS,
    OPENAI_DEFAULT_MODEL,
    OPENAI_DEFAULT_BASE_URL,
    OLLAMA_CLOUD_BASE_URL,
    OLLAMA_DEFAULT_BASE_URL,
    OPUS_CAT_DEFAULT_BASE_URL,
    aiCommandService,
    aiProviderRegistry,
    browserAppearsOffline,
    buildAiReviewPrompt,
    buildDraftAdaptationPrompt,
    buildProjectBriefPrompt,
    buildStylePolishPrompt,
    buildTagRepairPrompt,
    buildTargetVariantsPrompt,
    buildTerminologyApplicationPrompt,
    buildTerminologyExtractionPrompt,
    buildTranslateGemmaPrompt,
    normalizedProviderBaseUrl,
    ollamaApiUrl,
    opusCatApiUrl,
    openAiApiUrl,
    deepSeekApiUrl,
    deeplApiUrl,
    geminiApiUrl,
    anthropicApiUrl,
    cohereApiUrl,
    mistralApiUrl,
    xAiApiUrl,
    perplexityApiUrl,
    groqApiUrl,
    togetherApiUrl,
    openRouterApiUrl,
    huggingFaceApiUrl,
    deepInfraApiUrl,
    fireworksApiUrl,
    azureOpenAiApiUrl,
    openAiCompatibleApiUrl,
    isOpenAiProvider,
    isOllamaCloudBaseUrl,
    isAllowedOpenAiCompatibleHostedBaseUrl,
    localAiProviderPresetById,
    localAiProviderPresetForSettings,
    localAiProviderNeedsApiKey,
    localAiProviderSharesExternally,
    localAiProviderGuidance,
    localAISettingsStore,
    openAiSuggestion,
    parseAiReviewRisk,
    preTranslationService
  } = compatibilityModules.ai;
  const workerClient = compatibilityModules.workerClient;
  const workspaceStorage = compatibilityModules.workspaceStorage;
  const uiI18n = compatibilityModules.i18n;
  const applicationTextSafetyService = appRuntime.featureFactories.createApplicationTextSafetyService({
    patterns: { sensitiveValue: SENSITIVE_TEXT_VALUE_PATTERN }
  });
  const projectNameService = appRuntime.featureFactories.createProjectNameService({
    redaction: { sanitize: applicationTextSafetyService.redactSensitiveText },
    storage: {
      getItem: (key) => localStorage.getItem(key),
      setItem: (key, value) => localStorage.setItem(key, value),
      removeItem: (key) => localStorage.removeItem(key)
    },
    identity: {
      available: () => Boolean(window.LoopCATDesktop?.getCreatorIdentity),
      read: () => window.LoopCATDesktop.getCreatorIdentity()
    },
    storageKey: "loopcat.creatorName",
    logger: console
  });
  const uiLocalizationService = appRuntime.featureFactories.createUiLocalizationService({
    i18n: uiI18n,
    documentElement: document.documentElement,
    escapeHtml: applicationTextSafetyService.escapeHtml,
    confirm: (message) => window.confirm(message),
    alert: (message) => window.alert(message)
  });
  let importExportController;
  let segmentGridPresentationController = null;
  const applicationValidationPresentationController =
    appRuntime.featureFactories.createApplicationValidationPresentationController({
      redaction: { sanitize: applicationTextSafetyService.redactSensitiveText },
      reports: { summary: reportSummary, count: reportCount },
      state: {
        setLast: (report) => {
          state.lastValidationReport = report;
        }
      },
      localization: uiLocalizationService,
      presentation: {
        render: (model) => importExportController?.renderValidation?.(model)
      }
    });
  const applicationDateTimeService = appRuntime.featureFactories.createApplicationDateTimeService({
    localization: uiLocalizationService,
    locale: { get: () => uiI18n?.getLocale?.() },
    formatter: { create: (locale, options) => new Intl.DateTimeFormat(locale, options) },
    date: { create: (value) => new Date(value) }
  });
  const qualityPresentationService = appRuntime.featureFactories.createQualityPresentationService({
    localization: uiLocalizationService,
    baseCategoryLabel: baseQualityCategoryLabel
  });
  function focusQualityFinding() {
    verticalFeatureState?.inspector?.closeForNavigation();
    targetEditController.focusActive();
  }
  const qaResultsController = appRuntime.featureFactories.createQaResultsController({
    session: {
      getQaChecks: () => editorSessionStore.getQaChecks(),
      getSegments: () => editorSessionStore.getSegments()
    },
    getRoot: () => els.qaResults,
    dom: {
      createElement: (tagName) => document.createElement(tagName),
      createDocumentFragment: () => document.createDocumentFragment()
    },
    localization: uiLocalizationService,
    escapeHtml: applicationTextSafetyService.escapeHtml,
    replaceSafeHtml: (...args) => appRuntime.safeHtml.replace(...args),
    navigation: { select: (index) => segmentNavigationController.select(index) },
    presentation: { renderSegments: (...args) => segmentGridPresentationController.render(...args) },
    focus: { target: focusQualityFinding }
  });
  const reportPresentationService = appRuntime.featureFactories.createReportPresentationService({
    localization: uiLocalizationService,
    escapeHtml: applicationTextSafetyService.escapeHtml,
    redactSensitiveText: applicationTextSafetyService.redactSensitiveText,
    qualityCategoryName: qualityPresentationService.category,
    qaCheckMessage: qaResultsController.message,
    qaCheckFixHint: qaResultsController.fixHint
  });
  const reportDocumentCompositionService = appRuntime.featureFactories.createReportDocumentCompositionService({
    localization: uiLocalizationService,
    presentation: reportPresentationService,
    escapeHtml: applicationTextSafetyService.escapeHtml,
    redactSensitiveText: applicationTextSafetyService.redactSensitiveText,
    defaultQualityProfile,
    sanitizeValidationReportForDisplay: applicationValidationPresentationController.sanitize,
    languagePairDisplay: (...args) => languageInputService.pairDisplay(...args),
    formatDateTime: applicationDateTimeService.dateTime,
    qualityLabel: qualityPresentationService.profile,
    qualityCategoryName: qualityPresentationService.category,
    qualityRiskLevelLabel: qualityPresentationService.riskLevel
  });
  const focusController = compatibilityModules.focusController.createFocusController();
  const replaceSafeHtml = appRuntime.safeHtml.replace;
  const aiProviderService = appRuntime.featureFactories.createAiProviderService(aiProviderRegistry);
  const applicationStore = appRuntime?.store;
  const applicationNavigation = appRuntime?.navigation;
  const APP_NAME = "LoopCAT";
  const LEGACY_APP_NAME = "CatHan";
  const { openAi: OPENAI_KEY_STORAGE, localAiLegacy: LOCAL_AI_KEY_STORAGE } =
    appRuntime.featureFactories.aiCredentialStorageKeys;

  const SEGMENT_ROW_HEIGHT = 118;
  const SEGMENT_ROW_BUFFER = 8;
  const TM_PRETRANSLATE_BATCH_SIZE = 100;
  const MAX_PORTABLE_JSON_BYTES = 50 * 1024 * 1024;
  const MAX_PROJECT_IMPORT_BYTES = 100 * 1024 * 1024;
  const MAX_RESOURCE_IMPORT_BYTES = 100 * 1024 * 1024;
  const STORAGE_LOW_SPACE_BYTES = 250 * 1024 * 1024;
  const STORAGE_HIGH_USAGE_RATIO = 0.9;
  const XLIFF_DOCUMENT_TYPES = new Set(["xlf", "xliff", "sdlxliff"]);
  const LOCALIZATION_EXPORT_TYPES = new Set([
    "tmx",
    "docm",
    "dotx",
    "dotm",
    "xlsx",
    "xlsm",
    "xltx",
    "xltm",
    "pptx",
    "pptm",
    "ppsx",
    "ppsm",
    "potx",
    "potm",
    "odp",
    "otp",
    "ods",
    "ots",
    "odt",
    "ott",
    "html",
    "htm",
    "xhtml",
    "md",
    "markdown",
    "xlf",
    "xliff",
    "sdlxliff",
    "po",
    "pot",
    "ttx",
    "txml",
    "xini",
    "mif",
    "idml",
    "icml",
    "dita",
    "csv",
    "tsv",
    "xml",
    "dtd",
    "json",
    "yaml",
    "yml",
    "php",
    "properties",
    "ts",
    "resx",
    "wix",
    "strings",
    "srt",
    "vtt",
    "sbv",
    "txt"
  ]);

  const DEFAULT_LANGUAGE_PAIRS = [
    ["en", "tr"],
    ["ca", "tr"],
    ["es", "tr"],
    ["fr", "tr"],
    ["de", "tr"],
    ["en", "es"]
  ];

  const LOOPCAT_TEST_BUILD = window.location.hash === "#app-workflow-test";
  if (LOOPCAT_TEST_BUILD) window.__loopcatTestBuild = true;
  const CONFIRM_FAILURE_TEST_FLAG = Symbol("confirm-failure-test");
  const CONFIRM_POST_SAVE_FAILURE_TEST_FLAG = Symbol("confirm-post-save-failure-test");
  const SAVE_TM_FAILURE_TEST_FLAG = Symbol("save-tm-failure-test");
  const AUTOSAVE_SAVE_FAILURE_TEST_FLAG = Symbol("autosave-save-failure-test");
  const PRETRANSLATE_SAVE_FAILURE_TEST_FLAG = Symbol("pretranslate-save-failure-test");
  const FLUSH_PENDING_SAVE_FAILURE_TEST_FLAG = Symbol("flush-pending-save-failure-test");
  const REPLACE_SAVE_FAILURE_TEST_FLAG = Symbol("replace-save-failure-test");
  const REVIEW_METADATA_SAVE_FAILURE_TEST_FLAG = Symbol("review-metadata-save-failure-test");
  const REVIEW_STATE_SAVE_FAILURE_TEST_FLAG = Symbol("review-state-save-failure-test");
  const RESOURCE_TM_SAVE_FAILURE_TEST_FLAG = Symbol("resource-tm-save-failure-test");
  const RESOURCE_TERM_SAVE_FAILURE_TEST_FLAG = Symbol("resource-term-save-failure-test");
  const RESOURCE_TM_DELETE_FAILURE_TEST_FLAG = Symbol("resource-tm-delete-failure-test");
  const RESOURCE_TERM_DELETE_FAILURE_TEST_FLAG = Symbol("resource-term-delete-failure-test");
  const TERM_FORM_SAVE_FAILURE_TEST_FLAG = Symbol("term-form-save-failure-test");
  const AI_APPEND_SAVE_FAILURE_TEST_FLAG = Symbol("ai-append-save-failure-test");
  const AI_APPLY_SAVE_FAILURE_TEST_FLAG = Symbol("ai-apply-save-failure-test");
  const AI_SUGGESTION_ACTIVITY_FAILURE_TEST_FLAG = Symbol("ai-suggestion-activity-failure-test");
  const PROJECT_DOMAIN_SAVE_FAILURE_TEST_FLAG = Symbol("project-domain-save-failure-test");
  const AI_SETTINGS_SAVE_FAILURE_TEST_FLAG = Symbol("ai-settings-save-failure-test");
  const AI_SETTINGS_ACTIVITY_FAILURE_TEST_FLAG = Symbol("ai-settings-activity-failure-test");
  const OPENAI_KEY_STORAGE_FAILURE_TEST_FLAG = Symbol("openai-key-storage-failure-test");
  const QA_RUN_FAILURE_TEST_FLAG = Symbol("qa-run-failure-test");
  const QA_ACTIVITY_FAILURE_TEST_FLAG = Symbol("qa-activity-failure-test");
  const CONFIRM_ACTIVITY_FAILURE_TEST_FLAG = Symbol("confirm-activity-failure-test");
  const SPLIT_SAVE_FAILURE_TEST_FLAG = Symbol("split-save-failure-test");
  const MERGE_POST_DELETE_FAILURE_TEST_FLAG = Symbol("merge-post-delete-failure-test");
  const PROJECT_DELETE_FAILURE_TEST_FLAG = Symbol("project-delete-failure-test");
  const FILE_DELETE_FAILURE_TEST_FLAG = Symbol("file-delete-failure-test");
  const FILE_DELETE_ACTIVITY_FAILURE_TEST_FLAG = Symbol("file-delete-activity-failure-test");
  const EXPORT_ACTIVITY_FAILURE_TEST_FLAG = Symbol("export-activity-failure-test");
  const IMPORT_ACTIVITY_FAILURE_TEST_FLAG = Symbol("import-activity-failure-test");
  const PROJECT_SETTINGS_ACTIVITY_FAILURE_TEST_FLAG = Symbol("project-settings-activity-failure-test");
  const CREATE_PROJECT_ACTIVITY_FAILURE_TEST_FLAG = Symbol("create-project-activity-failure-test");
  const WORKSPACE_SAVE_ACTIVITY_FAILURE_TEST_FLAG = Symbol("workspace-save-activity-failure-test");
  const RESOURCE_BULK_DELETE_FAILURE_TEST_KEYS = new Set();
  const editorFilterStore = appRuntime.featureFactories.createFilterStore();

  const state = {
    inspectorOpen: true,
    importTask: "",
    workspaceAutosaveTimer: 0,
    workspaceAutosaving: false,
    lastValidationReport: null,
    commandQuery: "",
    commandProjectId: "",
    workspaceStatus: null,
    storageDurability: {
      checked: false,
      supported: false,
      persisted: false,
      requested: false,
      usageBytes: 0,
      quotaBytes: 0
    },
    workspaceDirtyProjectIds: new Set(),
    workspaceRecoveryProjectIds: new Set(),
    localAi: {
      connectionStatus: "disconnected",
      statusText: "Disconnected",
      models: [],
      progress: null,
      running: false,
      abortController: null,
      promptOutput: "",
      promptBusy: false
    }
  };
  const editorSessionStore = appRuntime.editorSession;
  const projectRecordLookupService = appRuntime.featureFactories.createProjectRecordLookupService({
    session: {
      getProject: editorSessionStore.getProject,
      getProjects: editorSessionStore.getProjects,
      getProjectSummaries: editorSessionStore.getProjectSummaries
    }
  });
  const segmentLabelService = appRuntime.featureFactories.createSegmentLabelService({
    localization: uiLocalizationService
  });
  const projectResourceContextService = appRuntime.featureFactories.createProjectResourceContextService({
    session: { getProject: editorSessionStore.getProject },
    names: { clean: projectNameService.clean, unique: projectNameService.unique },
    ids: { make: makeId }
  });
  const projectSearchTextService = appRuntime.featureFactories.createProjectSearchTextService({
    resources: projectResourceContextService,
    text: applicationTextSafetyService
  });
  const projectTmMatchService = appRuntime.featureFactories.createProjectTmMatchService({
    candidates: {
      single: getTmMatchCandidates,
      fragments: findTmFragments,
      batch: getTmMatchCandidateBatches
    },
    scoring: { score: scoreTmEntries },
    worker: workerClient
  });
  const applicationActiveSegmentService = appRuntime.featureFactories.createApplicationActiveSegmentService({
    segments: { getAll: editorSessionStore.getSegments },
    navigation: { getActiveIndex: () => applicationStore.getState().navigation.activeIndex }
  });
  let workspaceRecoveryPresentationService;
  let workspaceBackupReminderService;
  const workspaceDirtyStateController = appRuntime.featureFactories.createWorkspaceDirtyStateController({
    state: {
      getDirty: () => state.workspaceDirtyProjectIds,
      setDirty: (value) => {
        state.workspaceDirtyProjectIds = value;
      },
      getRecovery: () => state.workspaceRecoveryProjectIds,
      setRecovery: (value) => {
        state.workspaceRecoveryProjectIds = value;
      },
      getStatus: () => state.workspaceStatus
    },
    storage: {
      getItem: (key) => localStorage.getItem(key),
      setItem: (key, value) => localStorage.setItem(key, value),
      removeItem: (key) => localStorage.removeItem(key)
    },
    session: { getProject: editorSessionStore.getProject, getProjects: editorSessionStore.getProjects },
    resources: { links: projectResourceContextService.links },
    summary: { markDirty: editorSessionStore.markProjectSummaryDirty },
    recovery: { resetDismissal: () => recoveryWorkspaceController?.resetRecoveryDismissal?.() },
    presentation: {
      renderStatus: () => workspaceRecoveryPresentationService.renderStatus(),
      renderRecovery: () => workspaceRecoveryPresentationService.renderRecovery()
    }
  });
  const workspaceProjectCoverageService = appRuntime.featureFactories.createWorkspaceProjectCoverageService({
    workspace: {
      canListPackages: () => workspaceStorage?.listProjectPackages,
      isConnected: () => state.workspaceStatus?.connected,
      listPackages: () => workspaceStorage.listProjectPackages()
    },
    projects: { list: listProjects },
    dirty: { markProjects: workspaceDirtyStateController.markProjects }
  });

  const els = {
    saveStatus: document.querySelector("#saveStatus"),
    saveStatusMessage: document.querySelector("#saveStatusMessage"),
    dismissSaveStatusBtn: document.querySelector("#dismissSaveStatusBtn"),
    updateReadyBanner: document.querySelector("#updateReadyBanner"),
    updateReadyTitle: document.querySelector("#updateReadyTitle"),
    updateReadyMessage: document.querySelector("#updateReadyMessage"),
    reloadUpdateBtn: document.querySelector("#reloadUpdateBtn"),
    deferUpdateBtn: document.querySelector("#deferUpdateBtn"),
    undoBtn: document.querySelector("#undoBtn"),
    redoBtn: document.querySelector("#redoBtn"),
    workspace: document.querySelector("#workspace"),
    brandHomeLink: document.querySelector("#brandHomeLink"),
    projectsViewBtn: document.querySelector("#projectsViewBtn"),
    resourcesViewBtn: document.querySelector("#resourcesViewBtn"),
    trashBtn: document.querySelector("#trashBtn"),
    trashDialog: document.querySelector("#trashDialog"),
    closeTrashBtn: document.querySelector("#closeTrashBtn"),
    trashList: document.querySelector("#trashList"),
    emptyTrashBtn: document.querySelector("#emptyTrashBtn"),
    aboutBtn: document.querySelector("#aboutBtn"),
    aboutDialog: document.querySelector("#aboutDialog"),
    closeAboutBtn: document.querySelector("#closeAboutBtn"),
    diagnosticsBtn: document.querySelector("#diagnosticsBtn"),
    diagnosticsDialog: document.querySelector("#diagnosticsDialog"),
    closeDiagnosticsBtn: document.querySelector("#closeDiagnosticsBtn"),
    diagnosticsSummary: document.querySelector("#diagnosticsSummary"),
    diagnosticsPreview: document.querySelector("#diagnosticsPreview"),
    diagnosticsMessage: document.querySelector("#diagnosticsMessage"),
    exportDiagnosticsBtn: document.querySelector("#exportDiagnosticsBtn"),
    diagnosticsHardwareBtn: document.querySelector("#diagnosticsHardwareBtn"),
    opusCatHelpDialog: document.querySelector("#opusCatHelpDialog"),
    closeOpusCatHelpBtn: document.querySelector("#closeOpusCatHelpBtn"),
    retryOpusCatConnectionBtn: document.querySelector("#retryOpusCatConnectionBtn"),
    tmPretranslateDialog: document.querySelector("#tmPretranslateDialog"),
    tmPretranslateThresholdInput: document.querySelector("#tmPretranslateThresholdInput"),
    workspaceMenuSummary: document.querySelector("#workspaceMenuSummary"),
    workspaceMenu: document.querySelector(".workspace-menu"),
    workspaceHealth: document.querySelector("#workspaceHealth"),
    uiLocaleSelect: document.querySelector("#uiLocaleSelect"),
    themeSelect: document.querySelector("#themeSelect"),
    densitySelect: document.querySelector("#densitySelect"),
    resetLayoutBtn: document.querySelector("#resetLayoutBtn"),
    uiLocaleImportInput: document.querySelector("#uiLocaleImportInput"),
    exportUiSourceBtn: document.querySelector("#exportUiSourceBtn"),
    workspaceRecoveryPanel: document.querySelector("#workspaceRecoveryPanel"),
    workspaceRecoveryMessage: document.querySelector("#workspaceRecoveryMessage"),
    workspaceRecoveryList: document.querySelector("#workspaceRecoveryList"),
    workspaceRecoverySaveBtn: document.querySelector("#workspaceRecoverySaveBtn"),
    workspaceRecoveryOpenBtn: document.querySelector("#workspaceRecoveryOpenBtn"),
    workspaceRecoveryDismissBtn: document.querySelector("#workspaceRecoveryDismissBtn"),
    backupReminderPanel: document.querySelector("#backupReminderPanel"),
    backupReminderMessage: document.querySelector("#backupReminderMessage"),
    backupReminderExportBtn: document.querySelector("#backupReminderExportBtn"),
    backupReminderDismissBtn: document.querySelector("#backupReminderDismissBtn"),
    chooseWorkspaceBtn: document.querySelector("#chooseWorkspaceBtn"),
    saveWorkspaceProjectBtn: document.querySelector("#saveWorkspaceProjectBtn"),
    syncWorkspaceBtn: document.querySelector("#syncWorkspaceBtn"),
    workspaceBackupBtn: document.querySelector("#workspaceBackupBtn"),
    repairWorkspaceBtn: document.querySelector("#repairWorkspaceBtn"),
    newProjectBtn: document.querySelector("#newProjectBtn"),
    projectDialog: document.querySelector("#projectDialog"),
    projectDialogTitle: document.querySelector("#projectDialogTitle"),
    projectForm: document.querySelector("#projectForm"),
    projectNameInput: document.querySelector("#projectNameInput"),
    projectDomainInput: document.querySelector("#projectDomainInput"),
    sourceLangInput: document.querySelector("#sourceLangInput"),
    targetLangInput: document.querySelector("#targetLangInput"),
    saveProjectBtn: document.querySelector("#saveProjectBtn"),
    projectAdvancedOptions: document.querySelector("#projectAdvancedOptions"),
    cancelProjectBtn: document.querySelector("#cancelProjectBtn"),
    projectCreatorInput: document.querySelector("#projectCreatorInput"),
    projectSettingsBtn: document.querySelector("#projectSettingsBtn"),
    editorProjectSettingsBtn: document.querySelector("#editorProjectSettingsBtn"),
    projectList: document.querySelector("#projectList"),
    projectsView: document.querySelector("#projectsView"),
    resourcesView: document.querySelector("#resourcesView"),
    tmResourceTab: document.querySelector("#tmResourceTab"),
    tbResourceTab: document.querySelector("#tbResourceTab"),
    tmResourcesPanel: document.querySelector("#tmResourcesPanel"),
    tbResourcesPanel: document.querySelector("#tbResourcesPanel"),
    tmResourceDashboard: document.querySelector("#tmResourceDashboard"),
    tbResourceDashboard: document.querySelector("#tbResourceDashboard"),
    tmResourceDetail: document.querySelector("#tmResourceDetail"),
    tbResourceDetail: document.querySelector("#tbResourceDetail"),
    tmResourceNameInput: document.querySelector("#tmResourceNameInput"),
    createTmResourceBtn: document.querySelector("#createTmResourceBtn"),
    tmResourceSourceLangInput: document.querySelector("#tmResourceSourceLangInput"),
    tmResourceTargetLangInput: document.querySelector("#tmResourceTargetLangInput"),
    tbResourceNameInput: document.querySelector("#tbResourceNameInput"),
    createTbResourceBtn: document.querySelector("#createTbResourceBtn"),
    tbResourceSourceLangInput: document.querySelector("#tbResourceSourceLangInput"),
    tbResourceTargetLangInput: document.querySelector("#tbResourceTargetLangInput"),
    resourceTmxImportInput: document.querySelector("#resourceTmxImportInput"),
    resourceTbxImportInput: document.querySelector("#resourceTbxImportInput"),
    resourceTermListImportInput: document.querySelector("#resourceTermListImportInput"),
    projectTmResourceList: document.querySelector("#projectTmResourceList"),
    projectTbResourceList: document.querySelector("#projectTbResourceList"),
    newTmNameInput: document.querySelector("#newTmNameInput"),
    newTermBaseNameInput: document.querySelector("#newTermBaseNameInput"),
    optionalResourceSettingsBtn: document.querySelector("#optionalResourceSettingsBtn"),
    projectResourceSummary: document.querySelector("#projectResourceSummary"),
    projectResourceDefaultNotice: document.querySelector("#projectResourceDefaultNotice"),
    resourceSettingsDialog: document.querySelector("#resourceSettingsDialog"),
    resourceSettingsForm: document.querySelector("#resourceSettingsForm"),
    resourceSettingsPair: document.querySelector("#resourceSettingsPair"),
    resourceSettingsSearchInput: document.querySelector("#resourceSettingsSearchInput"),
    resourceSettingsTmTab: document.querySelector("#resourceSettingsTmTab"),
    resourceSettingsTbTab: document.querySelector("#resourceSettingsTbTab"),
    resourceSettingsTmPanel: document.querySelector("#resourceSettingsTmPanel"),
    resourceSettingsTbPanel: document.querySelector("#resourceSettingsTbPanel"),
    resourceSettingsMessage: document.querySelector("#resourceSettingsMessage"),
    addNewTmBtn: document.querySelector("#addNewTmBtn"),
    addNewTermBaseBtn: document.querySelector("#addNewTermBaseBtn"),
    recommendedResourceSettingsBtn: document.querySelector("#recommendedResourceSettingsBtn"),
    cancelResourceSettingsBtn: document.querySelector("#cancelResourceSettingsBtn"),
    projectStorageStatus: document.querySelector("#projectStorageStatus"),
    projectChooseWorkspaceBtn: document.querySelector("#projectChooseWorkspaceBtn"),
    saveProjectToFolderInput: document.querySelector("#saveProjectToFolderInput"),
    frequentLanguagePairs: document.querySelector("#frequentLanguagePairs"),
    languageOptions: document.querySelector("#languageOptions"),
    languageCodeOptions: document.querySelector("#languageCodeOptions"),
    languageNameOptions: document.querySelector("#languageNameOptions"),
    concordanceOverlay: document.querySelector("#concordanceOverlay"),
    concordanceMeta: document.querySelector("#concordanceMeta"),
    concordanceResults: document.querySelector("#concordanceResults"),
    concordanceQueryInput: document.querySelector("#concordanceQueryInput"),
    concordanceScopeSelect: document.querySelector("#concordanceScopeSelect"),
    concordanceResourceSelect: document.querySelector("#concordanceResourceSelect"),
    concordanceSearchBtn: document.querySelector("#concordanceSearchBtn"),
    closeConcordanceBtn: document.querySelector("#closeConcordanceBtn"),
    quickInsertOverlay: document.querySelector("#quickInsertOverlay"),
    quickInsertMeta: document.querySelector("#quickInsertMeta"),
    quickInsertResults: document.querySelector("#quickInsertResults"),
    closeQuickInsertBtn: document.querySelector("#closeQuickInsertBtn"),
    predictiveTypingList: document.querySelector("#predictiveTypingList"),
    predictiveTypingAnnouncer: document.querySelector("#predictiveTypingAnnouncer"),
    predictiveTypingInput: document.querySelector("#predictiveTypingInput"),
    quickTermCaptureDialog: document.querySelector("#quickTermCaptureDialog"),
    quickTermCaptureForm: document.querySelector("#quickTermCaptureForm"),
    quickTermSourceInput: document.querySelector("#quickTermSourceInput"),
    quickTermTargetInput: document.querySelector("#quickTermTargetInput"),
    quickTermExtras: document.querySelector("#quickTermExtraTermbases"),
    quickTermStatusSelect: document.querySelector("#quickTermStatusSelect"),
    quickTermCaseSelect: document.querySelector("#quickTermCaseSelect"),
    quickTermMatchModeSelect: document.querySelector("#quickTermMatchModeSelect"),
    quickTermFuzzyThresholdInput: document.querySelector("#quickTermFuzzyThresholdInput"),
    quickTermSubjectInput: document.querySelector("#quickTermSubjectInput"),
    quickTermDomainInput: document.querySelector("#quickTermDomainInput"),
    quickTermPartOfSpeechInput: document.querySelector("#quickTermPartOfSpeechInput"),
    quickTermDefinitionInput: document.querySelector("#quickTermDefinitionInput"),
    quickTermUsageExampleInput: document.querySelector("#quickTermUsageExampleInput"),
    quickTermNotesInput: document.querySelector("#quickTermNotesInput"),
    quickTermCaptureMessage: document.querySelector("#quickTermCaptureMessage"),
    closeQuickTermCaptureBtn: document.querySelector("#closeQuickTermCaptureBtn"),
    cancelQuickTermCaptureBtn: document.querySelector("#cancelQuickTermCaptureBtn"),
    projectDashboard: document.querySelector("#projectDashboard"),
    projectSearchInput: document.querySelector("#projectSearchInput"),
    projectSortOrder: document.querySelector("#projectSortOrder"),
    projectsImportProjectBtn: document.querySelector("#projectsImportProjectBtn"),
    languagePairFilter: document.querySelector("#languagePairFilter"),
    emptyState: document.querySelector("#emptyState"),
    editorView: document.querySelector("#editorView"),
    projectHomeView: document.querySelector("#projectHomeView"),
    projectHomeTitle: document.querySelector("#projectHomeTitle"),
    projectHomeMeta: document.querySelector("#projectHomeMeta"),
    projectHomeStats: document.querySelector("#projectHomeStats"),
    projectAnalysis: document.querySelector("#projectAnalysis"),
    analysisMeta: document.querySelector("#analysisMeta"),
    validationReportPanel: document.querySelector("#validationReportPanel"),
    validationReportMeta: document.querySelector("#validationReportMeta"),
    validationReportList: document.querySelector("#validationReportList"),
    projectFileList: document.querySelector("#projectFileList"),
    fileCountText: document.querySelector("#fileCountText"),
    projectFileImportBtn: document.querySelector("#projectFileImportBtn"),
    projectFileImportInput: document.querySelector("#projectFileImportInput"),
    fileEncodingSelect: document.querySelector("#fileEncodingSelect"),
    projectPackageExportBtn: document.querySelector("#projectPackageExportBtn"),
    projectPackageImportInput: document.querySelector("#projectPackageImportInput"),
    projectHomeDeleteBtn: document.querySelector("#projectHomeDeleteBtn"),
    sidebar: document.querySelector(".sidebar"),
    projectTitle: document.querySelector("#projectTitle"),
    projectMeta: document.querySelector("#projectMeta"),
    projectInfo: document.querySelector("#projectInfo"),
    projectFilesBtn: document.querySelector("#projectFilesBtn"),
    docxInput: document.querySelector("#docxInput"),
    localizationInput: document.querySelector("#localizationInput"),
    exportDocxBtn: document.querySelector("#exportDocxBtn"),
    exportBilingualDocxBtn: document.querySelector("#exportBilingualDocxBtn"),
    exportTargetBtn: document.querySelector("#exportTargetBtn"),
    exportLocalizationBtn: document.querySelector("#exportLocalizationBtn"),
    exportXliffBtn: document.querySelector("#exportXliffBtn"),
    exportXliff22Btn: document.querySelector("#exportXliff22Btn"),
    exportProjectReportBtn: document.querySelector("#exportProjectReportBtn"),
    exportQualityPassportMenuBtn: document.querySelector("#exportQualityPassportMenuBtn"),
    exportAnonymizedProjectReportBtn: document.querySelector("#exportAnonymizedProjectReportBtn"),
    focusModeBtn: document.querySelector("#focusModeBtn"),
    inspectorToggleBtn: document.querySelector("#inspectorToggleBtn"),
    inspectorResizer: document.querySelector("#inspectorResizer"),
    exitFocusModeBtn: document.querySelector("#exitFocusModeBtn"),
    commandPaletteBtn: document.querySelector("#commandPaletteBtn"),
    commandPaletteOverlay: document.querySelector("#commandPaletteOverlay"),
    commandPaletteInput: document.querySelector("#commandPaletteInput"),
    commandPaletteResults: document.querySelector("#commandPaletteResults"),
    closeCommandPaletteBtn: document.querySelector("#closeCommandPaletteBtn"),
    documentFilter: document.querySelector("#documentFilter"),
    segmentSearchInput: document.querySelector("#segmentSearchInput"),
    segmentSearchScope: document.querySelector("#segmentSearchScope"),
    segmentRegexInput: document.querySelector("#segmentRegexInput"),
    segmentCaseInput: document.querySelector("#segmentCaseInput"),
    replaceMenu: document.querySelector("#replaceMenu"),
    replaceFindInput: document.querySelector("#replaceFindInput"),
    replaceWithInput: document.querySelector("#replaceWithInput"),
    replaceVisibleBtn: document.querySelector("#replaceVisibleBtn"),
    replaceAllBtn: document.querySelector("#replaceAllBtn"),
    segmentStatusFilter: document.querySelector("#segmentStatusFilter"),
    filterPresetSelect: document.querySelector("#filterPresetSelect"),
    reviewStateFilter: document.querySelector("#reviewStateFilter"),
    aiSegmentFilter: document.querySelector("#aiSegmentFilter"),
    copySourceBtn: document.querySelector("#copySourceBtn"),
    nextOpenBtn: document.querySelector("#nextOpenBtn"),
    splitSegmentBtn: document.querySelector("#splitSegmentBtn"),
    mergeNextBtn: document.querySelector("#mergeNextBtn"),
    runQaBtn: document.querySelector("#runQaBtn"),
    segmentGridWrap: document.querySelector(".segment-grid-wrap"),
    segmentBody: document.querySelector("#segmentBody"),
    rowTemplate: document.querySelector("#segmentRowTemplate"),
    confirmBtn: document.querySelector("#confirmBtn"),
    saveTmBtn: document.querySelector("#saveTmBtn"),
    pretranslateBtn: document.querySelector("#pretranslateBtn"),
    segmentToolsMenuSummary: document.querySelector("#segmentToolsMenuSummary"),
    tmMatches: document.querySelector("#tmMatches"),
    termSuggestions: document.querySelector("#termSuggestions"),
    progressText: document.querySelector("#progressText"),
    wordCountText: document.querySelector("#wordCountText"),
    progressFill: document.querySelector("#progressFill"),
    termForm: document.querySelector("#termForm"),
    termBaseSelect: document.querySelector("#termBaseSelect"),
    sourceTermInput: document.querySelector("#sourceTermInput"),
    targetTermInput: document.querySelector("#targetTermInput"),
    termNotesInput: document.querySelector("#termNotesInput"),
    termForbiddenInput: document.querySelector("#termForbiddenInput"),
    domainForm: document.querySelector("#domainForm"),
    domainSaveError: document.querySelector("#domainSaveError"),
    reviewSaveError: document.querySelector("#reviewSaveError"),
    reviewNoteDetails: document.querySelector("#reviewNoteDetails"),
    projectDomainEditInput: document.querySelector("#projectDomainEditInput"),
    revisionHistoryList: document.querySelector("#revisionHistoryList"),
    reviewForm: document.querySelector("#reviewForm"),
    reviewStateSelect: document.querySelector("#reviewStateSelect"),
    reviewNoteInput: document.querySelector("#reviewNoteInput"),
    reviewCommentInput: document.querySelector("#reviewCommentInput"),
    reviewCommentsList: document.querySelector("#reviewCommentsList"),
    qualityForm: document.querySelector("#qualityForm"),
    qualityStandardSelect: document.querySelector("#qualityStandardSelect"),
    qualityReviewDepthSelect: document.querySelector("#qualityReviewDepthSelect"),
    qualityRiskToleranceSelect: document.querySelector("#qualityRiskToleranceSelect"),
    qualityTerminologyStrictnessSelect: document.querySelector("#qualityTerminologyStrictnessSelect"),
    qualityAiDisclosureSelect: document.querySelector("#qualityAiDisclosureSelect"),
    qualityAudienceInput: document.querySelector("#qualityAudienceInput"),
    qualityToneInput: document.querySelector("#qualityToneInput"),
    qualitySummary: document.querySelector("#qualitySummary"),
    qualityActiveEvidence: document.querySelector("#qualityActiveEvidence"),
    qualityDecisionForm: document.querySelector("#qualityDecisionForm"),
    qualityIssueCategorySelect: document.querySelector("#qualityIssueCategorySelect"),
    qualityIssueSeveritySelect: document.querySelector("#qualityIssueSeveritySelect"),
    qualityDecisionNoteInput: document.querySelector("#qualityDecisionNoteInput"),
    saveQualityDecisionBtn: document.querySelector("#saveQualityDecisionBtn"),
    refreshQualityRiskBtn: document.querySelector("#refreshQualityRiskBtn"),
    nextQualityRiskBtn: document.querySelector("#nextQualityRiskBtn"),
    exportQualityPassportBtn: document.querySelector("#exportQualityPassportBtn"),
    qualityRiskList: document.querySelector("#qualityRiskList"),
    aiSettingsForm: document.querySelector("#aiSettingsForm"),
    saveAiSettingsBtn: document.querySelector("#saveAiSettingsBtn"),
    projectAiOptions: document.querySelector("#projectAiOptions"),
    projectAiSettingsMount: document.querySelector("#projectAiSettingsMount"),
    aiProviderDialog: document.querySelector("#aiProviderDialog"),
    aiProviderSettingsMount: document.querySelector("#aiProviderSettingsMount"),
    closeAiProviderDialogBtn: document.querySelector("#closeAiProviderDialogBtn"),
    contextualAiProgressMount: document.querySelector("#contextualAiProgressMount"),
    openProjectAiSettingsBtn: document.querySelector("#openProjectAiSettingsBtn"),
    contextualAiStatus: document.querySelector("#contextualAiStatus"),
    contextualAiTranslateBtn: document.querySelector("#contextualAiTranslateBtn"),
    contextualAiReviewBtn: document.querySelector("#contextualAiReviewBtn"),
    contextualAiRepairBtn: document.querySelector("#contextualAiRepairBtn"),
    contextualAiPolishBtn: document.querySelector("#contextualAiPolishBtn"),
    contextualAiVariantsBtn: document.querySelector("#contextualAiVariantsBtn"),
    contextualAiApplyTermsBtn: document.querySelector("#contextualAiApplyTermsBtn"),
    contextualAiCancelBtn: document.querySelector("#contextualAiCancelBtn"),
    contextualAiSuggestionMount: document.querySelector("#contextualAiSuggestionMount"),
    contextualAiOutputMount: document.querySelector("#contextualAiOutputMount"),
    aiEnabledInput: document.querySelector("#aiEnabledInput"),
    aiProviderInput: document.querySelector("#aiProviderInput"),
    aiModelInput: document.querySelector("#aiModelInput"),
    openAiApiKeyInput: document.querySelector("#openAiApiKeyInput"),
    rememberOpenAiKeyInput: document.querySelector("#rememberOpenAiKeyInput"),
    clearOpenAiKeyBtn: document.querySelector("#clearOpenAiKeyBtn"),
    aiConnectionStatus: document.querySelector("#aiConnectionStatus"),
    aiSendSourceInput: document.querySelector("#aiSendSourceInput"),
    aiUseTmInput: document.querySelector("#aiUseTmInput"),
    aiUseTbInput: document.querySelector("#aiUseTbInput"),
    aiStyleGuideInput: document.querySelector("#aiStyleGuideInput"),
    localAiProjectBriefBtn: document.querySelector("#localAiProjectBriefBtn"),
    openAiSuggestionBtn: document.querySelector("#openAiSuggestionBtn"),
    aiSuggestionList: document.querySelector("#aiSuggestionList"),
    localAiPrivacyNote: document.querySelector("#localAiPrivacyNote"),
    localAiPresetSelect: document.querySelector("#localAiPresetSelect"),
    localAiProviderSelect: document.querySelector("#localAiProviderSelect"),
    localAiBaseUrlInput: document.querySelector("#localAiBaseUrlInput"),
    localAiLocalCloudPresetBtn: document.querySelector("#localAiLocalCloudPresetBtn"),
    localAiCloudPresetBtn: document.querySelector("#localAiCloudPresetBtn"),
    localAiStatus: document.querySelector("#localAiStatus"),
    localAiStatusText: document.querySelector("#localAiStatusText"),
    localAiProviderSummary: document.querySelector("#localAiProviderSummary"),
    localAiHostedKeyControls: document.querySelector("#localAiHostedKeyControls"),
    localAiApiKeyInput: document.querySelector("#localAiApiKeyInput"),
    rememberLocalAiKeyInput: document.querySelector("#rememberLocalAiKeyInput"),
    clearLocalAiKeyBtn: document.querySelector("#clearLocalAiKeyBtn"),
    localAiTestBtn: document.querySelector("#localAiTestBtn"),
    localAiStartLmStudioBtn: document.querySelector("#localAiStartLmStudioBtn"),
    localAiRefreshModelsBtn: document.querySelector("#localAiRefreshModelsBtn"),
    localAiOpusCatHelpBtn: document.querySelector("#localAiOpusCatHelpBtn"),
    localAiModelSelect: document.querySelector("#localAiModelSelect"),
    localAiModelInput: document.querySelector("#localAiModelInput"),
    localAiPullModelWrap: document.querySelector("#localAiPullModelWrap"),
    localAiPullModelBtn: document.querySelector("#localAiPullModelBtn"),
    localAiSourceLangInput: document.querySelector("#localAiSourceLangInput"),
    localAiSourceCodeInput: document.querySelector("#localAiSourceCodeInput"),
    localAiTargetLangInput: document.querySelector("#localAiTargetLangInput"),
    localAiTargetCodeInput: document.querySelector("#localAiTargetCodeInput"),
    localAiModeSelect: document.querySelector("#localAiModeSelect"),
    localAiConcurrencyInput: document.querySelector("#localAiConcurrencyInput"),
    localAiTimeoutInput: document.querySelector("#localAiTimeoutInput"),
    localAiOverwriteInput: document.querySelector("#localAiOverwriteInput"),
    localAiIncludeContextInput: document.querySelector("#localAiIncludeContextInput"),
    localAiPreserveConfirmedInput: document.querySelector("#localAiPreserveConfirmedInput"),
    localAiPretranslateBtn: document.querySelector("#localAiPretranslateBtn"),
    localAiCancelBtn: document.querySelector("#localAiCancelBtn"),
    localAiProgress: document.querySelector("#localAiProgress"),
    localAiPromptModeSelect: document.querySelector("#localAiPromptModeSelect"),
    localAiSampleInput: document.querySelector("#localAiSampleInput"),
    localAiPromptPreview: document.querySelector("#localAiPromptPreview"),
    localAiPromptTestBtn: document.querySelector("#localAiPromptTestBtn"),
    localAiReviewSegmentBtn: document.querySelector("#localAiReviewSegmentBtn"),
    localAiReviewBatchBtn: document.querySelector("#localAiReviewBatchBtn"),
    localAiRepairTagsBtn: document.querySelector("#localAiRepairTagsBtn"),
    localAiRepairTagsBatchBtn: document.querySelector("#localAiRepairTagsBatchBtn"),
    localAiPolishDraftBtn: document.querySelector("#localAiPolishDraftBtn"),
    localAiPolishBatchBtn: document.querySelector("#localAiPolishBatchBtn"),
    localAiAdaptModeSelect: document.querySelector("#localAiAdaptModeSelect"),
    localAiAdaptDraftBtn: document.querySelector("#localAiAdaptDraftBtn"),
    localAiAdaptBatchBtn: document.querySelector("#localAiAdaptBatchBtn"),
    localAiVariantModeSelect: document.querySelector("#localAiVariantModeSelect"),
    localAiSuggestVariantsBtn: document.querySelector("#localAiSuggestVariantsBtn"),
    localAiSuggestVariantsBatchBtn: document.querySelector("#localAiSuggestVariantsBatchBtn"),
    localAiApplyTermsBtn: document.querySelector("#localAiApplyTermsBtn"),
    localAiApplyTermsBatchBtn: document.querySelector("#localAiApplyTermsBatchBtn"),
    localAiExtractTermsBtn: document.querySelector("#localAiExtractTermsBtn"),
    localAiExtractTermsBatchBtn: document.querySelector("#localAiExtractTermsBatchBtn"),
    localAiOutputDrawer: document.querySelector("#localAiOutputDrawer"),
    localAiPromptOutput: document.querySelector("#localAiPromptOutput"),
    qaResults: document.querySelector("#qaResults"),
    tmxImportInput: document.querySelector("#tmxImportInput"),
    tmxExportBtn: document.querySelector("#tmxExportBtn"),
    tbxImportInput: document.querySelector("#tbxImportInput"),
    termListImportInput: document.querySelector("#termListImportInput"),
    tbxExportBtn: document.querySelector("#tbxExportBtn"),
    backupImportInput: document.querySelector("#backupImportInput"),
    backupExportBtn: document.querySelector("#backupExportBtn")
  };

  const applicationSaveStatusController = appRuntime.featureFactories.createApplicationSaveStatusController({
    redaction: { sanitize: applicationTextSafetyService.redactSensitiveText },
    model: { publish: (record) => appRuntime?.status?.controller?.fromLegacy?.(record) },
    context: {
      getProjectId: () => editorSessionStore.getProject()?.id || null,
      getSegmentId: () => applicationStore.getState().navigation.segmentId
    },
    localization: {
      source: (value) => uiLocalizationService.source(value),
      translate: (key) => uiLocalizationService.translate(key)
    },
    view: {
      setText: (value) => {
        if (els.saveStatusMessage.textContent !== value) els.saveStatusMessage.textContent = value;
        els.saveStatus.hidden = !value;
      },
      setClass: (value) => {
        els.saveStatus.className = value;
      },
      setBusy: (value) => els.saveStatus.setAttribute("aria-busy", value)
    },
    timers: {
      set: (callback, delay) => setTimeout(callback, delay),
      clear: (timer) => clearTimeout(timer)
    }
  });
  els.dismissSaveStatusBtn.addEventListener("click", applicationSaveStatusController.dismiss);
  applicationStore.subscribe((next, previous) => {
    applicationSaveStatusController.navigationChanged(next.navigation, previous.navigation);
    if (
      next.navigation.projectId !== previous.navigation.projectId ||
      next.navigation.documentId !== previous.navigation.documentId
    ) {
      editorSessionStore.replaceQaChecks([]);
      editorSessionStore.replaceQualityRiskQueue(null);
      qaResultsController.render();
    }
  });
  const dialogLifecycleController = appRuntime?.featureFactories?.createDialogController?.({
    focusController,
    getActiveElement: () => document.activeElement,
    onError: (error, context) => {
      if (context?.id === "diagnostics" && els.diagnosticsMessage) {
        els.diagnosticsMessage.textContent = uiLocalizationService.source(
          error?.message || "Diagnostics could not be collected."
        );
        return;
      }
      applicationSaveStatusController.set(error?.message || "Dialog could not be opened.", "dirty");
    }
  });
  const applicationImportProgressController = appRuntime.featureFactories.createApplicationImportProgressController({
    context: {
      getTask: () => state.importTask,
      getWorkspaceStatus: () => state.workspaceStatus
    },
    presentation: {
      renderImportBusy: (busy) => importExportController?.renderBusy?.(busy),
      renderRecoveryBusy: (viewModel) => recoveryWorkspaceController?.renderBusy?.(viewModel)
    },
    status: { set: applicationSaveStatusController.set },
    schedulers: {
      hasFrame: () => typeof requestAnimationFrame === "function",
      frame: (callback) => requestAnimationFrame(callback),
      timer: (callback, delay) => setTimeout(callback, delay)
    }
  });
  const applicationStorageDurabilityController =
    appRuntime.featureFactories.createApplicationStorageDurabilityController({
      context: {
        get: () => state.storageDurability,
        set: (value) => {
          state.storageDurability = value;
        }
      },
      storage: {
        getApi: () => (typeof navigator === "undefined" ? null : navigator.storage)
      },
      formatting: { fileSize: applicationImportProgressController.formatFileSize },
      presentation: { renderWorkspaceStatus: () => workspaceRecoveryPresentationService.renderStatus() },
      limits: {
        lowSpaceBytes: STORAGE_LOW_SPACE_BYTES,
        highUsageRatio: STORAGE_HIGH_USAGE_RATIO
      }
    });
  workspaceRecoveryPresentationService = appRuntime.featureFactories.createWorkspaceRecoveryPresentationService({
    available: Boolean(workspaceStorage),
    state: {
      getStatus: () => state.workspaceStatus,
      getDurability: () => state.storageDurability,
      getImportTask: () => state.importTask,
      getRecovery: () => state.workspaceRecoveryProjectIds,
      getDirty: () => state.workspaceDirtyProjectIds,
      getAutosaving: () => state.workspaceAutosaving
    },
    dirty: { visibleCount: workspaceDirtyStateController.visibleCount },
    projects: {
      getCurrent: editorSessionStore.getProject,
      knownById: projectRecordLookupService.findById
    },
    durability: {
      warnings: applicationStorageDurabilityController.warnings,
      line: applicationStorageDurabilityController.line
    },
    recovery: {
      renderStatus: (viewModel) => recoveryWorkspaceController?.renderStatus?.(viewModel),
      renderRecovery: (viewModel) => recoveryWorkspaceController?.renderRecovery?.(viewModel),
      renderProjectStorage: (viewModel) => recoveryWorkspaceController?.renderProjectStorage?.(viewModel)
    }
  });
  const applicationDownloadController = appRuntime.featureFactories.createApplicationDownloadController({
    redaction: { sanitize: applicationTextSafetyService.redactSensitiveText },
    blobs: { create: (parts, options) => new Blob(parts, options) },
    urls: {
      create: (blob) => URL.createObjectURL(blob),
      revoke: (url) => URL.revokeObjectURL(url)
    },
    dom: {
      createLink: () => document.createElement("a"),
      append: (link) => document.body.append(link)
    },
    scheduler: { timer: (callback, delay) => setTimeout(callback, delay) }
  });
  const projectAnalysisController = appRuntime.featureFactories.createProjectAnalysisController({
    session: {
      getProject: editorSessionStore.getProject,
      getSegments: editorSessionStore.getSegments
    },
    navigation: { getView: () => applicationStore.getState().navigation.view },
    tm: {
      listByIndex: getAllByIndex,
      listLinked: async (project) => {
        const names = [
          ...new Set(projectResourceContextService.lookupTmLinks(project).map((link) => link.cachedName || link.name))
        ];
        const records = await Promise.all(names.map((name) => getAllByIndex("tmEntries", "tmName", name)));
        return records.flat().filter((entry) => entry.languagePair === `${project.sourceLang}::${project.targetLang}`);
      }
    },
    resources: { tmNames: projectResourceContextService.tmNames },
    analysis: {
      build: analyzeProject,
      buildAsync: async (project, segments, entries, signal) => {
        const scores = await workerClient.analyzeTm({
          sources: segments.map((segment) => segment.source),
          entries,
          segments,
          options: {
            sourceLang: project.sourceLang,
            targetLang: project.targetLang,
            resourceLinks: projectResourceContextService.lookupTmLinks(project)
          },
          signal
        });
        return analyzeProject(project, segments, [], scores);
      }
    },
    date: { format: applicationDateTimeService.date },
    localization: uiLocalizationService,
    presentation: {
      hasRoot: () => Boolean(els.projectAnalysis),
      setMeta: (text) => {
        els.analysisMeta.textContent = text;
      },
      replace: (html) => replaceSafeHtml(els.projectAnalysis, html)
    }
  });

  const revisionHistoryPresentationService = appRuntime.featureFactories.createRevisionHistoryPresentationService({
    list: els.revisionHistoryList,
    getSegment: applicationActiveSegmentService.get,
    localization: uiLocalizationService,
    statusLabel: segmentLabelService.status,
    formatDateTime: applicationDateTimeService.dateTime,
    escapeHtml: applicationTextSafetyService.escapeHtml,
    replaceSafeHtml
  });
  const revisionHistoryRenderScheduler = appRuntime.featureFactories.createRevisionHistoryRenderScheduler({
    requestFrame: (callback) => requestAnimationFrame(callback),
    presentation: { render: revisionHistoryPresentationService.render }
  });

  const languageInputService = appRuntime.featureFactories.createLanguageInputService({
    entries: LANGUAGE_ENTRIES,
    aliases: LANGUAGE_ALIAS_CODES,
    redact: applicationTextSafetyService.redactSensitiveText,
    localization: uiLocalizationService,
    getLocale: () => uiI18n?.getLocale?.() || "",
    getNavigatorLanguage: () => navigator.language || "en",
    intl: Intl,
    datalists: {
      labels: els.languageOptions,
      codes: els.languageCodeOptions,
      names: els.languageNameOptions
    },
    escapeHtml: applicationTextSafetyService.escapeHtml,
    replaceSafeHtml
  });

  const projectLanguageContextController = appRuntime.featureFactories.createProjectLanguageContextController({
    getProject: () => editorSessionStore.getProject(),
    languageInput: languageInputService,
    getDesktop: () => window.LoopCATDesktop,
    warn: (...args) => console.warn(...args)
  });

  const textEncodingInputService = appRuntime.featureFactories.createTextEncodingInputService({
    select: els.fileEncodingSelect,
    getOptions: () => encodingApi.TEXT_ENCODING_OPTIONS,
    escapeHtml: applicationTextSafetyService.escapeHtml,
    replaceSafeHtml
  });

  const fileImportService = appRuntime.featureFactories.createFileImportService({
    encoding: {
      api: encodingApi,
      decodingOptions: textEncodingInputService.decodingOptions
    },
    limits: { portableJsonBytes: MAX_PORTABLE_JSON_BYTES },
    task: {
      get: () => state.importTask,
      set: (value) => {
        state.importTask = value;
      }
    },
    text: { lower: applicationTextSafetyService.stableLower },
    presentation: {
      renderBusy: applicationImportProgressController.renderBusy,
      renderValidation: applicationValidationPresentationController.render
    },
    status: { set: applicationSaveStatusController.set },
    durability: { refresh: applicationStorageDurabilityController.refresh }
  });

  const protectedTagInspectionService = appRuntime.featureFactories.createProtectedTagInspectionService({
    detectTags: detectProtectedTags
  });

  const protectedTextReplacementService = appRuntime.featureFactories.createProtectedTextReplacementService({
    detectTags: detectProtectedTags,
    normalizeCase: applicationTextSafetyService.stableLower
  });

  const segmentProvenanceService = appRuntime.featureFactories.createSegmentProvenanceService({
    localization: uiLocalizationService
  });
  let targetEditController = null;
  let segmentNavigationController = null;
  const segmentMarkupPresentationService = appRuntime.featureFactories.createSegmentMarkupPresentationService({
    document,
    localization: uiLocalizationService,
    protectedTags: protectedTagInspectionService,
    terms: {
      ranges: termRanges,
      getProjectTerms: editorSessionStore.getProjectTerms
    },
    navigation: { select: (...args) => segmentNavigationController.select(...args) },
    targetProducer: { insertProtectedTag: (...args) => targetProducerController.insertProtectedTag(...args) }
  });
  const segmentStatusPresentationService = appRuntime.featureFactories.createSegmentStatusPresentationService({
    document,
    labels: segmentLabelService,
    protectedTags: protectedTagInspectionService,
    provenance: segmentProvenanceService,
    localization: uiLocalizationService,
    quality: qualityPresentationService
  });
  const segmentSelection = createSegmentSelectionStore();
  const segmentRowPresentationService = appRuntime.featureFactories.createSegmentRowPresentationService({
    template: els.rowTemplate,
    selection: segmentSelection,
    visibleIds: () => segmentFilterService.visibleIndexes().map((i) => editorSessionStore.getSegments()[i].id),
    body: els.segmentBody,
    session: { getSegments: editorSessionStore.getSegments },
    application: { getActiveIndex: () => applicationStore.getState().navigation.activeIndex },
    protectedTags: protectedTagInspectionService,
    markup: segmentMarkupPresentationService,
    status: segmentStatusPresentationService,
    localization: uiLocalizationService,
    language: { applyTarget: projectLanguageContextController.applyTargetLanguage },
    targetEdit: { bind: (...args) => targetEditController.bindTargetEditor(...args) },
    navigation: { select: (...args) => segmentNavigationController.select(...args) }
  });

  const segmentFilterService = appRuntime.featureFactories.createSegmentFilterService({
    onResults: () => segmentGridPresentationController.render({ preserveScroll: true, preserveFocus: true }),
    onError: (error) => applicationSaveStatusController.set(error.message, "dirty"),
    getSegments: () => editorSessionStore.getSegments(),
    getFilters: () => editorFilterStore.getState(),
    getDocumentId: () => applicationStore.getState().navigation.documentId,
    normalizeCase: applicationTextSafetyService.stableLower,
    provenance: segmentProvenanceService
  });

  const segmentProgressService = appRuntime.featureFactories.createSegmentProgressService({
    getSourceLanguage: () => editorSessionStore.getProject()?.sourceLang || "en",
    getSegments: () => editorSessionStore.getSegments(),
    getProjectId: () => editorSessionStore.getProject()?.id || "",
    getCachedSummary: () => editorSessionStore.getProgressSummary(),
    replaceCachedSummary: (summary) => editorSessionStore.replaceProgressSummary(summary)
  });
  const segmentProgressPresentationService = appRuntime.featureFactories.createSegmentProgressPresentationService({
    summary: { refresh: segmentProgressService.refresh },
    elements: {
      progressText: els.progressText,
      wordCountText: els.wordCountText,
      progressFill: els.progressFill
    },
    localization: uiLocalizationService
  });

  const languagePairFilterPresentationController =
    appRuntime.featureFactories.createLanguagePairFilterPresentationController({
      select: els.languagePairFilter,
      projects: { list: editorSessionStore.getProjects },
      language: {
        key: projectLanguageContextController.key,
        display: languageInputService.pairDisplay
      },
      localization: { source: uiLocalizationService.source },
      dom: {
        createElement: (tagName) => document.createElement(tagName),
        createDocumentFragment: () => document.createDocumentFragment()
      }
    });

  const projectDeletionController = appRuntime.featureFactories.createProjectDeletionController({
    session: {
      beginNavigation: () => {
        const transition = editorSessionStore.beginNavigation();
        aiCommandLifecycleCoordinator.reset();
        return transition;
      },
      getProject: editorSessionStore.getProject,
      getProjects: editorSessionStore.getProjects,
      getSegments: editorSessionStore.getSegments,
      replaceProject: editorSessionStore.replaceProject,
      replaceProjects: editorSessionStore.replaceProjects,
      replaceSegments: editorSessionStore.replaceSegments
    },
    confirmation: { ask: uiLocalizationService.confirm },
    text: { safe: applicationTextSafetyService.displaySafeText },
    autosave: { flush: (...args) => autosaveService.flush(...args) },
    commands: {
      createProjectDelete: (...args) => appRuntime?.commands?.createDeleteProjectCommand?.(...args),
      createDocumentDelete: (...args) => appRuntime?.commands?.createDeleteDocumentCommand?.(...args),
      execute: (...args) => appRuntime.commands.bus.execute(...args)
    },
    commandState: {
      selectProject: (projectId) => {
        state.commandProjectId = projectId;
      }
    },
    workspace: {
      clear: workspaceDirtyStateController.clear,
      mark: workspaceDirtyStateController.mark
    },
    navigation: {
      openProjects: applicationNavigation.openProjects,
      clearSelection: applicationNavigation.clearSelection,
      selectDocument: applicationNavigation.selectDocument,
      selectSegment: applicationNavigation.selectSegment
    },
    projects: { load: (...args) => projectCollectionLoadController.load(...args) },
    segments: { list: getProjectSegments },
    histories: { prepare: (...args) => segmentTargetStateService.prepareHistories(...args) },
    activity: { log: (...args) => projectActivityController.log(...args) },
    summaries: { refresh: (...args) => projectSummaryController.refresh(...args) },
    home: { show: (...args) => projectHomeController.show(...args) },
    status: { set: applicationSaveStatusController.set },
    history: { render: (...args) => applicationCommandHistoryController.render(...args) },
    test: {
      projectDeleteFails: (project) => Boolean(LOOPCAT_TEST_BUILD && project[PROJECT_DELETE_FAILURE_TEST_FLAG]),
      documentDeleteFails: (documentInfo) => Boolean(LOOPCAT_TEST_BUILD && documentInfo[FILE_DELETE_FAILURE_TEST_FLAG]),
      documentActivityFails: (documentInfo) =>
        Boolean(LOOPCAT_TEST_BUILD && documentInfo[FILE_DELETE_ACTIVITY_FAILURE_TEST_FLAG])
    },
    logger: console
  });

  function orderProjectsForDisplay(projects) {
    return sortProjects(projects, els.projectSortOrder.value, uiLocalizationService.locale());
  }

  const projectsViewPresentationController = appRuntime.featureFactories.createProjectsViewPresentationController({
    elements: {
      dashboard: els.projectDashboard,
      searchInput: els.projectSearchInput,
      languagePairFilter: els.languagePairFilter
    },
    session: { getProjectSummaries: () => orderProjectsForDisplay(editorSessionStore.getProjectSummaries()) },
    search: { build: projectSearchTextService.build },
    language: {
      key: projectLanguageContextController.key,
      display: projectLanguageContextController.display
    },
    text: {
      stableLower: applicationTextSafetyService.stableLower,
      displaySafeHtml: applicationTextSafetyService.displaySafeHtml,
      displaySafeText: applicationTextSafetyService.displaySafeText,
      escapeHtml: applicationTextSafetyService.escapeHtml
    },
    localization: uiLocalizationService,
    date: { format: applicationDateTimeService.date },
    dom: { createElement: (tagName) => document.createElement(tagName) },
    presentation: { replaceSafeHtml },
    vertical: { getProjects: () => verticalFeatureState?.projects },
    actions: {
      deleteProject: projectDeletionController.deleteProject,
      open: (...args) => projectOpenController.open(...args),
      clearFilters: (...args) => projectFilterControlsController.clear(...args),
      importPackage: (...args) => els.projectPackageImportInput.click(...args)
    }
  });

  const projectSummaryController = appRuntime.featureFactories.createProjectSummaryController({
    session: {
      getProject: editorSessionStore.getProject,
      getProjects: editorSessionStore.getProjects,
      getProjectSummaries: editorSessionStore.getProjectSummaries,
      getProjectSummaryRevision: editorSessionStore.getProjectSummaryRevision,
      getSegments: editorSessionStore.getSegments,
      replaceProjectSummaries: editorSessionStore.replaceProjectSummaries
    },
    segments: { list: getProjectSegments },
    progress: { project: segmentProgressService.projectProgress },
    search: { build: projectSearchTextService.build },
    language: { key: projectLanguageContextController.key },
    presentation: {
      renderLanguageFilter: languagePairFilterPresentationController.render,
      renderProjects: projectsViewPresentationController.render
    }
  });

  const termbaseSelectPresentationController = appRuntime.featureFactories.createTermbaseSelectPresentationController({
    select: els.termBaseSelect,
    resources: {
      termBaseNames: () => projectResourceContextService.contributionTermbaseLinks().map((link) => link.name),
      primaryTermBase: projectResourceContextService.primaryTermBase
    },
    dom: {
      createElement: (tagName) => document.createElement(tagName),
      createDocumentFragment: () => document.createDocumentFragment()
    },
    text: { displaySafeText: applicationTextSafetyService.displaySafeText }
  });

  const editorShellPresentationController = appRuntime.featureFactories.createEditorShellPresentationController({
    elements: {
      workspace: els.workspace,
      sidebar: els.sidebar,
      projectsView: els.projectsView,
      resourcesView: els.resourcesView,
      projectHomeView: els.projectHomeView,
      emptyState: els.emptyState,
      editorView: els.editorView,
      inspectorToggleButton: els.inspectorToggleBtn,
      projectTitle: els.projectTitle,
      projectMeta: els.projectMeta,
      projectDomainEditInput: els.projectDomainEditInput,
      domainForm: els.domainForm,
      domainError: els.domainSaveError,
      projectInfo: els.projectInfo
    },
    application: {
      getNavigation: () => applicationStore.getState().navigation,
      syncLegacy: (navigation) => applicationNavigation?.syncLegacy?.(navigation),
      dispatchLocale: (locale) =>
        applicationStore?.dispatch?.({
          type: "interface/locale-changed",
          payload: { locale }
        }),
      getInspectorOpen: () => state.inspectorOpen
    },
    session: {
      getProject: editorSessionStore.getProject,
      getSegments: editorSessionStore.getSegments,
      getActivityEvents: editorSessionStore.getActivityEvents
    },
    vertical: { getState: () => verticalFeatureState },
    localization: {
      locale: () => uiI18n?.getLocale?.(),
      source: uiLocalizationService.source,
      label: uiLocalizationService.label,
      sourceHtml: uiLocalizationService.sourceHtml,
      labelHtml: uiLocalizationService.labelHtml
    },
    language: {
      syncDesktopSpellcheck: projectLanguageContextController.syncDesktopSpellcheck,
      display: projectLanguageContextController.display
    },
    workspace: {
      renderStatus: workspaceRecoveryPresentationService.renderStatus,
      renderBackupReminder: () => workspaceBackupReminderService.render()
    },
    focus: { render: () => focusModeController.render() },
    resources: { summary: projectResourceContextService.summary },
    documents: { list: () => projectDocumentCatalogService.list() },
    text: {
      displaySafeText: applicationTextSafetyService.displaySafeText,
      displaySafeHtml: applicationTextSafetyService.displaySafeHtml,
      escapeHtml: applicationTextSafetyService.escapeHtml
    },
    ai: {
      normalizeSettings: (settings) => aiRuntimeSettingsService.normalizeProjectSettings(settings),
      storedKey: () => aiCredentialStorageService.storedOpenAiKey(),
      openAiSnapshot: () => aiCredentialStorageService.openAiSnapshot(),
      storageLabel: () => aiCredentialStorageService.openAiStorageLabel()
    },
    presentation: {
      replaceSafeHtml,
      renderAiAdministration: (model) => aiAdministrationController?.renderGlobalSettings?.(model),
      renderAiCommandCentre: () => aiProviderFormController.renderCommandCentre(),
      renderQualityWorkbench: () => qualityWorkbenchController.render(),
      renderTermbaseSelect: termbaseSelectPresentationController.render
    }
  });

  const projectHomePresentationController = appRuntime.featureFactories.createProjectHomePresentationController({
    elements: {
      title: els.projectHomeTitle,
      meta: els.projectHomeMeta,
      stats: els.projectHomeStats,
      fileCount: els.fileCountText,
      fileList: els.projectFileList
    },
    session: {
      getProject: editorSessionStore.getProject,
      getSegments: editorSessionStore.getSegments
    },
    documents: { list: () => projectDocumentCatalogService.list() },
    statistics: {
      byDocument: (documents) => projectDocumentStatisticsService.byDocument(documents),
      aggregate: (statistics) => projectDocumentStatisticsService.aggregate(statistics),
      empty: () => projectDocumentStatisticsService.empty()
    },
    resources: { summary: projectResourceContextService.summary },
    language: { display: projectLanguageContextController.display },
    text: {
      displaySafeText: applicationTextSafetyService.displaySafeText,
      displaySafeHtml: applicationTextSafetyService.displaySafeHtml,
      escapeHtml: applicationTextSafetyService.escapeHtml
    },
    localization: uiLocalizationService,
    dom: {
      createElement: (tagName) => document.createElement(tagName),
      createDocumentFragment: () => document.createDocumentFragment()
    },
    presentation: { replaceSafeHtml },
    actions: {
      deleteDocument: projectDeletionController.deleteDocument,
      mountMenu: (root, file) => fileManagementController.mountMenu(root, file, { selectable: true, omit: ["open"] }),
      openDocument: (documentId) => projectDocumentOpenController.open(documentId)
    }
  });

  const documentFilterPresentationController = appRuntime.featureFactories.createDocumentFilterPresentationController({
    select: els.documentFilter,
    navigation: {
      getDocumentId: () => applicationStore.getState().navigation.documentId,
      selectDocument: (options) => applicationNavigation.selectDocument(options)
    },
    documents: { list: () => projectDocumentCatalogService.list() },
    localization: { source: uiLocalizationService.source },
    text: { displaySafeText: applicationTextSafetyService.displaySafeText },
    dom: {
      createElement: (tagName) => document.createElement(tagName),
      createDocumentFragment: () => document.createDocumentFragment()
    }
  });

  const projectTermRefreshController = appRuntime.featureFactories.createProjectTermRefreshController({
    session: {
      getProject: editorSessionStore.getProject,
      replaceProjectTerms: editorSessionStore.replaceProjectTerms
    },
    repository: { listTerms },
    resources: { termBaseNames: projectResourceContextService.termBaseNames },
    filters: { invalidate: segmentFilterService.invalidate },
    presentation: {
      renderTermbaseSelect: termbaseSelectPresentationController.render,
      renderSegments: (...args) => segmentGridPresentationController.render(...args)
    }
  });

  const projectTermQueryService = appRuntime.featureFactories.createProjectTermQueryService({
    session: { getProject: editorSessionStore.getProject },
    repository: { listTerms },
    resources: { termBaseNames: () => projectResourceContextService.qaTermbaseLinks().map((link) => link.name) }
  });

  const projectActivityController = appRuntime.featureFactories.createProjectActivityController({
    session: {
      getProject: editorSessionStore.getProject,
      prependActivityEvent: editorSessionStore.prependActivityEvent,
      replaceActivityEvents: editorSessionStore.replaceActivityEvents
    },
    repository: { record: recordActivityEvent, list: listActivityEvents },
    workspace: { mark: workspaceDirtyStateController.mark },
    reminder: { render: () => workspaceBackupReminderService.render() },
    ids: { make: makeId },
    defaults: {
      workspaceId: () => storageConstants?.LOCAL_WORKSPACE_ID,
      userId: () => storageConstants?.LOCAL_USER_ID
    },
    clock: { iso: () => new Date().toISOString() },
    portable: { sanitize: sanitizePortableValue },
    logger: console,
    testHooks: {
      beforeOptionalCurrent: (type) => {
        if (
          LOOPCAT_TEST_BUILD &&
          ["export", "resource-export"].includes(type) &&
          editorSessionStore.getProject()?.[EXPORT_ACTIVITY_FAILURE_TEST_FLAG]
        ) {
          throw new Error("Simulated export activity log failure");
        }
        if (
          LOOPCAT_TEST_BUILD &&
          ["import", "resource-import"].includes(type) &&
          (state[IMPORT_ACTIVITY_FAILURE_TEST_FLAG] ||
            editorSessionStore.getProject()?.[IMPORT_ACTIVITY_FAILURE_TEST_FLAG])
        ) {
          throw new Error("Simulated import activity log failure");
        }
      },
      beforeOptionalProject: (type) => {
        if (
          LOOPCAT_TEST_BUILD &&
          ["import", "resource-import"].includes(type) &&
          (state[IMPORT_ACTIVITY_FAILURE_TEST_FLAG] ||
            editorSessionStore.getProject()?.[IMPORT_ACTIVITY_FAILURE_TEST_FLAG])
        ) {
          throw new Error("Simulated import activity log failure");
        }
      }
    }
  });

  const applicationAggregatePresentationController =
    appRuntime.featureFactories.createApplicationAggregatePresentationController({
      filters: { invalidate: () => segmentFilterService.invalidate() },
      presentation: {
        renderProjectList: () => projectListPresentationController.render(),
        renderEditor: editorShellPresentationController.render,
        renderProjectHome: projectHomePresentationController.render,
        renderProjectAnalysis: () => projectAnalysisController.render(),
        renderDocumentFilter: documentFilterPresentationController.render,
        renderSegments: () => segmentGridPresentationController.render(),
        renderProgress: () => segmentProgressPresentationService.render()
      }
    });

  const recentProjectCache = createRecentProjectCache({
    repository: {
      stamp: () => storageApi.readProjectCacheStamp(),
      segments: getProjectSegments,
      activity: listActivityEvents
    },
    preferences: localStorage,
    preferenceKey: `loopcat-recent-projects:${storageConstants.DB_NAME || "local"}`
  });
  window.addEventListener("loopcat-committed", () => recentProjectCache.invalidate());
  const projectOpenController = appRuntime.featureFactories.createProjectOpenController({
    preload: recentProjectCache,
    ownership: { open: (id, options) => reliabilityControls.open(id, options) },
    autosave: { flush: (...args) => autosaveService.flush(...args) },
    session: {
      beginNavigation: () => {
        const transition = editorSessionStore.beginNavigation();
        aiCommandLifecycleCoordinator.reset();
        const resumeEditing = reliabilityControls.pauseEditing();
        return {
          ...transition,
          complete: () => {
            transition.complete();
            resumeEditing();
          }
        };
      },
      replace: editorSessionStore.replace,
      getProject: editorSessionStore.getProject,
      getProjects: editorSessionStore.getProjects,
      getSegments: editorSessionStore.getSegments,
      replaceProject: editorSessionStore.replaceProject,
      replaceSegments: editorSessionStore.replaceSegments,
      replaceActivityEvents: editorSessionStore.replaceActivityEvents
    },
    command: {
      setProjectId: (projectId) => {
        state.commandProjectId = projectId;
      }
    },
    repository: {
      listSegments: getProjectSegments,
      getProject: (id) => compatibilityModules.project.getProject(id),
      listActivity: listActivityEvents
    },
    histories: { prepare: (...args) => segmentTargetStateService.prepareHistories(...args) },
    terms: {
      refresh: projectTermRefreshController.refresh,
      load: (project) =>
        project
          ? listTerms({
              sourceLang: project.sourceLang,
              targetLang: project.targetLang,
              termBaseNames: projectResourceContextService.termBaseNames(project)
            })
          : []
    },
    filters: {
      ready: () => filterPresetReady,
      restore: (projectId, options) => filterPresetController?.restoreForProject?.(projectId, options)
    },
    navigation: {
      open: (...args) => applicationNavigation?.openProject?.(...args)
    },
    presentation: { renderAll: applicationAggregatePresentationController.render },
    context: {
      getView: () => applicationStore.getState().navigation.view,
      refreshEditor: (...args) => editorContextController.refresh(...args)
    }
  });
  const projectListPresentationController = appRuntime.featureFactories.createProjectListPresentationController({
    root: els.projectList,
    session: {
      getProject: editorSessionStore.getProject,
      getProjects: () => orderProjectsForDisplay(editorSessionStore.getProjects())
    },
    dom: {
      createElement: (tagName) => document.createElement(tagName),
      createDocumentFragment: () => document.createDocumentFragment()
    },
    text: {
      displaySafeHtml: applicationTextSafetyService.displaySafeHtml,
      escapeHtml: applicationTextSafetyService.escapeHtml
    },
    language: { display: projectLanguageContextController.display },
    localization: uiLocalizationService,
    presentation: { replaceSafeHtml },
    navigation: { open: projectOpenController.open }
  });

  const projectDocumentOpenController = appRuntime.featureFactories.createProjectDocumentOpenController({
    session: {
      getProject: editorSessionStore.getProject,
      getSegments: editorSessionStore.getSegments
    },
    navigation: {
      openEditor: (...args) => applicationNavigation?.openEditor?.(...args)
    },
    presentation: { renderAll: applicationAggregatePresentationController.render },
    context: {
      refreshEditor: (...args) => editorContextController.refresh(...args)
    }
  });

  const resourceCatalogRefreshController = appRuntime.featureFactories.createResourceCatalogRefreshController({
    repository: {
      readCatalog: () => storageApi.readCatalog(),
      listTmEntries,
      listTerms: () => getAll("terms"),
      listResources: () => listResources({ includeArchived: true }),
      listProjects
    },
    presentation: {
      setResources: (...args) => resourcesController?.setResources?.(...args)
    }
  });

  const projectCollectionLoadController = appRuntime.featureFactories.createProjectCollectionLoadController({
    preload: recentProjectCache,
    repository: {
      list: listProjects,
      listCatalog: async () => (await storageApi.readCatalog()).projects,
      preview: () => storageApi.readCatalogPreview()?.projects || []
    },
    session: {
      getProject: editorSessionStore.getProject,
      getProjects: editorSessionStore.getProjects,
      replaceProjects: editorSessionStore.replaceProjects,
      pruneProjectSummaryRevisions: editorSessionStore.pruneProjectSummaryRevisions
    },
    dirty: { prune: workspaceDirtyStateController.prune },
    summaries: { refresh: projectSummaryController.refresh },
    presentation: {
      renderList: projectListPresentationController.render,
      renderEditor: editorShellPresentationController.render,
      renderTrashSummary: () => applicationTrashController.renderSummary()
    },
    selection: { open: projectOpenController.open }
  });

  const applicationCommandHistoryController = appRuntime.featureFactories.createApplicationCommandHistoryController({
    controls: { undo: els.undoBtn, redo: els.redoBtn },
    context: {
      getProjectId: () => state.commandProjectId || editorSessionStore.getProject()?.id || null,
      getView: () => applicationStore.getState().navigation.view
    },
    commands: {
      canUndo: (projectId) => appRuntime?.commands?.bus?.canUndo?.(projectId),
      canRedo: (projectId) => appRuntime?.commands?.bus?.canRedo?.(projectId),
      undo: (projectId) => appRuntime?.commands?.bus?.undo?.(projectId),
      redo: (projectId) => appRuntime?.commands?.bus?.redo?.(projectId)
    },
    edits: {
      finalizeProject: (projectId) => targetEditController.finalizeProject(projectId),
      finalizeAll: () => targetEditController.finalizeAll(),
      focusActive: (selection) => targetEditController.focusActive(selection)
    },
    session: editorSessionStore,
    projects: {
      load: projectCollectionLoadController.load,
      open: projectOpenController.open,
      readSegments: (projectId) => getProjectSegments(projectId),
      prepareHistories: (segments) => segmentTargetStateService.prepareHistories(segments)
    },
    navigation: {
      getActiveIndex: () => applicationStore.getState().navigation.activeIndex,
      selectSegment: (selection) => applicationNavigation.selectSegment(selection),
      clearSelection: () => applicationNavigation.clearSelection(),
      showProjects: () => applicationViewController.show("projects")
    },
    resources: {
      markLinkedDirty: (type, name, sourceLang, targetLang) =>
        workspaceDirtyStateController.markProjectsUsingResource(type, name, sourceLang, targetLang),
      refreshResources: resourceCatalogRefreshController.refresh,
      refreshTerms: projectTermRefreshController.refresh,
      refreshSuggestions: () => termSuggestionsController.refresh(),
      refreshEditorContext: () => editorContextController.refresh()
    },
    trash: {
      isOpen: () => Boolean(els.trashDialog?.open),
      renderList: () => applicationTrashController.renderList(),
      renderSummary: () => applicationTrashController.renderSummary()
    },
    presentation: { renderAll: applicationAggregatePresentationController.render },
    status: { set: applicationSaveStatusController.set }
  });
  const applicationTrashController = appRuntime.featureFactories.createApplicationTrashController({
    elements: {
      summaryButton: els.trashBtn,
      list: els.trashList,
      emptyButton: els.emptyTrashBtn
    },
    repository: appRuntime?.trashRepository,
    projects: { load: projectCollectionLoadController.load },
    commandHistory: {
      synchronize: applicationCommandHistoryController.synchronize,
      render: applicationCommandHistoryController.render
    },
    dialog: { open: () => dialogLifecycleController?.open?.("trash") || false },
    localization: {
      source: (value, variables) => uiLocalizationService.source(value, variables),
      confirm: (value) => uiLocalizationService.confirm(value)
    },
    text: { safe: applicationTextSafetyService.displaySafeText },
    date: { format: applicationDateTimeService.date },
    dom: {
      createElement: (tagName) => document.createElement(tagName),
      createFragment: () => document.createDocumentFragment()
    },
    status: { set: applicationSaveStatusController.set }
  });

  const segmentTargetStateService = appRuntime.featureFactories.createSegmentTargetStateService({
    getSegments: () => editorSessionStore.getSegments(),
    createId: makeId,
    nowIso: () => new Date().toISOString(),
    nowMs: () => Date.now(),
    clone: structuredClone,
    invalidateFilters: segmentFilterService.invalidate
  });

  const segmentConfirmationStateService = appRuntime.featureFactories.createSegmentConfirmationStateService({
    targetState: segmentTargetStateService,
    now: () => new Date().toISOString()
  });

  const tmMatchesController = appRuntime.featureFactories.createTmMatchesController({
    root: els.tmMatches,
    session: {
      getProject: editorSessionStore.getProject,
      getActiveSegment: applicationActiveSegmentService.get
    },
    tm: {
      getNames: projectResourceContextService.tmNames,
      getLinks: projectResourceContextService.lookupTmLinks,
      context: (segment) => {
        const segments = editorSessionStore.getSegments().filter((item) => item.documentId === segment.documentId);
        const index = segments.findIndex((item) => item.id === segment.id);
        return {
          ...linguistics.contextFor(segment, editorSessionStore.getSegments()),
          documentKey: tmDocumentContextKey(segment, index),
          previousSource: segments[index - 1]?.source || "",
          nextSource: segments[index + 1]?.source || "",
          domain: editorSessionStore.getProject()?.domain || ""
        };
      },
      findMatches: projectTmMatchService.find,
      findFragments: projectTmMatchService.findFragments,
      getTerms: () => termSuggestionsController.getResults()
    },
    onError: (error) => applicationSaveStatusController.set(error.message, "dirty"),
    localization: uiLocalizationService,
    text: { escapeHtml: applicationTextSafetyService.escapeHtml },
    safeHtml: { replace: replaceSafeHtml },
    target: { insert: (...args) => targetProducerController.insertTmTarget(...args) },
    dom: {
      createElement: (tagName) => document.createElement(tagName),
      createFragment: () => document.createDocumentFragment()
    }
  });

  const matchContextMenu = createMatchContextMenu({
    document,
    window,
    onError: (error) => applicationSaveStatusController.set(error?.message || "Match action failed", "dirty")
  });
  const openTmResourceMenu = (event) => {
    const card = event.target.closest?.("[data-match-id]");
    if (!card || !els.tmMatches.contains(card)) return;
    const match = tmMatchesController.getResults().find((item) => item.id === card.dataset.matchId);
    if (!match) return;
    event.preventDefault();
    matchContextMenu.open({
      event,
      anchor: card,
      items: [
        {
          label: uiLocalizationService.source("Insert"),
          disabled: match.safeToApply === false,
          action: () => tmMatchesController.insertMatch(match)
        },
        {
          label: uiLocalizationService.source("View / edit TM entry"),
          disabled: match.id === "previous-source-version",
          action: async () => {
            const record = await storageApi.get("tmEntries", match.id);
            if (!record?.resourceId) throw new Error("Resource entry is no longer available.");
            return appRuntime.platform.openResourceEditor({
              type: "tm",
              resourceId: record.resourceId,
              entryId: record.id
            });
          }
        }
      ]
    });
  };
  els.tmMatches.addEventListener("contextmenu", openTmResourceMenu);
  els.tmMatches.addEventListener("click", (event) => {
    if (event.pointerType === "touch") openTmResourceMenu(event);
  });
  els.tmMatches.addEventListener("keydown", (event) => {
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) openTmResourceMenu(event);
  });

  const exchange = createExchangeHost({
    document,
    getProject: editorSessionStore.getProject,
    getSegments: editorSessionStore.getSegments,
    parseTermList,
    confirm: (message) => window.confirm(message),
    projectName: (id) => editorSessionStore.getProjects().find((p) => p.id === id)?.name || id,
    selected: () => {
      const ids = new Set(segmentSelection.ids());
      return editorSessionStore.getSegments().filter((s) => ids.has(s.id));
    },
    saveProject: async (p) => {
      if (editorSessionStore.getProject()?.id !== p.id) throw Error("Project changed.");
      const updated = await updateProject(p);
      if (editorSessionStore.getProject()?.id === p.id) editorSessionStore.replaceProject(updated);
      workspaceDirtyStateController.mark(p.id);
      return updated;
    },
    refresh: () => {
      editorSessionStore.replaceQaChecks(
        editorSessionStore
          .getQaChecks()
          .filter((c) => !c.exchange && !c.packId && !String(c.type).startsWith("exchange"))
      );
      qaResultsController.render();
      qualityWorkbenchController.render();
      void termSuggestionsController.refresh().catch(console.warn);
    },
    aiHost: async () => {
      const { createExchangeAiHost, adjacentSources } = await import("../features/exchange/workflow-ai-host.js");
      return createExchangeAiHost({
        registry: aiProviderRegistry,
        readSettings: aiRuntimeSettingsService.localSettingsFromForm,
        presets: LOCAL_AI_PROVIDER_PRESETS,
        normalizeDestination: normalizedProviderBaseUrl,
        readProjectId: () => editorSessionStore.getProject()?.id || "",
        readCredential: (settings) =>
          aiCredentialStorageService.storedLocalAiKey(settings) ||
          (settings.providerId === "openai" ? aiCredentialStorageService.storedOpenAiKey() : ""),
        assertReady: aiRuntimeSettingsService.assertRuntimeReady,
        sharesExternally: localAiProviderSharesExternally,
        allowExternal: (projectId) => {
          const p = editorSessionStore.getProject();
          return p?.id === projectId && Boolean(p.aiSettings?.sendSourceToAi);
        },
        confirmSend: (info) =>
          createAiConsentDialog({ document, focusController, translate: uiLocalizationService.source })(
            "Run Exchange workflow?\n" +
              [
                info.id,
                info.model,
                info.baseUrl,
                info.external ? "External processing" : "Local runtime",
                "Scope: " + info.scope,
                "Fields: " + info.fields.join(", "),
                "Requests: " + info.requestCount + " / " + info.limit,
                "Cost: unknown"
              ].join("\n")
          ),
        readScope: async (sharing) => {
          const p = editorSessionStore.getProject(),
            s = applicationActiveSegmentService.get();
          if (!p || !s) return null;
          const originalSource = s.source;
          const linked = new Set(sharing.terminology ? projectResourceContextService.termBaseNames(p) : []);
          // A local query must use this segment and only its project's linked native
          // termbases. The Matches sidebar can also contain restricted pack overlays.
          const terms = linked.size ? await aiSegmentContextService.glossaryTermsForSegment(s) : [];
          if (
            p !== editorSessionStore.getProject() ||
            s !== applicationActiveSegmentService.get() ||
            s.source !== originalSource
          )
            throw Error("Canceled or stale workflow. No change was applied.");
          return {
            projectId: p.id,
            segmentId: s.id,
            source: s.source,
            target: s.target,
            sourceLang: p.sourceLang,
            targetLang: p.targetLang,
            revision: String(s.storageVersion || 0) + ":" + String(s.updatedAt || ""),
            locked: preTranslationService.isLockedSegment(s),
            confirmed: s.status === "confirmed",
            adjacent:
              sharing.adjacent && aiRuntimeSettingsService.localSettingsFromForm().includeNearbyContext !== false
                ? adjacentSources(s, editorSessionStore.getSegments())
                : null,
            terms: terms
              .filter((t) => linked.has(t.termBaseName) && !t.exchangeReadOnly && !t.packId)
              .slice(0, 12)
              .map((t) => ({
                sourceTerm: applicationTextSafetyService.redactSensitiveText(t.sourceTerm),
                targetTerm: applicationTextSafetyService.redactSensitiveText(t.targetTerm),
                status: t.status,
                isForbidden: t.isForbidden
              }))
          };
        },
        applyCandidate: async (scope, item, active) => {
          const stillCurrent = () => {
            const p = editorSessionStore.getProject(),
              s = applicationActiveSegmentService.get();
            return Boolean(
              active() &&
              s &&
              p?.id === scope.projectId &&
              s.id === scope.segmentId &&
              s.source === scope.source &&
              (s.target || "") === scope.target &&
              String(s.storageVersion || 0) + ":" + String(s.updatedAt || "") === scope.revision &&
              !preTranslationService.isLockedSegment(s) &&
              s.status !== "confirmed" &&
              !protectedTagInspectionService.missing({ ...s, target: item.text }).length
            );
          };
          if (!stillCurrent()) throw Error("This segment changed or the draft is missing protected tags.");
          const suggestion = {
            id: makeId("exchange-ai"),
            suggestedTarget: item.text,
            provider: item.providerId,
            model: item.model,
            origin: "Exchange"
          };
          const applied = await aiSuggestionApplicationController.apply(suggestion.id, {
            transientSuggestion: suggestion,
            stillCurrent
          });
          if (!applied) throw Error("The draft was not applied. Check the segment and save status.");
          return true;
        }
      });
    }
  });
  const termSuggestionsController = appRuntime.featureFactories.createTermSuggestionsController({
    root: els.termSuggestions,
    session: {
      getProject: editorSessionStore.getProject,
      getActiveSegment: applicationActiveSegmentService.get
    },
    terms: {
      getNames: projectResourceContextService.termBaseNames,
      getLinks: projectResourceContextService.lookupTermbaseLinks,
      find: async (query) => {
        const native = await findTerms(query);
        let extra = [];
        try {
          extra = await exchange.terms(query);
        } catch (error) {
          console.warn("Exchange term lookup unavailable.", error?.name);
        }
        if (!extra.length) return native;
        const priorities = new Map(
          (query.resourceLinks || []).flatMap((r) => [
            [r.resourceId, r.priority || 0],
            [r.name, r.priority || 0]
          ])
        );
        return [
          ...native.map((t) => ({
            ...t,
            exchangePriority: priorities.get(t.resourceId) || priorities.get(t.termBaseName) || 0
          })),
          ...extra
        ].sort((a, b) => a.exchangePriority - b.exchangePriority);
      }
    },
    localization: uiLocalizationService,
    text: { escapeHtml: applicationTextSafetyService.escapeHtml },
    safeHtml: { replace: replaceSafeHtml },
    contextMenu: matchContextMenu,
    mutation: {
      deleteTerm: (...args) => resourceMutationController.deleteTerm(...args),
      copyTerm: (term) =>
        quickTermCaptureController.open({
          sourceText: term.sourceTerm,
          targetText: term.targetTerm,
          activeOnly: true,
          termStatus: term.status
        }),
      editTerm: (term) =>
        term.resourceId
          ? appRuntime.platform.openResourceEditor({ type: "tb", resourceId: term.resourceId, entryId: term.id })
          : termFormController.edit(term)
    },
    target: { insert: (...args) => targetProducerController.insertTermTarget(...args) },
    dom: {
      createElement: (tagName) => document.createElement(tagName),
      createFragment: () => document.createDocumentFragment()
    }
  });

  const termFormController = appRuntime.featureFactories.createTermFormController({
    elements: {
      form: els.termForm,
      source: els.sourceTermInput,
      target: els.targetTermInput,
      notes: els.termNotesInput,
      termbase: els.termBaseSelect,
      forbidden: els.termForbiddenInput,
      submit: document.querySelector("#termSaveBtn"),
      cancel: document.querySelector("#termCancelBtn")
    },
    session: { getProject: editorSessionStore.getProject },
    resources: {
      primaryName: projectResourceContextService.primaryTermBase,
      markProjectsUsingDirty: workspaceDirtyStateController.markProjectsUsingResource
    },
    repository: {
      update: (term, values) => resourceMutationController.saveTerm(term, values),
      save: async (term) => {
        const project = editorSessionStore.getProject();
        const activeTermBaseId = project?.activeTermBaseId || null;
        const selected = projectResourceContextService
          .contributionTermbaseLinks(project)
          .find((link) => link.name === term.termBaseName && link.resourceId !== activeTermBaseId);
        const result = await saveTermPair({
          projectId: project?.id,
          activeTermBaseId,
          extraTermBaseIds: selected ? [selected.resourceId] : [],
          source: term.sourceTerm,
          target: term.targetTerm,
          metadata: { notes: term.notes, status: term.isForbidden ? "forbidden" : "preferred" }
        });
        return result.saved[0] || { ...term, id: result.skipped[0]?.termId || "", resourceId: activeTermBaseId };
      }
    },
    presentation: {
      openEditor: () => dialogLifecycleController.open("term-edit", { initialFocus: els.sourceTermInput }),
      closeEditor: () => dialogLifecycleController.close("term-edit"),
      renderTermbaseSelect: termbaseSelectPresentationController.render,
      refreshProjectTerms: projectTermRefreshController.refresh,
      refreshSuggestions: termSuggestionsController.refresh
    },
    status: { set: applicationSaveStatusController.set },
    logger: console,
    testHooks: {
      beforeSave: () => {
        if (LOOPCAT_TEST_BUILD && els.termForm[TERM_FORM_SAVE_FAILURE_TEST_FLAG]) {
          throw new Error("Simulated term form save failure");
        }
      }
    }
  });

  dialogLifecycleController.register({
    id: "term-edit",
    dialog: document.querySelector("#termEditDialog"),
    initialFocus: els.sourceTermInput,
    onClose: () => termFormController.cancel()
  });

  const projectDomainController = appRuntime.featureFactories.createProjectDomainController({
    elements: { form: els.domainForm, input: els.projectDomainEditInput, error: els.domainSaveError },
    session: {
      getProject: editorSessionStore.getProject,
      getProjects: editorSessionStore.getProjects,
      replaceProject: editorSessionStore.replaceProject,
      replaceProjects: editorSessionStore.replaceProjects
    },
    repository: { update: updateProject },
    presentation: {
      refreshSummaries: projectSummaryController.refresh,
      renderAll: applicationAggregatePresentationController.render
    },
    workspace: { markDirty: workspaceDirtyStateController.mark },
    status: { set: applicationSaveStatusController.set },
    clone: structuredClone,
    testHooks: {
      beforeSave: () => {
        if (LOOPCAT_TEST_BUILD && editorSessionStore.getProject()[PROJECT_DOMAIN_SAVE_FAILURE_TEST_FLAG]) {
          throw new Error("Simulated project domain save failure");
        }
      }
    }
  });

  const segmentTmSaveController = appRuntime.featureFactories.createSegmentTmSaveController({
    session: { getProject: editorSessionStore.getProject },
    selection: { getActiveSegment: applicationActiveSegmentService.get },
    tm: {
      saveEntry: saveTmEntry,
      mainName: projectResourceContextService.mainTm,
      mainLink: projectResourceContextService.mainTmLink,
      refreshMatches: tmMatchesController.refresh
    },
    workspace: { markDirty: workspaceDirtyStateController.mark },
    status: { set: applicationSaveStatusController.set },
    testHooks: {
      beforeSave: (segment) => {
        if (LOOPCAT_TEST_BUILD && segment[SAVE_TM_FAILURE_TEST_FLAG]) {
          throw new Error("Simulated TM save failure");
        }
      }
    }
  });

  const projectDocumentManifestService = appRuntime.featureFactories.createProjectDocumentManifestService({
    session: { getProject: editorSessionStore.getProject },
    names: { clean: projectNameService.clean },
    text: { lower: applicationTextSafetyService.stableLower }
  });

  const projectDocumentCatalogService = appRuntime.featureFactories.createProjectDocumentCatalogService({
    getProject: () => editorSessionStore.getProject(),
    getManifest: projectDocumentManifestService.manifest,
    getSegments: () => editorSessionStore.getSegments(),
    getSelectedDocumentId: () => applicationStore.getState().navigation.documentId,
    normalizeType: applicationTextSafetyService.stableLower
  });

  const projectDocumentStatisticsService = appRuntime.featureFactories.createProjectDocumentStatisticsService({
    getDocuments: projectDocumentCatalogService.list,
    getSegments: () => editorSessionStore.getSegments(),
    sourceWordCount: segmentProgressService.sourceWordCount,
    sourceWordMetrics: segmentProgressService.sourceWordMetrics
  });

  const aiContextController = appRuntime?.featureFactories?.createAiContextController?.({
    adminSection: els.aiSettingsForm,
    adminMount: els.projectAiSettingsMount,
    suggestionList: els.aiSuggestionList,
    suggestionMount: els.contextualAiSuggestionMount,
    outputDrawer: els.localAiOutputDrawer,
    outputMount: els.contextualAiOutputMount,
    providerStatusText: els.localAiStatusText,
    contextualStatus: els.contextualAiStatus
  });
  aiContextController?.mount?.();
  els.contextualAiProgressMount.append(els.localAiProgress);

  const aiAdministrationController = appRuntime?.featureFactories?.createAiAdministrationController?.({
    elements: {
      saveSettingsButton: els.saveAiSettingsBtn,
      aiEnabledInput: els.aiEnabledInput,
      aiProviderInput: els.aiProviderInput,
      aiModelInput: els.aiModelInput,
      openAiApiKeyInput: els.openAiApiKeyInput,
      rememberOpenAiKeyInput: els.rememberOpenAiKeyInput,
      clearOpenAiKeyButton: els.clearOpenAiKeyBtn,
      aiConnectionStatus: els.aiConnectionStatus,
      aiSendSourceInput: els.aiSendSourceInput,
      aiUseTmInput: els.aiUseTmInput,
      aiUseTbInput: els.aiUseTbInput,
      aiStyleGuideInput: els.aiStyleGuideInput,
      contextualTranslateButton: els.contextualAiTranslateBtn,
      contextualReviewButton: els.contextualAiReviewBtn,
      contextualRepairButton: els.contextualAiRepairBtn,
      contextualPolishButton: els.contextualAiPolishBtn,
      contextualVariantsButton: els.contextualAiVariantsBtn,
      contextualApplyTermsButton: els.contextualAiApplyTermsBtn,
      contextualCancelButton: els.contextualAiCancelBtn,
      openAiSuggestionButton: els.openAiSuggestionBtn,
      privacyNote: els.localAiPrivacyNote,
      providerPresetSelect: els.localAiPresetSelect,
      providerSelect: els.localAiProviderSelect,
      baseUrlInput: els.localAiBaseUrlInput,
      localCloudPresetButton: els.localAiLocalCloudPresetBtn,
      cloudPresetButton: els.localAiCloudPresetBtn,
      status: els.localAiStatus,
      statusText: els.localAiStatusText,
      providerSummary: els.localAiProviderSummary,
      hostedKeyControls: els.localAiHostedKeyControls,
      localAiApiKeyInput: els.localAiApiKeyInput,
      rememberLocalAiKeyInput: els.rememberLocalAiKeyInput,
      clearLocalAiKeyButton: els.clearLocalAiKeyBtn,
      testConnectionButton: els.localAiTestBtn,
      startLmStudioButton: els.localAiStartLmStudioBtn,
      refreshModelsButton: els.localAiRefreshModelsBtn,
      modelSelect: els.localAiModelSelect,
      modelInput: els.localAiModelInput,
      pullModelWrap: els.localAiPullModelWrap,
      pullModelButton: els.localAiPullModelBtn,
      sourceLanguageInput: els.localAiSourceLangInput,
      sourceCodeInput: els.localAiSourceCodeInput,
      targetLanguageInput: els.localAiTargetLangInput,
      targetCodeInput: els.localAiTargetCodeInput,
      modeSelect: els.localAiModeSelect,
      concurrencyInput: els.localAiConcurrencyInput,
      timeoutInput: els.localAiTimeoutInput,
      overwriteInput: els.localAiOverwriteInput,
      includeContextInput: els.localAiIncludeContextInput,
      preserveConfirmedInput: els.localAiPreserveConfirmedInput,
      pretranslateButton: els.localAiPretranslateBtn,
      cancelButton: els.localAiCancelBtn,
      progress: els.localAiProgress,
      promptModeSelect: els.localAiPromptModeSelect,
      sampleInput: els.localAiSampleInput,
      promptPreview: els.localAiPromptPreview,
      promptTestButton: els.localAiPromptTestBtn,
      reviewSegmentButton: els.localAiReviewSegmentBtn,
      reviewBatchButton: els.localAiReviewBatchBtn,
      repairSegmentButton: els.localAiRepairTagsBtn,
      repairBatchButton: els.localAiRepairTagsBatchBtn,
      polishSegmentButton: els.localAiPolishDraftBtn,
      polishBatchButton: els.localAiPolishBatchBtn,
      adaptModeSelect: els.localAiAdaptModeSelect,
      adaptSegmentButton: els.localAiAdaptDraftBtn,
      adaptBatchButton: els.localAiAdaptBatchBtn,
      variantModeSelect: els.localAiVariantModeSelect,
      variantsSegmentButton: els.localAiSuggestVariantsBtn,
      variantsBatchButton: els.localAiSuggestVariantsBatchBtn,
      applyTermsSegmentButton: els.localAiApplyTermsBtn,
      applyTermsBatchButton: els.localAiApplyTermsBatchBtn,
      extractTermsSegmentButton: els.localAiExtractTermsBtn,
      extractTermsBatchButton: els.localAiExtractTermsBatchBtn,
      projectBriefButton: els.localAiProjectBriefBtn,
      outputDrawer: els.localAiOutputDrawer,
      promptOutput: els.localAiPromptOutput
    },
    actions: {
      saveSettings: (...args) => aiSettingsPersistenceController.save(...args),
      contextualTranslate: (...args) => aiPretranslationController.pretranslate(...args),
      reviewSegment: (...args) => aiReviewController.reviewActive(...args),
      repairSegment: (...args) => aiTagRepairController.repairActive(...args),
      polishSegment: (...args) => aiDraftEditingController.polishActive(...args),
      variantsSegment: (...args) => aiAlternativesController.suggestActive(...args),
      applyTermsSegment: (...args) => aiTerminologyApplicationController.applyActive(...args),
      openAiSuggestion: (...args) => aiOpenAiSuggestionController.create(...args),
      cancel: (...args) => aiCommandLifecycleCoordinator.cancel(...args),
      testConnection: (...args) => aiProviderAdministrationOperationsController.testConnection(...args),
      startLmStudio: (...args) => aiProviderAdministrationOperationsController.startServerAndTest(...args),
      refreshModels: (...args) => aiProviderAdministrationOperationsController.refreshModels(...args),
      pullModel: (...args) => aiProviderAdministrationOperationsController.pullModel(...args),
      promptTest: (...args) => aiPromptTestController.testPrompt(...args),
      reviewBatch: (...args) => aiReviewController.reviewBatch(...args),
      repairBatch: (...args) => aiTagRepairController.repairBatch(...args),
      polishBatch: (...args) => aiDraftEditingController.polishBatch(...args),
      adaptSegment: (...args) => aiDraftEditingController.adaptActive(...args),
      adaptBatch: (...args) => aiDraftEditingController.adaptBatch(...args),
      variantsBatch: (...args) => aiAlternativesController.suggestBatch(...args),
      applyTermsBatch: (...args) => aiTerminologyApplicationController.applyBatch(...args),
      extractTermsSegment: (...args) => aiTerminologyExtractionController.extractActive(...args),
      extractTermsBatch: (...args) => aiTerminologyExtractionController.extractBatch(...args),
      pretranslate: (...args) => aiPretranslationController.pretranslate(...args),
      projectBrief: (...args) => aiProjectBriefController.generate(...args),
      presetChange: (...args) => aiProviderFormController.handlePresetChange(...args),
      providerChange: (...args) => aiProviderFormController.handleProviderChange(...args),
      baseUrlInput: (...args) => aiProviderFormController.handleBaseUrlInput(...args),
      clearLocalKey: (...args) => aiProviderFormController.handleClearLocalKey(...args),
      clearOpenAiKey: (...args) => aiProviderFormController.handleClearOpenAiKey(...args),
      formChanged: (...args) => aiProviderFormController.handleFormChanged(...args),
      languageChanged: (...args) => aiProviderFormController.handleLanguageChanged(...args)
    },
    source: uiLocalizationService.source,
    onError: (error) => applicationSaveStatusController.set(error?.message || "AI action failed.", "dirty")
  });
  aiAdministrationController?.mount?.();

  const verticalFeatureState = (() => {
    if (LOOPCAT_TEST_BUILD) window.__loopcatTopLevelCheckpoint = "creating vertical feature controllers";
    const factories = appRuntime?.featureFactories;
    if (!factories) return null;
    return Object.freeze({
      dashboard: factories.createDashboardController({ root: els.projectHomeView }),
      editor: factories.createEditorController({
        workspace: els.workspace,
        sidebar: els.sidebar,
        projectsView: els.projectsView,
        resourcesView: els.resourcesView,
        dashboardView: els.projectHomeView,
        emptyView: els.emptyState,
        editorView: els.editorView
      }),
      filters: editorFilterStore,
      inspector: factories.createInspectorController({
        root: els.sidebar,
        getActiveIndex: () => applicationStore.getState().navigation.activeIndex,
        translate: uiLocalizationService.source,
        refreshInfo: () =>
          renderSegmentInfo({
            project: editorSessionStore.getProject(),
            segment: applicationActiveSegmentService.get(),
            evidence: qualityWorkbenchController.evidence()
          }),
        preferencesRepository: appRuntime.preferencesRepository
      }),
      projects: factories.createProjectsController({ root: els.projectDashboard }),
      segmentGrid: factories.createSegmentGridController({
        navigation: applicationNavigation,
        viewport: els.segmentGridWrap,
        rowHeight: SEGMENT_ROW_HEIGHT,
        rowBuffer: SEGMENT_ROW_BUFFER,
        requestFrame: requestAnimationFrame
      })
    });
  })();
  verticalFeatureState?.inspector?.mount?.();

  segmentGridPresentationController = appRuntime.featureFactories.createSegmentGridPresentationController({
    document,
    body: els.segmentBody,
    viewport: els.segmentGridWrap,
    filters: { visibleIndexes: segmentFilterService.visibleIndexes },
    application: { getActiveIndex: () => applicationStore.getState().navigation.activeIndex },
    grid: verticalFeatureState.segmentGrid,
    rows: segmentRowPresentationService,
    localization: uiLocalizationService,
    focusFilteredOut: () => els.segmentSearchInput.focus(),
    rowHeight: SEGMENT_ROW_HEIGHT
  });

  const autosaveService = appRuntime.featureFactories.createAutosaveService({
    editorSessionStore,
    repository: {
      save: saveSegmentRecord,
      saveMany: saveSegmentRecords
    },
    editLifecycle: {
      finalize: (segmentId) => targetEditController?.finalize?.(segmentId),
      finalizeProject: (projectId) => targetEditController?.finalizeProject?.(projectId) || [],
      finalizeAll: () => targetEditController?.finalizeAll?.() || []
    },
    status: { set: applicationSaveStatusController.setPersistence },
    onSaved: revisionHistoryPresentationService.render,
    testHooks: {
      beforeSave: (segment) => {
        const current = LOOPCAT_TEST_BUILD && editorSessionStore.getSegments().find((item) => item.id === segment.id);
        if (LOOPCAT_TEST_BUILD && (current || segment)[FLUSH_PENDING_SAVE_FAILURE_TEST_FLAG]) {
          throw new Error("Simulated pending save flush failure");
        }
        if (LOOPCAT_TEST_BUILD && (current || segment)[AUTOSAVE_SAVE_FAILURE_TEST_FLAG]) {
          Reflect.deleteProperty(segment, AUTOSAVE_SAVE_FAILURE_TEST_FLAG);
          if (current) Reflect.deleteProperty(current, AUTOSAVE_SAVE_FAILURE_TEST_FLAG);
          throw new Error("Simulated autosave save failure");
        }
      },
      beforeFlush: (segments) => {
        if (
          LOOPCAT_TEST_BUILD &&
          segments.some(
            (segment) =>
              (editorSessionStore.getSegments().find((item) => item.id === segment.id) || segment)[
                FLUSH_PENDING_SAVE_FAILURE_TEST_FLAG
              ]
          )
        ) {
          throw new Error("Simulated pending save flush failure");
        }
      }
    }
  });
  const commandPersistence = createCommandPersistenceService({
    autosave: autosaveService,
    session: editorSessionStore,
    repository: { save: saveSegmentRecord, saveMany: saveSegmentRecords },
    setTimer: setTimeout
  });
  function saveSegment(segment, options) {
    return commandPersistence.save(segment, options);
  }
  function saveSegments(segments, options) {
    return commandPersistence.saveMany(segments, options);
  }
  const segmentCommandRestorationController = appRuntime.featureFactories.createSegmentCommandRestorationController({
    onPresentationError: (error) =>
      applicationSaveStatusController.set(`Saved; display refresh failed: ${error.message}`, "dirty"),
    editorSessionStore,
    targetState: segmentTargetStateService,
    autosave: { clear: autosaveService.clear, retry: autosaveService.debounce },
    persistence: {
      save: saveSegment,
      saveMany: saveSegments,
      restoreResourceSegment: (segment) => {
        const segments = editorSessionStore.getSegments().filter((item) => item.documentId === segment.documentId);
        const index = segments.findIndex((item) => item.id === segment.id);
        return commandPersistence.run([segment], () =>
          restoreSegmentWithMainTm(editorSessionStore.getProject(), segment, {
            ...linguistics.contextFor(segment, editorSessionStore.getSegments()),
            documentKey: tmDocumentContextKey(segment, index),
            previousSource: segments[index - 1]?.source || "",
            nextSource: segments[index + 1]?.source || ""
          })
        );
      }
    },
    selection: {
      getActiveSegment: applicationActiveSegmentService.get,
      select: (index, segmentId) => applicationNavigation.selectSegment({ activeIndex: index, segmentId }),
      selectGrid: (index, segmentId) => verticalFeatureState?.segmentGrid?.selectSegment(index, segmentId),
      inspect: (segmentId) => verticalFeatureState?.inspector?.setContext({ segmentId }),
      normalize: (...args) => targetEditController.normalizeSelection(...args),
      focus: (...args) => targetEditController.focusActive(...args),
      navigateNext: (...args) => segmentNavigationController.nextOpen(...args)
    },
    filters: { invalidate: segmentFilterService.invalidate },
    presentation: {
      renderSegments: segmentGridPresentationController.render,
      renderProgress: segmentProgressPresentationService.render,
      renderHistory: revisionHistoryPresentationService.render,
      renderAll: applicationAggregatePresentationController.render,
      refreshContext: () => editorContextController.refresh()
    },
    workspace: { markDirty: workspaceDirtyStateController.mark },
    clone: structuredClone,
    now: () => new Date().toISOString()
  });
  let spelling;
  const lazyReportServices = appRuntime.featureFactories.createLazyReportServices({
    data: {
      spelling: () => spelling?.scan(),
      session: {
        getProject: editorSessionStore.getProject,
        getSegments: editorSessionStore.getSegments
      },
      autosave: autosaveService,
      resources: {
        getTmNames: projectResourceContextService.tmNames,
        getTermBaseNames: projectResourceContextService.termBaseNames,
        summarize: projectResourceContextService.summary
      },
      repositories: { getAllByIndex, listTerms, listActivityEvents },
      portable: { sanitize: sanitizePortableValue },
      exchange,
      reporting: { validateExportReadiness, analyzeProject, runQaChecks, buildQualityPassportData },
      worker: workerClient,
      tags: { forSegment: protectedTagInspectionService.sourceTags, missing: protectedTagInspectionService.missing },
      redactSensitiveText: applicationTextSafetyService.redactSensitiveText,
      timestamp: () => new Date().toISOString()
    }
  });
  const reportDataService = lazyReportServices.data;
  let qualityReviewController;
  let projectQaController;
  const renderSegmentInfo = createInspectorSegmentInfo({
    list: document.querySelector("#segmentInfo"),
    empty: document.querySelector("#segmentInfoEmpty"),
    segmentLabels: segmentLabelService,
    riskLevel: qualityPresentationService.riskLevel,
    dateTime: applicationDateTimeService.dateTime,
    localization: uiLocalizationService
  });
  const qualityWorkbenchController = appRuntime.featureFactories.createQualityWorkbenchController({
    session: {
      getProject: editorSessionStore.getProject,
      getSegments: editorSessionStore.getSegments,
      getQaChecks: editorSessionStore.getQaChecks,
      getQualityRiskQueue: editorSessionStore.getQualityRiskQueue,
      replaceQualityRiskQueue: editorSessionStore.replaceQualityRiskQueue
    },
    scope: { currentSegments: projectDocumentCatalogService.currentSegments },
    selection: {
      getSegment: applicationActiveSegmentService.get,
      getActiveIndex: () => applicationStore.getState().navigation.activeIndex
    },
    quality: { buildRiskQueue, scoreSegment },
    documents: {
      getSelectedId: () => applicationStore.getState().navigation.documentId,
      clearSelection: () => {
        applicationNavigation.selectDocument({ documentId: "" });
        els.documentFilter.value = applicationStore.getState().navigation.documentId;
      }
    },
    filters: {
      matches: segmentFilterService.matches,
      reset: () => {
        editorFilterStore.update({ query: "", status: "all", reviewState: "", aiState: "" });
        els.segmentSearchInput.value = "";
        els.segmentStatusFilter.value = "all";
        if (els.reviewStateFilter) els.reviewStateFilter.value = "";
        if (els.aiSegmentFilter) els.aiSegmentFilter.value = "";
      }
    },
    qa: { run: (...args) => projectQaController.run(...args) },
    navigation: { select: (index) => segmentNavigationController.select(index) },
    presentation: {
      renderSegments: segmentGridPresentationController.render,
      renderWorkbench: (viewModel) => {
        qualityReviewController?.renderQuality?.(viewModel);
        renderSegmentInfo(viewModel);
      }
    },
    focus: { target: focusQualityFinding },
    status: { set: applicationSaveStatusController.set }
  });
  projectQaController = appRuntime.featureFactories.createProjectQaController({
    extendChecks: (checks, rows) =>
      unresolved(
        [...checks, ...extendedChecks(rows, editorSessionStore.getProject(), editorSessionStore.getSegments())],
        rows
      ),
    spelling: () => spelling?.scan(),
    elements: { runButton: els.runQaBtn },
    session: {
      getProject: editorSessionStore.getProject,
      replaceQaChecks: editorSessionStore.replaceQaChecks,
      replaceQualityRiskQueue: editorSessionStore.replaceQualityRiskQueue
    },
    terms: {
      list: listTerms,
      getNames: projectResourceContextService.termBaseNames,
      getLinks: projectResourceContextService.qaTermbaseLinks
    },
    documents: { currentSegments: projectDocumentCatalogService.currentSegments },
    tags: {
      sourceTags: protectedTagInspectionService.sourceTags,
      missing: protectedTagInspectionService.missing
    },
    exchange,
    qa: { runChecks: runQaChecks },
    worker: workerClient,
    presentation: {
      clearResults: qaResultsController.clear,
      renderResults: qaResultsController.render,
      buildRiskQueue: qualityWorkbenchController.buildQueue,
      renderWorkbench: qualityWorkbenchController.render
    },
    navigation: { getDocumentId: () => applicationStore.getState().navigation.documentId },
    activity: { log: projectActivityController.log },
    status: { set: applicationSaveStatusController.set },
    logger: console,
    testHooks: {
      beforeRun: () => {
        if (LOOPCAT_TEST_BUILD && editorSessionStore.getProject()[QA_RUN_FAILURE_TEST_FLAG]) {
          throw new Error("Simulated QA run failure");
        }
      },
      beforeActivity: () => {
        if (LOOPCAT_TEST_BUILD && editorSessionStore.getProject()[QA_ACTIVITY_FAILURE_TEST_FLAG]) {
          throw new Error("Simulated QA activity log failure");
        }
      }
    }
  });
  const reportExportController = lazyReportServices.createExports({
    session: {
      getProject: editorSessionStore.getProject,
      replaceQaChecks: editorSessionStore.replaceQaChecks,
      replaceQualityRiskQueue: editorSessionStore.replaceQualityRiskQueue
    },
    application: { clearQaFilter: qaResultsController.clear },
    documents: reportDocumentCompositionService,
    fileSafeName: applicationTextSafetyService.fileSafeName,
    download: applicationDownloadController.download,
    presentation: {
      renderQaResults: qaResultsController.render,
      renderQualityWorkbench: qualityWorkbenchController.render,
      renderValidationReport: applicationValidationPresentationController.render
    },
    validation: { reportCount },
    activity: { logOptionalProject: projectActivityController.logOptional },
    status: {
      appendActivityWarning: projectActivityController.appendWarning,
      exportMode: projectActivityController.statusMode,
      set: applicationSaveStatusController.set
    }
  });
  const localizationDownloadMimeTypeService = appRuntime.featureFactories.createLocalizationDownloadMimeTypeService({
    normalizeExtension: applicationTextSafetyService.stableLower,
    xliff: { documentTypes: XLIFF_DOCUMENT_TYPES, mimeType: xliffMimeType }
  });
  const deliveryExportController = appRuntime.featureFactories.createDeliveryExportController({
    exchange,
    recoveryEnabled: true,
    verifyNativeWrites: Boolean(window.LoopCATDesktop?.beginExport),
    exportPackageNative: (projectId, documentId, rows, project) =>
      assignmentService.exportNative(projectId, documentId, rows, project),
    savePackageNative: async (filename, result, operation) => {
      const destination = await createVerifiedOutputService(window).choose(filename, result.mime, {
        verification: "bytes",
        expectedDigest: result.digest
      });
      try {
        operation?.assertCurrent();
        if (!destination) return applicationDownloadController.download(filename, result.bytes, result.mime);
        const writer = destination.writable.getWriter();
        try {
          for (let offset = 0; offset < result.bytes.length; offset += 1024 * 1024) {
            operation?.assertCurrent();
            await writer.write(result.bytes.subarray(offset, offset + 1024 * 1024));
          }
          operation?.assertCurrent();
          await writer.close();
        } finally {
          writer.releaseLock();
        }
        return await destination.verify(result.digest);
      } catch (error) {
        await destination?.abort?.().catch(() => {});
        throw error;
      }
    },
    session: {
      beginOperation: editorSessionStore.beginOperation,
      getProject: editorSessionStore.getProject,
      getSegments: editorSessionStore.getSegments,
      replaceQaChecks: editorSessionStore.replaceQaChecks
    },
    application: {
      getDocumentId: () => applicationStore.getState().navigation.documentId,
      clearQaFilter: qaResultsController.clear
    },
    autosave: autosaveService,
    documents: { list: projectDocumentCatalogService.list, type: projectDocumentCatalogService.type },
    terms: { listForValidation: projectTermQueryService.listForValidation },
    delivery: {
      plan: planDeliveryExport,
      validate: validateExportReadiness,
      reportCount,
      reportSummary
    },
    localization: { source: uiLocalizationService.source },
    confirm: (message) => window.confirm(message),
    displaySafeText: applicationTextSafetyService.displaySafeText,
    qa: {
      worker: workerClient,
      run: runQaChecks,
      tagsForSegment: protectedTagInspectionService.sourceTags,
      missingTags: protectedTagInspectionService.missing
    },
    formats: {
      localizationTypes: LOCALIZATION_EXPORT_TYPES,
      xliffDocumentTypes: XLIFF_DOCUMENT_TYPES,
      buildTargetDocx,
      buildBilingualDocx,
      buildTargetXliff,
      buildLocalizationFile,
      buildXliff12: buildXliff,
      buildXliff22,
      localizationMimeType: localizationDownloadMimeTypeService.forExtension,
      xliffMimeType
    },
    fileSafeName: applicationTextSafetyService.fileSafeName,
    download: applicationDownloadController.download,
    presentation: {
      renderValidationReport: applicationValidationPresentationController.render,
      renderQaResults: qaResultsController.render
    },
    activity: { logOptionalProject: projectActivityController.logOptional },
    status: {
      appendActivityWarning: projectActivityController.appendWarning,
      exportMode: projectActivityController.statusMode,
      set: applicationSaveStatusController.set
    }
  });
  const projectResourceTransferController = appRuntime.featureFactories.createProjectResourceTransferController({
    transfer: createResourceTransferService({ ...compatibilityModules }),
    decodingOptions: textEncodingInputService.decodingOptions,
    session: { getProject: editorSessionStore.getProject },
    files: {
      assertSize: (file, label) => fileImportService.assertSize(file, label, MAX_RESOURCE_IMPORT_BYTES),
      readText: fileImportService.readText,
      reportProgress: applicationImportProgressController.reportProgress,
      progressDetail: fileImportService.progressDetail,
      yieldToUi: applicationImportProgressController.yieldToUi
    },
    parsers: {
      parseTmx: parseTmxAsync,
      parseTbx: parseTbxAsync,
      parseTermList,
      parseTermWorkbook
    },
    repositories: { importTmEntries, importTerms, getAllByIndex, listTerms },
    resources: {
      mainTmName: projectResourceContextService.mainTm,
      mainTmLink: projectResourceContextService.mainTmLink,
      projectTmNames: projectResourceContextService.tmNames,
      selectedTermBaseName: () => els.termBaseSelect.value || projectResourceContextService.primaryTermBase(),
      selectedTermBaseLink: () => {
        const selectedName = els.termBaseSelect.value || projectResourceContextService.primaryTermBase();
        return (
          projectResourceContextService
            .links(editorSessionStore.getProject())
            .find((link) => link.type === "termbase" && link.name === selectedName) || null
        );
      },
      primaryTermBaseName: projectResourceContextService.primaryTermBase,
      projectTermBaseNames: projectResourceContextService.termBaseNames,
      markProjectsUsingDirty: workspaceDirtyStateController.markProjectsUsingResource
    },
    refresh: {
      tmMatches: tmMatchesController.refresh,
      projectTerms: projectTermRefreshController.refresh,
      terms: termSuggestionsController.refresh
    },
    builders: { buildTmx, buildTbx },
    fileSafeName: applicationTextSafetyService.fileSafeName,
    download: applicationDownloadController.download,
    activity: { logOptionalProject: projectActivityController.logOptional },
    status: {
      appendActivityWarning: projectActivityController.appendWarning,
      exportMode: projectActivityController.statusMode,
      set: applicationSaveStatusController.set
    }
  });
  const applyProductivityBatch = createProductivityBatch({
    session: editorSessionStore,
    state: segmentTargetStateService,
    tags: protectedTagInspectionService,
    bus: appRuntime.commands.bus,
    flush: autosaveService.flush,
    getMany: storageApi.getMany,
    save: saveSegments,
    restore: segmentCommandRestorationController.restorePatches,
    activeId: () => applicationActiveSegmentService.get()?.id,
    refresh(projectId) {
      workspaceDirtyStateController.mark(projectId);
      applicationCommandHistoryController.render();
      segmentFilterService.invalidate();
      segmentGridPresentationController.render({ preserveScroll: true });
      segmentProgressPresentationService.render();
      revisionHistoryPresentationService.render();
      void editorContextController.refresh().catch(console.warn);
    }
  });
  let productivityTools;
  const segmentConfirmationController = appRuntime.featureFactories.createSegmentConfirmationController({
    onConfirmed: (project, segment) => productivityTools?.confirmed(project, segment),
    element: els.confirmBtn,
    editorSessionStore,
    commands: {
      bus: appRuntime.commands.bus,
      create: appRuntime.commands.createConfirmSegmentCommand,
      changed: applicationCommandHistoryController.render
    },
    selection: {
      getActiveIndex: () => applicationStore.getState().navigation.activeIndex,
      focusTarget: (...args) => targetEditController.focusActive(...args),
      goToNextOpen: (...args) => segmentNavigationController.nextOpen(...args)
    },
    validation: {
      missingTags: protectedTagInspectionService.missing,
      tagLabel: protectedTagInspectionService.displayText
    },
    filters: { matches: segmentFilterService.matches, invalidateText: segmentFilterService.invalidateText },
    mutation: {
      confirm: segmentConfirmationStateService.confirm,
      restore: segmentConfirmationStateService.restore,
      preparePersistedRollback: segmentConfirmationStateService.preparePersistedRollback
    },
    persistence: {
      clearPending: commandPersistence.clear,
      save: saveSegment,
      confirmAtomic: (project, segment, context) => {
        if (LOOPCAT_TEST_BUILD && segment[SAVE_TM_FAILURE_TEST_FLAG]) {
          throw new Error("Simulated TM save failure");
        }
        return commandPersistence.run([segment], () => confirmSegmentWithMainTm(project, segment, context));
      },
      restoreAtomic: (project, segment) =>
        commandPersistence.run([segment], () => restoreSegmentWithMainTm(project, segment)),
      saveToTm: segmentTmSaveController.save,
      logActivity: (segment, project) =>
        projectActivityController.log(
          "confirm-segment",
          "Segment confirmed",
          { segmentId: segment.id, documentId: segment.documentId },
          project
        )
    },
    restoration: {
      restoreCommand: (segmentId, snapshot, options) =>
        segmentCommandRestorationController.restoreSnapshot(segmentId, snapshot, options)
    },
    view: {
      updateRow: segmentRowPresentationService.update,
      renderSegments: segmentGridPresentationController.render,
      renderProgress: segmentProgressPresentationService.render,
      scheduleHistory: revisionHistoryRenderScheduler.schedule,
      renderHistory: revisionHistoryPresentationService.render
    },
    workspace: { markDirty: workspaceDirtyStateController.mark },
    status: { set: applicationSaveStatusController.set },
    testHooks: {
      beforeSave: (segment) => {
        if (LOOPCAT_TEST_BUILD && segment[CONFIRM_FAILURE_TEST_FLAG]) {
          throw new Error("Simulated confirm save failure");
        }
      },
      afterSave: (segment) => {
        if (LOOPCAT_TEST_BUILD && segment[CONFIRM_POST_SAVE_FAILURE_TEST_FLAG]) {
          throw new Error("Simulated post-save confirm failure");
        }
      },
      beforeActivity: (segment) => {
        if (LOOPCAT_TEST_BUILD && segment[CONFIRM_ACTIVITY_FAILURE_TEST_FLAG]) {
          throw new Error("Simulated confirm activity failure");
        }
      }
    },
    logger: console
  });
  segmentConfirmationController.mount();
  const segmentDraftApplicationService = appRuntime.featureFactories.createSegmentDraftApplicationService({
    targetState: {
      setTarget: segmentTargetStateService.setTarget,
      touch: segmentTargetStateService.touch,
      capturePatch: segmentTargetStateService.capturePatch
    },
    filters: { matches: segmentFilterService.matches, invalidateText: segmentFilterService.invalidateText },
    presentation: {
      renderSegments: segmentGridPresentationController.render,
      scheduleRowUpdate: segmentGridPresentationController.scheduleRowUpdate,
      cancelRowUpdate: segmentGridPresentationController.cancelRowUpdate,
      renderProgress: segmentProgressPresentationService.render,
      scheduleHistory: revisionHistoryRenderScheduler.schedule
    },
    workspace: { markDirty: workspaceDirtyStateController.mark }
  });
  let quickInsertController = null;
  let quickTermCaptureController = null;
  let predictiveTypingController = null;
  targetEditController = appRuntime.featureFactories.createTargetEditController({
    editorSessionStore,
    commandBus: appRuntime.commands.bus,
    editTargetSessions: appRuntime.commands.editTargetSessions,
    persistence: { debounce: autosaveService.debounce },
    status: { commandsChanged: applicationCommandHistoryController.render },
    selection: {
      getActiveIndex: () => applicationStore.getState().navigation.activeIndex,
      ensureVisible: (...args) => segmentNavigationController.ensureVisible(...args),
      findEditor: (index) => verticalFeatureState.segmentGrid.findTargetEditor(els.segmentBody, index)
    },
    createPatch: segmentTargetStateService.capturePatch,
    restorePatch: segmentCommandRestorationController.restorePatch,
    applyDraft: segmentDraftApplicationService.apply,
    activateSegment: (...args) => segmentNavigationController.select(...args),
    confirmSegment: () => segmentConfirmationController.confirm(),
    getCommandProjectId: () => state.commandProjectId,
    getVisibleIndexes: segmentFilterService.visibleIndexes,
    getVisiblePosition: segmentFilterService.visiblePosition,
    normalizeKey: applicationTextSafetyService.stableLower,
    undo: applicationCommandHistoryController.undo,
    redo: applicationCommandHistoryController.redo,
    quickInsert: {
      hasSuggestions: () => Boolean(quickInsertController?.hasSuggestions?.()),
      open: () => quickInsertController?.open?.()
    },
    termCapture: {
      open: () => quickTermCaptureController?.open?.()
    },
    predictiveTyping: {
      prepare: () => predictiveTypingController?.prepare?.(),
      onInput: (...args) => predictiveTypingController?.onInput?.(...args),
      handleKeydown: (event) => Boolean(predictiveTypingController?.handleKeydown?.(event)),
      hide: () => predictiveTypingController?.hide?.()
    },
    protectedTags: {
      missing: protectedTagInspectionService.missing,
      targetTags: protectedTagInspectionService.targetTags,
      insert: (tagTexts) => targetProducerController.insertProtectedTags(tagTexts)
    }
  });
  predictiveTypingController = appRuntime.featureFactories.createPredictiveTypingController({
    elements: {
      listbox: els.predictiveTypingList,
      announcer: els.predictiveTypingAnnouncer,
      toggle: els.predictiveTypingInput
    },
    session: {
      getProject: editorSessionStore.getProject,
      getSegment: applicationActiveSegmentService.get
    },
    sources: {
      getTm: tmMatchesController.getResults,
      getFragments: tmMatchesController.getFragments,
      getTerms: termSuggestionsController.getResults
    },
    apply: (index, value, selection) => {
      targetEditController.updateDraft(index, value);
      targetEditController.focusActive(selection);
    },
    modal: { isOpen: () => Boolean(document.querySelector("dialog[open]")) },
    preferences: appRuntime.preferencesRepository
  });
  void predictiveTypingController.mount();
  quickTermCaptureController = appRuntime.featureFactories.createQuickTermCaptureController({
    elements: {
      openButton: document.querySelector("#matchesCaptureTermBtn"),
      dialog: els.quickTermCaptureDialog,
      form: els.quickTermCaptureForm,
      source: els.quickTermSourceInput,
      target: els.quickTermTargetInput,
      extras: els.quickTermExtras,
      status: els.quickTermStatusSelect,
      caseSensitivity: els.quickTermCaseSelect,
      matchMode: els.quickTermMatchModeSelect,
      fuzzyThreshold: els.quickTermFuzzyThresholdInput,
      subject: els.quickTermSubjectInput,
      domain: els.quickTermDomainInput,
      partOfSpeech: els.quickTermPartOfSpeechInput,
      definition: els.quickTermDefinitionInput,
      usageExample: els.quickTermUsageExampleInput,
      notes: els.quickTermNotesInput,
      message: els.quickTermCaptureMessage,
      close: els.closeQuickTermCaptureBtn,
      cancel: els.cancelQuickTermCaptureBtn,
      submit: els.quickTermCaptureForm?.querySelector?.('button[type="submit"]')
    },
    dialogLifecycle: dialogLifecycleController,
    session: {
      getProject: editorSessionStore.getProject,
      getSegment: applicationActiveSegmentService.get
    },
    resources: { links: projectResourceContextService.links },
    repository: { savePair: saveTermPair },
    source: uiLocalizationService.source,
    selection: {
      targetEditor: () =>
        verticalFeatureState.segmentGrid.findTargetEditor(
          els.segmentBody,
          applicationStore.getState().navigation.activeIndex
        ),
      sourceText: () => window.getSelection?.()?.toString?.() || ""
    },
    refresh: {
      projectTerms: projectTermRefreshController.refresh,
      suggestions: termSuggestionsController.refresh
    },
    workspace: { markDirty: workspaceDirtyStateController.mark },
    status: { set: applicationSaveStatusController.set },
    preferences: appRuntime.preferencesRepository
  });
  quickTermCaptureController.mount();
  installSourceTermContextMenu({
    body: els.segmentBody,
    window,
    contextMenu: matchContextMenu,
    session: {
      getProject: editorSessionStore.getProject,
      getSegments: editorSessionStore.getSegments,
      getActiveSegment: applicationActiveSegmentService.get
    },
    navigation: { select: (index) => segmentNavigationController.select(index) },
    capture: quickTermCaptureController,
    localization: uiLocalizationService
  });
  const targetProducerController = appRuntime.featureFactories.createTargetProducerController({
    copySourceElement: els.copySourceBtn,
    editorSessionStore,
    commands: {
      bus: appRuntime.commands.bus,
      createCopySource: appRuntime.commands.createCopySourceToTargetCommand,
      createTmTarget: appRuntime.commands.createInsertTmTargetCommand,
      createTermTarget: appRuntime.commands.createInsertTermTargetCommand,
      createProtectedTag: appRuntime.commands.createInsertProtectedTagCommand,
      changed: applicationCommandHistoryController.render
    },
    editLifecycle: { finalize: targetEditController.finalize },
    persistence: {
      clearPending: commandPersistence.clear,
      debounce: autosaveService.debounce
    },
    selection: {
      getActiveIndex: () => applicationStore.getState().navigation.activeIndex,
      active: (segment) => targetEditController.activeSelection(segment),
      normalize: (selection, targetLength) => targetEditController.normalizeSelection(selection, targetLength),
      focus: targetEditController.focusActive
    },
    filters: { matches: segmentFilterService.matches },
    mutation: {
      capturePatch: segmentTargetStateService.capturePatch,
      applyTarget: segmentTargetStateService.setTarget,
      touch: segmentTargetStateService.touch,
      restorePatch: segmentTargetStateService.applyPatch,
      invalidateFilters: segmentFilterService.invalidate
    },
    restoration: { restorePatch: segmentCommandRestorationController.restorePatch },
    view: {
      renderSegments: segmentGridPresentationController.render,
      renderProgress: segmentProgressPresentationService.render,
      renderHistory: revisionHistoryPresentationService.render
    },
    workspace: { markDirty: workspaceDirtyStateController.mark },
    status: { set: applicationSaveStatusController.set }
  });
  targetProducerController.mount();
  const concordanceController = appRuntime.featureFactories.createConcordanceController({
    elements: {
      openButton: document.querySelector("#matchesConcordanceBtn"),
      overlay: els.concordanceOverlay,
      closeButton: els.closeConcordanceBtn,
      meta: els.concordanceMeta,
      results: els.concordanceResults,
      queryInput: els.concordanceQueryInput,
      scopeSelect: els.concordanceScopeSelect,
      resourceSelect: els.concordanceResourceSelect,
      pages: document.querySelector("#concordancePages"),
      searchButton: els.concordanceSearchBtn
    },
    session: {
      getProject: editorSessionStore.getProject,
      getSegment: applicationActiveSegmentService.get,
      selection: (segment) => targetEditController.activeSelection(segment)
    },
    navigation: { getView: () => applicationStore.getState().navigation.view },
    tm: {
      listEntries: listTmEntries,
      search: searchTmEntries,
      getNames: projectResourceContextService.tmNames,
      getLinks: projectResourceContextService.lookupTmLinks
    },
    resources: { summary: projectResourceContextService.summary },
    languages: { display: projectLanguageContextController.display },
    localization: uiLocalizationService,
    text: {
      normalizeCase: applicationTextSafetyService.stableLower,
      escapeHtml: applicationTextSafetyService.escapeHtml,
      escapeRegExp: applicationTextSafetyService.escapeRegExp
    },
    safeHtml: { replace: replaceSafeHtml },
    target: { insert: targetProducerController.insertTmTarget },
    status: { set: applicationSaveStatusController.set },
    dom: {
      getSelection: () => window.getSelection(),
      getActiveElement: () => document.activeElement,
      createElement: (tagName) => document.createElement(tagName),
      createFragment: () => document.createDocumentFragment()
    }
  });
  concordanceController.mount();
  const targetReplacementController = appRuntime.featureFactories.createTargetReplacementController({
    elements: {
      menu: els.replaceMenu,
      findInput: els.replaceFindInput,
      replacementInput: els.replaceWithInput,
      visibleButton: els.replaceVisibleBtn,
      allButton: els.replaceAllBtn
    },
    editorSessionStore,
    filters: {
      getOptions: () => ({
        regex: editorFilterStore.getState().regex,
        caseSensitive: editorFilterStore.getState().caseSensitive
      }),
      getIndexes: (scope) =>
        scope === "all" ? segmentFilterService.allIndexes() : segmentFilterService.visibleIndexes()
    },
    transform: {
      replace: protectedTextReplacementService.replaceAsync,
      replaceMany: protectedTextReplacementService.replaceMany
    },
    commands: {
      bus: appRuntime.commands.bus,
      create: appRuntime.commands.createReplaceTargetsCommand,
      changed: applicationCommandHistoryController.render
    },
    persistence: {
      flush: autosaveService.flush,
      clearPending: commandPersistence.clear,
      save: saveSegments
    },
    mutation: {
      applyTarget: segmentTargetStateService.setTarget,
      touch: segmentTargetStateService.touch,
      restore: (segment, snapshot) => {
        Reflect.ownKeys(segment).forEach((key) => delete segment[key]);
        Object.assign(segment, snapshot);
      },
      prepareHistory: segmentTargetStateService.prepareHistory,
      hasTagIssue: protectedTagInspectionService.hasIssue
    },
    restoration: { restoreSnapshots: segmentCommandRestorationController.restoreSnapshots },
    selection: {
      getActiveSegmentId: () => applicationActiveSegmentService.get()?.id || "",
      focusTarget: targetEditController.focusActive
    },
    presentation: {
      renderSegments: segmentGridPresentationController.render,
      renderProgress: segmentProgressPresentationService.render,
      refreshSidebar: () => editorContextController.refresh(),
      renderHistory: revisionHistoryPresentationService.render
    },
    activity: {
      log: (details) => projectActivityController.log("replace-target", "Target text replaced", details)
    },
    status: { set: applicationSaveStatusController.set },
    testHooks: {
      beforeSave: (segments) => {
        if (LOOPCAT_TEST_BUILD && segments.some((segment) => segment[REPLACE_SAVE_FAILURE_TEST_FLAG])) {
          throw new Error("Simulated replace save failure");
        }
      }
    },
    logger: console
  });
  targetReplacementController.mount();
  const tmPretranslationController = appRuntime.featureFactories.createTmPretranslationController({
    pretranslateButton: els.pretranslateBtn,
    editorSessionStore,
    segments: {
      getDocumentSegments: projectDocumentCatalogService.currentSegments,
      isLocked: (segment) => Boolean(preTranslationService.isLockedSegment?.(segment))
    },
    threshold: {
      request: () => {
        if (!tmPretranslationDialogController?.request) {
          throw new Error("TM pretranslation settings are unavailable in this browser.");
        }
        return tmPretranslationDialogController.request({
          returnTarget: els.segmentToolsMenuSummary
        });
      }
    },
    tm: {
      getNames: projectResourceContextService.tmNames,
      getLinks: projectResourceContextService.lookupTmLinks,
      contexts: buildTmBatchContexts,
      findMatchesBatch: projectTmMatchService.findBatch
    },
    commands: {
      bus: appRuntime.commands.bus,
      create: appRuntime.commands.createTmPretranslationCommand,
      changed: applicationCommandHistoryController.render
    },
    persistence: {
      flush: autosaveService.flush,
      save: saveSegments
    },
    mutation: {
      capturePatch: segmentTargetStateService.capturePatch,
      applyTarget: segmentTargetStateService.setTarget,
      touch: segmentTargetStateService.touch,
      restore: (segment, snapshot) => {
        Reflect.ownKeys(segment).forEach((key) => delete segment[key]);
        Object.assign(segment, snapshot);
      },
      prepareHistory: segmentTargetStateService.prepareHistory
    },
    restoration: { restorePatches: segmentCommandRestorationController.restorePatches },
    selection: {
      getActiveSegmentId: () => applicationActiveSegmentService.get()?.id || "",
      focusTarget: targetEditController.focusActive
    },
    presentation: {
      yieldToUi: applicationImportProgressController.yieldToUi,
      renderSegments: segmentGridPresentationController.render,
      renderProgress: segmentProgressPresentationService.render,
      renderHistory: revisionHistoryPresentationService.render,
      refreshSidebar: () => editorContextController.refresh()
    },
    activity: {
      log: (details, operation) =>
        projectActivityController.logOperation("pretranslate", "TM pretranslation applied", details, operation)
    },
    workspace: { markDirty: workspaceDirtyStateController.mark },
    status: { set: applicationSaveStatusController.set },
    batchSize: TM_PRETRANSLATE_BATCH_SIZE,
    testHooks: {
      beforeSave: (segments, originals = segments) => {
        if (LOOPCAT_TEST_BUILD && originals.some((segment) => segment[PRETRANSLATE_SAVE_FAILURE_TEST_FLAG])) {
          originals.forEach((segment) => Reflect.deleteProperty(segment, PRETRANSLATE_SAVE_FAILURE_TEST_FLAG));
          throw new Error("Simulated pretranslation save failure");
        }
      }
    },
    logger: console
  });
  tmPretranslationController.mount();
  const tmBulkUpdateController = createTmBulkUpdateController({
    document,
    session: editorSessionStore,
    localization: uiLocalizationService,
    lifecycle: dialogLifecycleController,
    getDocumentId: () => applicationStore.getState().navigation.documentId,
    flush: autosaveService.flush,
    missingTags: protectedTagInspectionService.missing,
    validate: async (project) => {
      const link = project.resourceLinks?.find((item) => item.type === "tm" && item.role === "main");
      const resource = link?.resourceId ? await storageApi.get("resources", link.resourceId) : null;
      if (!resource || resource.type !== "tm") throw new Error("Choose a main translation memory in project settings.");
      const language = (value) =>
        String(value || "")
          .trim()
          .toLowerCase()
          .replace(/_/g, "-");
      if (
        !language(resource.sourceLang) ||
        !language(resource.targetLang) ||
        language(resource.sourceLang) !== language(project.sourceLang) ||
        language(resource.targetLang) !== language(project.targetLang)
      ) {
        throw new Error("The main translation memory languages do not match this project.");
      }
    },
    save: (project, segment, context) =>
      commandPersistence.run([segment], () =>
        compatibilityModules.tm.updateConfirmedSegmentWithMainTm(project, segment, context)
      ),
    yieldToUi: applicationImportProgressController.yieldToUi,
    markDirty: workspaceDirtyStateController.mark,
    refresh: async () => {
      await editorContextController.refresh();
      await resourceCatalogRefreshController.refresh();
    }
  });
  const aiCredentialStorageService = appRuntime.featureFactories.createAiCredentialStorageService({
    secure: window.LoopCATDesktop?.saveCredential ? window.LoopCATDesktop : undefined,
    sessionOnly: true,
    storage: {
      get: (kind) => (kind === "local" ? browserGlobals.localStorage : browserGlobals.sessionStorage)
    },
    settings: {
      readLocal: () => aiRuntimeSettingsService.localSettingsFromForm(),
      normalizeLocal: (settings) =>
        localAISettingsStore?.defaults
          ? localAISettingsStore.defaults(settings || {}, editorSessionStore.getProject())
          : settings || {},
      normalizeProviderBaseUrl: normalizedProviderBaseUrl
    },
    defaults: {
      ollamaBaseUrl: OLLAMA_DEFAULT_BASE_URL,
      openAiBaseUrl: OPENAI_DEFAULT_BASE_URL
    },
    failures: {
      beforeOpenAiSave: () => LOOPCAT_TEST_BUILD && state[OPENAI_KEY_STORAGE_FAILURE_TEST_FLAG]
    },
    logger: console
  });
  const aiRuntimeSettingsService = appRuntime.featureFactories.createAiRuntimeSettingsService({
    project: { get: editorSessionStore.getProject },
    administration: {
      readLocalForm: () => aiAdministrationController?.readLocalForm?.() || {},
      readSecrets: () => aiAdministrationController?.readSecrets?.() || {}
    },
    localSettings: {
      projectSettings: (project) => localAISettingsStore.projectSettings(project),
      defaults: (settings, project) => localAISettingsStore.defaults(settings, project)
    },
    languages: {
      normalizeInput: languageInputService.normalizeInput,
      nameForUi: languageInputService.nameForUi
    },
    endpoints: {
      isAllowedHostedCompatible: isAllowedOpenAiCompatibleHostedBaseUrl
    },
    providers: { needsApiKey: localAiProviderNeedsApiKey },
    credentials: {
      saveLocal: aiCredentialStorageService.saveLocalAiKey,
      readLocal: aiCredentialStorageService.storedLocalAiKey,
      readOpenAi: aiCredentialStorageService.storedOpenAiKey
    },
    redact: applicationTextSafetyService.redactSensitiveText,
    defaults: {
      openAiModel: OPENAI_DEFAULT_MODEL,
      projectLocalProviderId: "ollama",
      projectLocalBaseUrl: "http://localhost:11434",
      projectLocalModel: "translategemma",
      localBaseUrl: OLLAMA_DEFAULT_BASE_URL,
      localModel: DEFAULT_LOCAL_AI_MODEL
    }
  });
  const aiLocalSettingsPersistenceController = appRuntime.featureFactories.createAiLocalSettingsPersistenceController({
    editorSessionStore,
    form: { readSettings: aiRuntimeSettingsService.localSettingsFromForm },
    settings: {
      normalize: aiRuntimeSettingsService.normalizeProjectSettings,
      projectUpdateFields: (settings, project) => localAISettingsStore.projectUpdateFields(settings, project)
    },
    endpoint: { assertAllowed: aiRuntimeSettingsService.assertEndpointAllowed },
    localStore: { save: (settings) => localAISettingsStore.save(settings) },
    persistence: { updateProject },
    workspace: { markDirty: workspaceDirtyStateController.mark },
    status: { set: applicationSaveStatusController.set }
  });
  const aiSegmentContextService = appRuntime.featureFactories.createAiSegmentContextService({
    project: {
      get: editorSessionStore.getProject,
      normalizeAiSettings: aiRuntimeSettingsService.normalizeProjectSettings
    },
    resources: {
      getTermBaseNames: projectResourceContextService.termBaseNames,
      getTmNames: projectResourceContextService.tmNames,
      getTmLinks: projectResourceContextService.lookupTmLinks,
      getTermBaseLinks: projectResourceContextService.lookupTermbaseLinks
    },
    lookup: {
      findTerms,
      findTmMatches: projectTmMatchService.find
    },
    settings: { read: () => aiRuntimeSettingsService.localSettingsFromForm() },
    segments: { getAll: editorSessionStore.getSegments },
    logger: console
  });
  const aiScopeSelectionService = appRuntime.featureFactories.createAiScopeSelectionService({
    project: { get: editorSessionStore.getProject },
    settings: { read: () => aiRuntimeSettingsService.localSettingsFromForm() },
    segments: {
      getAll: editorSessionStore.getSegments,
      getDocument: projectDocumentCatalogService.currentSegments,
      selectedIds: segmentSelection.ids,
      getActive: applicationActiveSegmentService.get
    },
    filters: { getVisibleIndexes: segmentFilterService.visibleIndexes }
  });
  const previewPretranslationScope = (mode) => {
    const { ids, hidden } = aiScopeSelectionService.preview(mode);
    const summary = ids.length + " · " + uiLocalizationService.source("Outside current view") + " " + hidden;
    return { ids, summary };
  };
  const aiScopeCount = document.querySelector("#localAiScopeCount");
  function refreshAiScopeCount() {
    const mode = els.localAiModeSelect?.value;
    if (!aiScopeCount) return;
    aiScopeCount.hidden = !mode || mode === "selected";
    if (!aiScopeCount.hidden) aiScopeCount.textContent = previewPretranslationScope(mode).summary;
  }
  els.localAiModeSelect?.addEventListener("change", refreshAiScopeCount);
  els.contextualAiTranslateBtn?.addEventListener("focus", refreshAiScopeCount);
  segmentSelection.subscribe(refreshAiScopeCount);
  const externalAiConsentService = appRuntime.featureFactories.createExternalAiConsentService({
    confirm: createAiConsentDialog({ document, focusController, translate: uiLocalizationService.source })
  });
  const aiProviderPresentationService = appRuntime.featureFactories.createAiProviderPresentationService({
    providers: {
      get: (providerId) => aiProviderService.get(providerId),
      getPreset: localAiProviderPresetForSettings,
      needsApiKey: localAiProviderNeedsApiKey,
      sharesExternally: localAiProviderSharesExternally,
      getGuidance: localAiProviderGuidance
    },
    urls: {
      ollama: ollamaApiUrl,
      "opus-cat": opusCatApiUrl,
      openai: openAiApiUrl,
      deepseek: deepSeekApiUrl,
      deepl: deeplApiUrl,
      gemini: geminiApiUrl,
      anthropic: anthropicApiUrl,
      cohere: cohereApiUrl,
      mistral: mistralApiUrl,
      xai: xAiApiUrl,
      perplexity: perplexityApiUrl,
      groq: groqApiUrl,
      together: togetherApiUrl,
      openrouter: openRouterApiUrl,
      huggingface: huggingFaceApiUrl,
      deepinfra: deepInfraApiUrl,
      fireworks: fireworksApiUrl,
      "azure-openai": azureOpenAiApiUrl,
      "openai-compatible": openAiCompatibleApiUrl
    },
    network: { isOllamaCloudBaseUrl },
    localization: { label: uiLocalizationService.label, source: uiLocalizationService.source },
    defaults: {
      providerId: "ollama",
      baseUrl: OLLAMA_DEFAULT_BASE_URL,
      model: DEFAULT_LOCAL_AI_MODEL
    }
  });
  const aiCredentialClearController = appRuntime.featureFactories.createAiCredentialClearController({
    settings: { readLocal: aiRuntimeSettingsService.localSettingsFromForm },
    credentials: {
      saveOpenAi: aiCredentialStorageService.saveOpenAiKey,
      saveLocal: aiCredentialStorageService.saveLocalAiKey
    },
    redaction: { sanitize: applicationTextSafetyService.redactSensitiveText },
    presentation: {
      clearOpenSecret: () => aiAdministrationController?.clearOpenAiSecret?.(),
      renderOpenStatus: (value) => aiAdministrationController?.renderGlobalConnectionStatus?.(value),
      clearLocalSecret: () => aiAdministrationController?.clearLocalAiSecret?.(),
      renderLocalStatus: (...args) => aiProviderFormController.setStatus(...args)
    }
  });
  const aiProviderFormController = appRuntime.featureFactories.createAiProviderFormController({
    administration: aiAdministrationController,
    settings: {
      readForm: aiRuntimeSettingsService.localSettingsFromForm,
      readProject: (project) => localAISettingsStore.projectSettings(project)
    },
    project: { get: editorSessionStore.getProject, getSegment: applicationActiveSegmentService.get },
    providers: {
      get: (providerId) => aiProviderService.get(providerId),
      presets: LOCAL_AI_PROVIDER_PRESETS,
      getPreset: localAiProviderPresetById,
      presetForSettings: localAiProviderPresetForSettings,
      needsApiKey: localAiProviderNeedsApiKey
    },
    presentation: aiProviderPresentationService,
    credentials: {
      localSnapshot: aiCredentialStorageService.localAiSnapshot,
      readLocal: aiCredentialStorageService.storedLocalAiKey
    },
    runtime: {
      canStartServer: (settings = aiRuntimeSettingsService.localSettingsFromForm()) =>
        aiProviderAdministrationOperationsController.canStartServer(settings)
    },
    languages: {
      normalizeInput: languageInputService.normalizeInput,
      nameForUi: languageInputService.nameForUi,
      shouldLiveSync: languageInputService.shouldLiveSync
    },
    prompt: {
      render: (...args) => aiPromptPreviewController.render(...args),
      previewRequest: (...args) => aiPromptPreviewController.createRequest(...args)
    },
    help: { hideOpusCat: () => opusCatHelpController?.setVisible?.(false) },
    keys: {
      clearLocal: aiCredentialClearController.clearLocal,
      clearOpenAi: aiCredentialClearController.clearOpenAi
    },
    state: {
      read: () => state.localAi,
      clearModels: () => {
        state.localAi.models = [];
      },
      setStatus: ({ connectionStatus, statusText }) => {
        state.localAi.connectionStatus = connectionStatus;
        state.localAi.statusText = statusText;
      }
    },
    status: { setSave: applicationSaveStatusController.set },
    localization: { label: uiLocalizationService.label, source: uiLocalizationService.source },
    redact: applicationTextSafetyService.redactSensitiveText,
    defaults: {
      localBaseUrl: OLLAMA_DEFAULT_BASE_URL,
      localModel: DEFAULT_LOCAL_AI_MODEL,
      openAiModel: OPENAI_DEFAULT_MODEL,
      geminiModel: GEMINI_DEFAULT_MODEL
    }
  });
  const aiSuggestionListController = appRuntime.featureFactories.createAiSuggestionListController({
    root: els.aiSuggestionList,
    getSegment: applicationActiveSegmentService.get,
    apply: (...args) => aiSuggestionApplicationController.apply(...args),
    source: uiLocalizationService.source,
    label: uiLocalizationService.label,
    formatDateTime: applicationDateTimeService.dateTime
  });
  quickInsertController = appRuntime.featureFactories.createQuickInsertController({
    elements: {
      overlay: els.quickInsertOverlay,
      meta: els.quickInsertMeta,
      results: els.quickInsertResults,
      closeButton: els.closeQuickInsertBtn
    },
    session: {
      getProject: editorSessionStore.getProject,
      getSegment: applicationActiveSegmentService.get
    },
    sources: {
      refreshTm: tmMatchesController.refresh,
      getTm: tmMatchesController.getResults,
      getFragments: tmMatchesController.getFragments,
      refreshTerms: termSuggestionsController.refresh,
      getTerms: termSuggestionsController.getResults,
      getAi: () => applicationActiveSegmentService.get()?.aiSuggestions || []
    },
    actions: {
      insertTm: targetProducerController.insertTmTarget,
      insertTerm: targetProducerController.insertTermTarget,
      applyAi: (...args) => aiSuggestionApplicationController.apply(...args)
    },
    localization: { source: uiLocalizationService.source },
    status: { set: applicationSaveStatusController.set },
    focus: focusController
  });
  quickInsertController.mount();
  const aiCommandLifecycleCoordinator = appRuntime.featureFactories.createAiCommandLifecycleCoordinator({
    state: {
      read: () => state.localAi,
      patch: (values) => Object.assign(state.localAi, values)
    },
    presentation: { renderProgress: aiProviderFormController.renderProgress },
    status: { set: applicationSaveStatusController.set }
  });
  const aiPretranslationController = appRuntime.featureFactories.createAiPretranslationController({
    editorSessionStore,
    settings: {
      persist: aiLocalSettingsPersistenceController.persistSilently,
      runtimeConfig: aiRuntimeSettingsService.runtimeConfig,
      assertReady: aiRuntimeSettingsService.assertRuntimeReady,
      projectDefaults: (project) => aiRuntimeSettingsService.normalizeProjectSettings(project.aiSettings)
    },
    providers: {
      get: (settings = aiRuntimeSettingsService.localSettingsFromForm()) => aiProviderService.get(settings.providerId),
      sharesExternally: (settings) =>
        localAiProviderSharesExternally(settings.providerId, settings.baseUrl, settings.model)
    },
    consent: {
      externalShare: externalAiConsentService.confirmShare,
      overwrite: () =>
        uiLocalizationService.confirm(
          "Overwrite existing target text in eligible draft segments? Confirmed and locked segments are always preserved."
        )
    },
    scope: {
      getSegments: aiScopeSelectionService.pretranslationSegments,
      getOptions: aiScopeSelectionService.pretranslationOptions
    },
    domain: {
      selectSegments: (segments, options) => preTranslationService.selectSegments(segments, options),
      pretranslateSegments: (options) => preTranslationService.pretranslateSegments(options)
    },
    context: {
      glossaryTermsForSegment: aiSegmentContextService.glossaryTermsForSegment,
      tmMatchesForSegment: aiSegmentContextService.tmMatchesForSegment,
      surroundingSegmentsForSegment: aiSegmentContextService.surroundingSegmentsForSegment
    },
    lifecycle: aiCommandLifecycleCoordinator.createLifecycle("pretranslation", {
      alwaysSyncProgress: true
    }),
    commands: {
      bus: appRuntime.commands.bus,
      create: appRuntime.commands.createAiPretranslationCommand,
      changed: applicationCommandHistoryController.render
    },
    persistence: {
      flush: autosaveService.flush,
      save: saveSegments,
      load: getProjectSegments
    },
    mutation: {
      capturePatch: segmentTargetStateService.capturePatch,
      applyPatch: segmentTargetStateService.applyPatch,
      clearPending: commandPersistence.clear,
      recordHistory: (segment) =>
        segmentTargetStateService.recordHistory(segment, segment.target, segment.status, "ai-pretranslate"),
      touch: segmentTargetStateService.touch,
      restore: (segment, snapshot) => {
        Reflect.ownKeys(segment).forEach((key) => delete segment[key]);
        Object.assign(segment, snapshot);
      },
      prepareHistory: segmentTargetStateService.prepareHistory,
      prepareHistories: segmentTargetStateService.prepareHistories
    },
    restoration: { restorePatches: segmentCommandRestorationController.restorePatches },
    selection: { getActiveSegmentId: () => applicationActiveSegmentService.get()?.id || "" },
    presentation: {
      invalidateFilters: segmentFilterService.invalidate,
      renderAll: applicationAggregatePresentationController.render,
      renderSegments: segmentGridPresentationController.render,
      renderProjectProgress: segmentProgressPresentationService.render,
      renderHistory: revisionHistoryPresentationService.render,
      renderAiProgress: aiProviderFormController.renderProgress,
      renderCommandCentre: aiProviderFormController.renderCommandCentre,
      refreshSidebar: () => editorContextController.refresh()
    },
    activity: {
      log: (details, operation) =>
        projectActivityController.logOperation("ai-pretranslate", "Local AI pretranslation applied", details, operation)
    },
    workspace: { markDirty: workspaceDirtyStateController.mark },
    status: { set: applicationSaveStatusController.set },
    testHooks: {
      beforeSave: (segments, originals = segments) => {
        if (LOOPCAT_TEST_BUILD && originals.some((segment) => segment[PRETRANSLATE_SAVE_FAILURE_TEST_FLAG])) {
          originals.forEach((segment) => Reflect.deleteProperty(segment, PRETRANSLATE_SAVE_FAILURE_TEST_FLAG));
          throw new Error("Simulated pretranslation save failure");
        }
      }
    },
    logger: console
  });
  const aiReviewController = appRuntime.featureFactories.createAiReviewController({
    editorSessionStore,
    selection: {
      getActiveSegment: applicationActiveSegmentService.get,
      getActiveIndex: () => applicationStore.getState().navigation.activeIndex
    },
    scope: {
      getVisibleSegments: () =>
        segmentFilterService
          .visibleIndexes()
          .map((index) => editorSessionStore.getSegments()[index])
          .filter(Boolean),
      getSelectionSegments: () => aiScopeSelectionService.terminologySegments({ mode: "selection" }),
      getDocumentSegments: () => aiScopeSelectionService.terminologySegments({ mode: "document" }),
      isLocked: (segment) => Boolean(preTranslationService.isLockedSegment?.(segment))
    },
    settings: {
      persist: aiLocalSettingsPersistenceController.persistSilently,
      runtimeConfig: aiRuntimeSettingsService.runtimeConfig,
      assertReady: aiRuntimeSettingsService.assertRuntimeReady
    },
    providers: {
      get: (settings = aiRuntimeSettingsService.localSettingsFromForm()) => aiProviderService.get(settings.providerId),
      sharesExternally: (settings) =>
        localAiProviderSharesExternally(settings.providerId, settings.baseUrl, settings.model)
    },
    consent: { externalShare: externalAiConsentService.confirmShare },
    context: {
      findTerms,
      getTermBaseNames: projectResourceContextService.termBaseNames
    },
    domain: {
      reviewSegment: (options) => aiCommandService.reviewSegment(options),
      parseRisk: parseAiReviewRisk
    },
    lifecycle: aiCommandLifecycleCoordinator.createLifecycle("review", {
      trackPromptBusy: true
    }),
    persistence: {
      flush: autosaveService.flush,
      saveOne: saveSegment,
      saveMany: saveSegments,
      load: getProjectSegments
    },
    mutation: {
      touch: segmentTargetStateService.touch,
      clearPending: commandPersistence.clear,
      restore: (segment, snapshot) => {
        Reflect.ownKeys(segment).forEach((key) => delete segment[key]);
        Object.assign(segment, snapshot);
      },
      prepareHistory: segmentTargetStateService.prepareHistory,
      prepareHistories: segmentTargetStateService.prepareHistories
    },
    presentation: {
      renderCommandCentre: aiProviderFormController.renderCommandCentre,
      renderAiProgress: aiProviderFormController.renderProgress,
      renderOutput: aiProviderFormController.renderOutput,
      renderReview: (options = {}) =>
        qualityReviewController?.renderReview?.({
          segment: applicationActiveSegmentService.get(),
          force: Boolean(options.force)
        }),
      updateRow: segmentRowPresentationService.update,
      renderAll: applicationAggregatePresentationController.render,
      refreshSidebar: () => editorContextController.refresh(),
      renderSegments: segmentGridPresentationController.render,
      renderProjectProgress: segmentProgressPresentationService.render,
      renderHistory: revisionHistoryPresentationService.render
    },
    activity: {
      logActive: (details, operation) =>
        projectActivityController.logOperation("ai-review", "AI segment review created", details, operation),
      logBatch: (details, operation) =>
        projectActivityController.logOperation("ai-batch-review", "Batch AI QA completed", details, operation)
    },
    workspace: { markDirty: workspaceDirtyStateController.mark },
    status: { set: applicationSaveStatusController.set },
    labels: { risk: qualityPresentationService.aiReviewRisk },
    redact: applicationTextSafetyService.redactSensitiveText,
    ids: { next: () => (crypto.randomUUID ? crypto.randomUUID() : Date.now()) },
    clock: { now: () => new Date().toISOString() },
    logger: console
  });
  const aiTagRepairController = appRuntime.featureFactories.createAiTagRepairController({
    editorSessionStore,
    selection: { getActiveSegment: applicationActiveSegmentService.get },
    scope: {
      getVisibleSegments: () =>
        segmentFilterService
          .visibleIndexes()
          .map((index) => editorSessionStore.getSegments()[index])
          .filter(Boolean),
      getSelectionSegments: () => aiScopeSelectionService.terminologySegments({ mode: "selection" }),
      getDocumentSegments: () => aiScopeSelectionService.terminologySegments({ mode: "document" }),
      isLocked: (segment) => Boolean(preTranslationService.isLockedSegment?.(segment)),
      getTags: protectedTagInspectionService.sourceTags,
      getMissingTags: protectedTagInspectionService.missing,
      tagText: protectedTagInspectionService.displayText
    },
    settings: {
      persist: aiLocalSettingsPersistenceController.persistSilently,
      runtimeConfig: aiRuntimeSettingsService.runtimeConfig,
      assertReady: aiRuntimeSettingsService.assertRuntimeReady
    },
    providers: {
      get: (settings = aiRuntimeSettingsService.localSettingsFromForm()) => aiProviderService.get(settings.providerId),
      sharesExternally: (settings) =>
        localAiProviderSharesExternally(settings.providerId, settings.baseUrl, settings.model)
    },
    consent: { externalShare: externalAiConsentService.confirmShare },
    domain: { repairSegmentTags: (options) => aiCommandService.repairSegmentTags(options) },
    lifecycle: aiCommandLifecycleCoordinator.createLifecycle("tag-repair", {
      trackPromptBusy: true
    }),
    suggestions: {
      append: (segment, suggestion, operation) =>
        aiSuggestionPersistenceController.append(
          segment,
          suggestion,
          "ai-tag-repair",
          "AI tag repair suggestion created",
          operation
        ),
      normalize: (...args) => aiSuggestionPersistenceController.normalize(...args),
      nextId: () => makeId("ai-suggestion")
    },
    persistence: {
      flush: autosaveService.flush,
      saveMany: saveSegments,
      load: getProjectSegments
    },
    mutation: {
      touch: segmentTargetStateService.touch,
      clearPending: commandPersistence.clear,
      restore: (segment, snapshot) => {
        Reflect.ownKeys(segment).forEach((key) => delete segment[key]);
        Object.assign(segment, snapshot);
      },
      prepareHistory: segmentTargetStateService.prepareHistory,
      prepareHistories: segmentTargetStateService.prepareHistories
    },
    presentation: {
      renderCommandCentre: aiProviderFormController.renderCommandCentre,
      renderAiProgress: aiProviderFormController.renderProgress,
      renderOutput: aiProviderFormController.renderOutput,
      renderAll: applicationAggregatePresentationController.render,
      refreshSidebar: () => editorContextController.refresh()
    },
    activity: {
      logBatch: (details, operation) =>
        projectActivityController.logOperation(
          "ai-tag-repair-batch",
          "Batch AI tag repair suggestions created",
          details,
          operation
        )
    },
    workspace: { markDirty: workspaceDirtyStateController.mark },
    status: { set: applicationSaveStatusController.set },
    redact: applicationTextSafetyService.redactSensitiveText,
    logger: console
  });
  const aiAlternativesController = appRuntime.featureFactories.createAiAlternativesController({
    editorSessionStore,
    selection: {
      getActiveSegment: applicationActiveSegmentService.get,
      getActiveIndex: () => applicationStore.getState().navigation.activeIndex
    },
    scope: {
      getVisibleSegments: () =>
        segmentFilterService
          .visibleIndexes()
          .map((index) => editorSessionStore.getSegments()[index])
          .filter(Boolean),
      getSelectionSegments: () => aiScopeSelectionService.terminologySegments({ mode: "selection" }),
      getDocumentSegments: () => aiScopeSelectionService.terminologySegments({ mode: "document" }),
      isLocked: (segment) => Boolean(preTranslationService.isLockedSegment?.(segment)),
      getTags: protectedTagInspectionService.sourceTags
    },
    settings: {
      persist: aiLocalSettingsPersistenceController.persistSilently,
      runtimeConfig: aiRuntimeSettingsService.runtimeConfig,
      assertReady: aiRuntimeSettingsService.assertRuntimeReady
    },
    providers: {
      get: (settings = aiRuntimeSettingsService.localSettingsFromForm()) => aiProviderService.get(settings.providerId),
      sharesExternally: (settings) =>
        localAiProviderSharesExternally(settings.providerId, settings.baseUrl, settings.model)
    },
    consent: { externalShare: externalAiConsentService.confirmShare },
    context: {
      activeTerms: (project, segment) =>
        findTerms({
          source: segment.source,
          sourceLang: project.sourceLang,
          targetLang: project.targetLang,
          termBaseNames: projectResourceContextService.termBaseNames()
        }),
      batchTerms: aiSegmentContextService.glossaryTermsForSegment
    },
    domain: {
      suggestSegmentVariants: (options) => aiCommandService.suggestSegmentVariants(options)
    },
    lifecycle: aiCommandLifecycleCoordinator.createLifecycle("alternatives", {
      trackPromptBusy: true
    }),
    suggestions: {
      normalize: (...args) => aiSuggestionPersistenceController.normalize(...args),
      nextId: () => makeId("ai-suggestion")
    },
    persistence: {
      flush: autosaveService.flush,
      saveOne: saveSegment,
      saveMany: saveSegments,
      load: getProjectSegments
    },
    mutation: {
      touch: segmentTargetStateService.touch,
      clearPending: commandPersistence.clear,
      restore: (segment, snapshot) => {
        Reflect.ownKeys(segment).forEach((key) => delete segment[key]);
        Object.assign(segment, snapshot);
      },
      prepareHistory: segmentTargetStateService.prepareHistory,
      prepareHistories: segmentTargetStateService.prepareHistories
    },
    presentation: {
      renderCommandCentre: aiProviderFormController.renderCommandCentre,
      renderAiProgress: aiProviderFormController.renderProgress,
      renderOutput: aiProviderFormController.renderOutput,
      renderSuggestions: aiSuggestionListController.render,
      updateRow: segmentRowPresentationService.update,
      renderAll: applicationAggregatePresentationController.render,
      refreshSidebar: () => editorContextController.refresh()
    },
    activity: {
      logActive: (details, operation) =>
        projectActivityController.logOperation(
          "ai-target-variants",
          "AI target alternatives created",
          details,
          operation
        ),
      logBatch: (details, operation) =>
        projectActivityController.logOperation(
          "ai-target-variants-batch",
          "Batch AI target alternatives created",
          details,
          operation
        )
    },
    workspace: { markDirty: workspaceDirtyStateController.mark },
    status: { set: applicationSaveStatusController.set },
    redact: applicationTextSafetyService.redactSensitiveText,
    logger: console
  });
  const aiTerminologyApplicationController = appRuntime.featureFactories.createAiTerminologyApplicationController({
    editorSessionStore,
    selection: {
      getActiveSegment: applicationActiveSegmentService.get,
      getActiveIndex: () => applicationStore.getState().navigation.activeIndex
    },
    scope: {
      getVisibleSegments: () =>
        segmentFilterService
          .visibleIndexes()
          .map((index) => editorSessionStore.getSegments()[index])
          .filter(Boolean),
      getSelectionSegments: () => aiScopeSelectionService.terminologySegments({ mode: "selection" }),
      getDocumentSegments: () => aiScopeSelectionService.terminologySegments({ mode: "document" }),
      isLocked: (segment) => Boolean(preTranslationService.isLockedSegment?.(segment)),
      getTags: protectedTagInspectionService.sourceTags
    },
    settings: {
      persist: aiLocalSettingsPersistenceController.persistSilently,
      runtimeConfig: aiRuntimeSettingsService.runtimeConfig,
      assertReady: aiRuntimeSettingsService.assertRuntimeReady
    },
    providers: {
      get: (settings = aiRuntimeSettingsService.localSettingsFromForm()) => aiProviderService.get(settings.providerId),
      sharesExternally: (settings) =>
        localAiProviderSharesExternally(settings.providerId, settings.baseUrl, settings.model)
    },
    consent: { externalShare: externalAiConsentService.confirmShare },
    context: { termsForSegment: aiSegmentContextService.glossaryTermsForSegment },
    domain: { applyTerminology: (options) => aiCommandService.applyTerminology(options) },
    lifecycle: aiCommandLifecycleCoordinator.createLifecycle("terminology-application", {
      trackPromptBusy: true
    }),
    suggestions: {
      append: (segment, suggestion, operation) =>
        aiSuggestionPersistenceController.append(
          segment,
          suggestion,
          "ai-apply-terminology",
          "AI terminology suggestion created",
          operation
        ),
      normalize: (...args) => aiSuggestionPersistenceController.normalize(...args),
      nextId: () => makeId("ai-suggestion")
    },
    persistence: {
      flush: autosaveService.flush,
      saveMany: saveSegments,
      load: getProjectSegments
    },
    mutation: {
      touch: segmentTargetStateService.touch,
      clearPending: commandPersistence.clear,
      restore: (segment, snapshot) => {
        Reflect.ownKeys(segment).forEach((key) => delete segment[key]);
        Object.assign(segment, snapshot);
      },
      prepareHistory: segmentTargetStateService.prepareHistory,
      prepareHistories: segmentTargetStateService.prepareHistories
    },
    presentation: {
      renderCommandCentre: aiProviderFormController.renderCommandCentre,
      renderAiProgress: aiProviderFormController.renderProgress,
      renderOutput: aiProviderFormController.renderOutput,
      renderSuggestions: aiSuggestionListController.render,
      updateRow: segmentRowPresentationService.update,
      renderAll: applicationAggregatePresentationController.render,
      refreshSidebar: () => editorContextController.refresh()
    },
    activity: {
      logBatch: (details, operation) =>
        projectActivityController.logOperation(
          "ai-apply-terminology-batch",
          "Batch AI terminology suggestions created",
          details,
          operation
        )
    },
    workspace: { markDirty: workspaceDirtyStateController.mark },
    status: { set: applicationSaveStatusController.set },
    redact: applicationTextSafetyService.redactSensitiveText,
    logger: console
  });
  const aiDraftEditingController = appRuntime.featureFactories.createAiDraftEditingController({
    editorSessionStore,
    selection: { getActiveSegment: applicationActiveSegmentService.get },
    scope: {
      getVisibleSegments: () =>
        segmentFilterService
          .visibleIndexes()
          .map((index) => editorSessionStore.getSegments()[index])
          .filter(Boolean),
      getSelectionSegments: () => aiScopeSelectionService.terminologySegments({ mode: "selection" }),
      getDocumentSegments: () => aiScopeSelectionService.terminologySegments({ mode: "document" }),
      isLocked: (segment) => Boolean(preTranslationService.isLockedSegment?.(segment)),
      getTags: protectedTagInspectionService.sourceTags
    },
    settings: {
      persist: aiLocalSettingsPersistenceController.persistSilently,
      runtimeConfig: aiRuntimeSettingsService.runtimeConfig,
      assertReady: aiRuntimeSettingsService.assertRuntimeReady
    },
    providers: {
      get: (settings = aiRuntimeSettingsService.localSettingsFromForm()) => aiProviderService.get(settings.providerId),
      sharesExternally: (settings) =>
        localAiProviderSharesExternally(settings.providerId, settings.baseUrl, settings.model)
    },
    consent: { externalShare: externalAiConsentService.confirmShare },
    context: {
      termsForSegment: aiSegmentContextService.glossaryTermsForSegment,
      tmMatchesForSegment: aiSegmentContextService.tmMatchesForSegment
    },
    domain: {
      polish: (options) => aiCommandService.polishSegmentStyle(options),
      adapt: (options) => aiCommandService.adaptSegmentDraft(options)
    },
    lifecycle: aiCommandLifecycleCoordinator.createLifecycle("draft-editing", {
      trackPromptBusy: true
    }),
    suggestions: {
      append: (kind, segment, suggestion, job) =>
        aiSuggestionPersistenceController.append(
          segment,
          suggestion,
          kind === "adapt" ? "ai-adapt-draft" : "ai-polish-draft",
          kind === "adapt" ? "AI draft adaptation suggestion created" : "AI draft polish suggestion created",
          job
        ),
      normalize: (...args) => aiSuggestionPersistenceController.normalize(...args),
      nextId: () => makeId("ai-suggestion")
    },
    persistence: {
      flush: autosaveService.flush,
      saveMany: saveSegments,
      load: getProjectSegments
    },
    mutation: {
      touch: segmentTargetStateService.touch,
      clearPending: commandPersistence.clear,
      restore: (segment, snapshot) => {
        Reflect.ownKeys(segment).forEach((key) => delete segment[key]);
        Object.assign(segment, snapshot);
      },
      prepareHistory: segmentTargetStateService.prepareHistory,
      prepareHistories: segmentTargetStateService.prepareHistories
    },
    presentation: {
      renderCommandCentre: aiProviderFormController.renderCommandCentre,
      renderAiProgress: aiProviderFormController.renderProgress,
      renderOutput: aiProviderFormController.renderOutput,
      renderAll: applicationAggregatePresentationController.render,
      refreshSidebar: () => editorContextController.refresh()
    },
    activity: {
      logBatch: (kind, details, operation) =>
        kind === "adapt"
          ? projectActivityController.logOperation(
              "ai-adapt-batch",
              "Batch AI adaptation suggestions created",
              details,
              operation
            )
          : projectActivityController.logOperation(
              "ai-polish-batch",
              "Batch AI polish suggestions created",
              details,
              operation
            )
    },
    workspace: { markDirty: workspaceDirtyStateController.mark },
    status: { set: applicationSaveStatusController.set },
    redact: applicationTextSafetyService.redactSensitiveText,
    logger: console
  });
  const aiTermCandidatePersistenceService = appRuntime.featureFactories.createAiTermCandidatePersistenceService({
    project: { get: editorSessionStore.getProject },
    termbase: {
      list: listTerms,
      save: saveTerm
    },
    normalize: { stableLower: applicationTextSafetyService.stableLower },
    workspace: { markProjectsUsingResourceDirty: workspaceDirtyStateController.markProjectsUsingResource }
  });
  const aiTerminologyExtractionController = appRuntime.featureFactories.createAiTerminologyExtractionController({
    editorSessionStore,
    selection: { getActiveSegment: applicationActiveSegmentService.get },
    scope: {
      getSegments: aiScopeSelectionService.terminologySegments
    },
    termbase: {
      getSelectedName: () => els.termBaseSelect?.value || projectResourceContextService.primaryTermBase(),
      saveCandidates: (terms, termBaseName, options) =>
        aiTermCandidatePersistenceService.saveCandidates(terms, termBaseName, options)
    },
    settings: {
      persist: aiLocalSettingsPersistenceController.persistSilently,
      runtimeConfig: aiRuntimeSettingsService.runtimeConfig,
      assertReady: aiRuntimeSettingsService.assertRuntimeReady
    },
    providers: {
      get: (settings = aiRuntimeSettingsService.localSettingsFromForm()) => aiProviderService.get(settings.providerId),
      sharesExternally: (settings) =>
        localAiProviderSharesExternally(settings.providerId, settings.baseUrl, settings.model)
    },
    consent: { externalShare: externalAiConsentService.confirmShare },
    domain: {
      extractSegmentTerms: (options) => aiCommandService.extractSegmentTerms(options)
    },
    lifecycle: aiCommandLifecycleCoordinator.createLifecycle("terminology-extraction", {
      trackPromptBusy: true
    }),
    presentation: {
      renderCommandCentre: aiProviderFormController.renderCommandCentre,
      renderAiProgress: aiProviderFormController.renderProgress,
      renderOutput: aiProviderFormController.renderOutput,
      refreshProjectTerms: () => projectTermRefreshController.refresh({ rerender: true }),
      refreshTerms: termSuggestionsController.refresh
    },
    activity: {
      logActive: (details, operation) =>
        projectActivityController.logOperation(
          "ai-term-extraction",
          "AI term candidates extracted",
          details,
          operation
        ),
      logBatch: (details, operation) =>
        projectActivityController.logOperation(
          "ai-term-extraction-batch",
          "Batch AI term candidates extracted",
          details,
          operation
        )
    },
    workspace: { markDirty: workspaceDirtyStateController.mark },
    status: { set: applicationSaveStatusController.set },
    logger: console
  });
  const aiProjectBriefController = appRuntime.featureFactories.createAiProjectBriefController({
    editorSessionStore,
    settings: {
      persist: aiLocalSettingsPersistenceController.persistSilently,
      runtimeConfig: aiRuntimeSettingsService.runtimeConfig,
      assertReady: aiRuntimeSettingsService.assertRuntimeReady,
      normalizeProjectAiSettings: aiRuntimeSettingsService.normalizeProjectSettings
    },
    providers: {
      get: (settings = aiRuntimeSettingsService.localSettingsFromForm()) => aiProviderService.get(settings.providerId),
      sharesExternally: (settings) =>
        localAiProviderSharesExternally(settings.providerId, settings.baseUrl, settings.model)
    },
    consent: { externalShare: externalAiConsentService.confirmShare },
    context: {
      getSampleSegments: aiScopeSelectionService.projectBriefSampleSegments,
      getDocuments: projectDocumentCatalogService.list,
      getTerms: (project) =>
        listTerms({
          sourceLang: project.sourceLang,
          targetLang: project.targetLang,
          termBaseNames: projectResourceContextService.termBaseNames()
        })
    },
    domain: {
      generateProjectBrief: (options) => aiCommandService.generateProjectBrief(options)
    },
    lifecycle: aiCommandLifecycleCoordinator.createLifecycle("project-brief", {
      trackPromptBusy: true
    }),
    persistence: { updateProject },
    administration: {
      setStyleGuide: (value) => aiAdministrationController?.setGlobalStyleGuide?.(value)
    },
    presentation: {
      renderCommandCentre: aiProviderFormController.renderCommandCentre,
      renderOutput: aiProviderFormController.renderOutput
    },
    activity: {
      log: (details, operation) =>
        projectActivityController.logOperation("ai-project-brief", "AI project brief generated", details, operation)
    },
    workspace: { markDirty: workspaceDirtyStateController.mark },
    status: { set: applicationSaveStatusController.set },
    logger: console
  });
  const aiSuggestionApplicationController = appRuntime.featureFactories.createAiSuggestionApplicationController({
    editorSessionStore,
    commands: {
      bus: appRuntime.commands.bus,
      create: appRuntime.commands.createApplyAiSuggestionCommand,
      changed: applicationCommandHistoryController.render
    },
    selection: {
      getActiveIndex: () => applicationStore.getState().navigation.activeIndex,
      goToNextOpen: (...args) => segmentNavigationController.nextOpen(...args)
    },
    mutation: {
      applyTarget: segmentTargetStateService.setTarget,
      touch: segmentTargetStateService.touch,
      restoreInPlace: (segment, snapshot) => {
        Reflect.ownKeys(segment).forEach((key) => delete segment[key]);
        Object.assign(segment, snapshot);
      },
      prepareHistory: segmentTargetStateService.prepareHistory,
      prepareRestoreSnapshot: segmentCommandRestorationController.prepareSnapshot
    },
    persistence: {
      flush: autosaveService.flush,
      clearPending: commandPersistence.clear,
      save: saveSegment
    },
    activity: {
      log: (details, operation) =>
        projectActivityController.logOperation(
          "ai-apply-suggestion",
          "AI suggestion applied to target",
          details,
          operation
        )
    },
    presentation: {
      renderSegments: segmentGridPresentationController.render,
      renderProgress: segmentProgressPresentationService.render,
      renderHistory: revisionHistoryPresentationService.render,
      renderSuggestions: aiSuggestionListController.render,
      refreshSidebar: () => editorContextController.refresh(),
      renderAll: applicationAggregatePresentationController.render,
      focusTarget: targetEditController.focusActive
    },
    workspace: {
      markDirty: workspaceDirtyStateController.mark,
      markActivityWarningDirty: () => {
        if (editorSessionStore.getProject()?.id) workspaceDirtyStateController.mark(editorSessionStore.getProject().id);
      }
    },
    status: { set: applicationSaveStatusController.set },
    testHooks: {
      beforeSave: (segment) => {
        if (LOOPCAT_TEST_BUILD && segment[AI_APPLY_SAVE_FAILURE_TEST_FLAG]) {
          throw new Error("Simulated AI apply save failure");
        }
      },
      beforeActivity: (segment) => {
        if (LOOPCAT_TEST_BUILD && segment[AI_SUGGESTION_ACTIVITY_FAILURE_TEST_FLAG]) {
          throw new Error("Simulated AI suggestion activity failure");
        }
      }
    },
    logger: console
  });
  const aiSuggestionPersistenceController = appRuntime.featureFactories.createAiSuggestionPersistenceController({
    mutation: {
      touch: segmentTargetStateService.touch,
      restoreInPlace: (segment, snapshot) => {
        Reflect.ownKeys(segment).forEach((key) => delete segment[key]);
        Object.assign(segment, snapshot);
      },
      prepareHistory: segmentTargetStateService.prepareHistory
    },
    persistence: {
      clearPending: commandPersistence.clear,
      save: saveSegment
    },
    activity: { log: projectActivityController.logOperation },
    presentation: {
      renderSuggestions: aiSuggestionListController.render,
      renderHistory: revisionHistoryPresentationService.render
    },
    workspace: {
      markDirty: workspaceDirtyStateController.mark,
      markActivityWarningDirty: () => {
        if (editorSessionStore.getProject()?.id) workspaceDirtyStateController.mark(editorSessionStore.getProject().id);
      }
    },
    status: { set: applicationSaveStatusController.set },
    redact: applicationTextSafetyService.redactSensitiveText,
    ids: { suggestion: () => makeId("ai-suggestion") },
    testHooks: {
      beforeSave: (segment, original = segment) => {
        if (LOOPCAT_TEST_BUILD && original[AI_APPEND_SAVE_FAILURE_TEST_FLAG]) {
          Reflect.deleteProperty(original, AI_APPEND_SAVE_FAILURE_TEST_FLAG);
          throw new Error("Simulated AI suggestion save failure");
        }
      },
      beforeActivity: (segment, originalDescriptors = Object.getOwnPropertyDescriptors(segment)) => {
        if (LOOPCAT_TEST_BUILD && Reflect.get(originalDescriptors, AI_SUGGESTION_ACTIVITY_FAILURE_TEST_FLAG)?.value) {
          throw new Error("Simulated AI suggestion activity failure");
        }
      }
    },
    logger: console
  });
  const aiOpenAiSuggestionController = appRuntime.featureFactories.createAiOpenAiSuggestionController({
    editorSessionStore,
    selection: { getActiveIndex: () => applicationStore.getState().navigation.activeIndex },
    administration: {
      readGlobalForm: () => aiAdministrationController?.readGlobalForm?.() || {},
      readSecrets: () => aiAdministrationController?.readSecrets?.() || {}
    },
    settings: { normalize: aiRuntimeSettingsService.normalizeProjectSettings },
    provider: {
      isOpenAi: (aiSettings) => isOpenAiProvider({ aiSettings }),
      appearsOffline: browserAppearsOffline,
      request: openAiSuggestion
    },
    keys: {
      readStored: aiCredentialStorageService.storedOpenAiKey,
      snapshot: aiCredentialStorageService.openAiSnapshot,
      save: aiCredentialStorageService.saveOpenAiKey,
      restore: aiCredentialStorageService.safeRestoreOpenAiSnapshot
    },
    consent: { externalShare: externalAiConsentService.confirmShare },
    persistence: { updateProject },
    context: { forSegment: aiSegmentContextService.resourceContextForSegment },
    suggestions: {
      append: (segment, suggestion, operation) =>
        aiSuggestionPersistenceController.append(
          segment,
          suggestion,
          "ai-openai-suggestion",
          "OpenAI suggestion created",
          operation
        )
    },
    presentation: { renderEditor: editorShellPresentationController.render },
    workspace: {
      markDirty: workspaceDirtyStateController.mark,
      markRollbackDirty: (projectId) => {
        if (projectId) workspaceDirtyStateController.mark(projectId);
      }
    },
    status: { set: applicationSaveStatusController.set },
    defaults: { model: OPENAI_DEFAULT_MODEL },
    testHooks: {
      beforeProjectSave: () => {
        if (LOOPCAT_TEST_BUILD && editorSessionStore.getProject()[AI_SETTINGS_SAVE_FAILURE_TEST_FLAG]) {
          throw new Error("Simulated AI settings save failure");
        }
      }
    },
    logger: console
  });
  const aiSettingsPersistenceController = appRuntime.featureFactories.createAiSettingsPersistenceController({
    editorSessionStore,
    forms: {
      readGlobal: () => aiAdministrationController?.readGlobalForm?.() || {},
      readSecrets: () => aiAdministrationController?.readSecrets?.() || {},
      readLocalSettings: aiRuntimeSettingsService.localSettingsFromForm
    },
    settings: {
      normalize: aiRuntimeSettingsService.normalizeProjectSettings,
      projectUpdateFields: (localSettings, project) => localAISettingsStore.projectUpdateFields(localSettings, project)
    },
    endpoint: { assertAllowed: aiRuntimeSettingsService.assertEndpointAllowed },
    provider: { isOpenAi: (aiSettings) => isOpenAiProvider({ aiSettings }) },
    keys: {
      openAi: {
        snapshot: aiCredentialStorageService.openAiSnapshot,
        save: aiCredentialStorageService.saveOpenAiKey,
        restore: aiCredentialStorageService.safeRestoreOpenAiSnapshot,
        storageLabel: aiCredentialStorageService.openAiStorageLabel
      },
      local: {
        snapshot: aiCredentialStorageService.localAiSnapshot,
        save: aiCredentialStorageService.saveLocalAiKey,
        restore: aiCredentialStorageService.safeRestoreLocalAiSnapshot,
        storageLabel: aiCredentialStorageService.localAiStorageLabel
      }
    },
    persistence: { updateProject },
    activity: {
      log: (details) => projectActivityController.log("ai-settings", "AI settings updated", details)
    },
    presentation: { renderEditor: editorShellPresentationController.render },
    workspace: {
      markDirty: workspaceDirtyStateController.mark,
      markActivityWarningDirty: () => {
        if (editorSessionStore.getProject()?.id) workspaceDirtyStateController.mark(editorSessionStore.getProject().id);
      },
      markRollbackDirty: (projectId) => {
        if (projectId) workspaceDirtyStateController.mark(projectId);
      }
    },
    status: { set: applicationSaveStatusController.set },
    defaults: { model: OPENAI_DEFAULT_MODEL },
    testHooks: {
      beforeSave: (project) => {
        if (LOOPCAT_TEST_BUILD && project[AI_SETTINGS_SAVE_FAILURE_TEST_FLAG]) {
          throw new Error("Simulated AI settings save failure");
        }
      },
      beforeActivity: (project) => {
        if (LOOPCAT_TEST_BUILD && project[AI_SETTINGS_ACTIVITY_FAILURE_TEST_FLAG]) {
          throw new Error("Simulated AI settings activity failure");
        }
      }
    },
    logger: console
  });
  const aiProviderAdministrationOperationsController =
    appRuntime.featureFactories.createAiProviderAdministrationOperationsController({
      project: { exists: () => Boolean(editorSessionStore.getProject()) },
      settings: {
        persist: aiLocalSettingsPersistenceController.persistSilently,
        runtimeConfig: aiRuntimeSettingsService.runtimeConfig,
        assertReady: aiRuntimeSettingsService.assertRuntimeReady,
        normalizeBaseUrl: normalizedProviderBaseUrl
      },
      providers: {
        get: (settings = aiRuntimeSettingsService.localSettingsFromForm()) =>
          aiProviderService.get(settings.providerId),
        sharesExternally: (settings) =>
          localAiProviderSharesExternally(settings.providerId, settings.baseUrl, settings.model),
        canPullModel: aiProviderPresentationService.canPullModel
      },
      desktop: {
        getBridge: () =>
          window.LoopCATDesktop && typeof window.LoopCATDesktop.startLmStudioServer === "function"
            ? window.LoopCATDesktop
            : null
      },
      administration: {
        setBaseUrl: (value) => aiAdministrationController?.setBaseUrl?.(value),
        readModel: () => aiAdministrationController?.readLocalForm?.().model || ""
      },
      modelState: {
        get: () => state.localAi.models,
        replace: (models) => {
          state.localAi.models = models;
        }
      },
      presentation: {
        renderPresets: aiProviderFormController.renderPresets,
        renderProvider: aiProviderFormController.renderProvider,
        renderPrompt: (...args) => aiPromptPreviewController.render(...args),
        renderModels: aiProviderFormController.renderModels
      },
      help: {
        setVisible: (visible) => opusCatHelpController?.setVisible?.(visible),
        open: () => opusCatHelpController?.open?.()
      },
      status: {
        setConnection: aiProviderFormController.setStatus,
        setSave: applicationSaveStatusController.set
      },
      defaults: { model: DEFAULT_LOCAL_AI_MODEL }
    });
  const aiPromptPreviewController = appRuntime.featureFactories.createAiPromptPreviewController({
    administration: {
      readPromptState: () => aiAdministrationController?.readPromptState?.() || {},
      renderPromptPreview: (prompt) => aiAdministrationController?.renderPromptPreview?.(prompt)
    },
    settings: { read: aiRuntimeSettingsService.localSettingsFromForm },
    project: {
      get: editorSessionStore.getProject,
      getActiveSegment: applicationActiveSegmentService.get,
      getTerms: editorSessionStore.getProjectTerms,
      getDocuments: projectDocumentCatalogService.list,
      getSampleSegments: aiScopeSelectionService.projectBriefSampleSegments,
      getSurroundingSegments: aiSegmentContextService.surroundingSegmentsForSegment,
      getTags: protectedTagInspectionService.sourceTags
    },
    builders: {
      translate: buildTranslateGemmaPrompt,
      review: buildAiReviewPrompt,
      tagRepair: buildTagRepairPrompt,
      polish: buildStylePolishPrompt,
      adapt: buildDraftAdaptationPrompt,
      variants: buildTargetVariantsPrompt,
      applyTerms: buildTerminologyApplicationPrompt,
      extractTerms: buildTerminologyExtractionPrompt,
      projectBrief: buildProjectBriefPrompt
    },
    normalize: { stableLower: applicationTextSafetyService.stableLower }
  });
  const aiPromptTestController = appRuntime.featureFactories.createAiPromptTestController({
    project: { get: editorSessionStore.getProject, beginOperation: editorSessionStore.beginOperation },
    settings: {
      persist: aiLocalSettingsPersistenceController.persistSilently,
      runtimeConfig: aiRuntimeSettingsService.runtimeConfig,
      assertReady: aiRuntimeSettingsService.assertRuntimeReady
    },
    prompt: {
      getMode: aiPromptPreviewController.getMode,
      getSampleText: aiPromptPreviewController.getSampleText,
      createRequest: aiPromptPreviewController.createRequest,
      getModeLabel: aiPromptPreviewController.getModeLabel,
      getContextLabels: aiPromptPreviewController.getContextLabels,
      hasProjectBriefSamples: aiScopeSelectionService.hasProjectBriefSamples
    },
    providers: {
      get: (settings = aiRuntimeSettingsService.localSettingsFromForm()) => aiProviderService.get(settings.providerId),
      sharesExternally: (settings) =>
        localAiProviderSharesExternally(settings.providerId, settings.baseUrl, settings.model)
    },
    consent: { externalShare: externalAiConsentService.confirmShare },
    lifecycle: aiCommandLifecycleCoordinator.createLifecycle("prompt-test", {
      trackPromptBusy: true
    }),
    output: {
      set: (value) => {
        state.localAi.promptOutput = value;
      }
    },
    presentation: {
      renderCommandCentre: aiProviderFormController.renderCommandCentre,
      renderOutput: aiProviderFormController.renderOutput
    },
    status: { set: applicationSaveStatusController.set }
  });
  aiCommandLifecycleCoordinator.setCancelHandlers([
    aiPretranslationController,
    aiReviewController,
    aiTagRepairController,
    aiAlternativesController,
    aiTerminologyApplicationController,
    aiDraftEditingController,
    aiTerminologyExtractionController,
    aiProjectBriefController,
    aiOpenAiSuggestionController,
    aiPromptTestController
  ]);

  const structuralSegmentController = appRuntime.featureFactories.createStructuralSegmentController({
    beforeSourceChange: async (projectId, documentId) => {
      const records = await storageApi.getAllByIndex("assignmentRecords", "projectId", projectId);
      if (
        !records.some(
          (row) =>
            row.kind === "owner" &&
            row.files.some(
              (file) => file.documentId === documentId && ["prepared", "sent", "pending"].includes(file.status)
            )
        )
      )
        return true;
      return uiLocalizationService.confirm(
        "This file has an active translator assignment. Changing segmentation will block its return. Continue and reissue the file afterward?"
      );
    },
    elements: {
      splitButton: els.splitSegmentBtn,
      mergeButton: els.mergeNextBtn
    },
    editorSessionStore,
    commands: {
      bus: appRuntime.commands.bus,
      createSplit: appRuntime.commands.createSplitSegmentCommand,
      createMerge: appRuntime.commands.createMergeSegmentCommand,
      setProjectId: (projectId) => {
        state.commandProjectId = projectId;
      },
      changed: applicationCommandHistoryController.render
    },
    selection: {
      getActiveIndex: () => applicationStore.getState().navigation.activeIndex,
      findEditor: (index) => els.segmentBody.querySelector(`tr[data-index="${index}"] .target-editor`),
      select: (index) =>
        applicationNavigation.selectSegment({
          activeIndex: index,
          segmentId: editorSessionStore.getSegments()[index]?.id || ""
        }),
      focusTarget: targetEditController.focusActive
    },
    mutation: {
      applyTarget: segmentTargetStateService.setTarget,
      touch: segmentTargetStateService.touch,
      detectTags: detectProtectedTags,
      prepareHistoryStates: segmentTargetStateService.prepareHistories,
      prepareRestoreSnapshot: segmentCommandRestorationController.prepareSnapshot
    },
    persistence: {
      flush: autosaveService.flush,
      saveStructure: saveSegmentStructure,
      discardPending: (segmentId) => autosaveService.discard(segmentId)
    },
    view: {
      invalidateFilters: segmentFilterService.invalidate,
      renderAll: applicationAggregatePresentationController.render
    },
    workspace: { markDirty: workspaceDirtyStateController.mark },
    status: { set: applicationSaveStatusController.set },
    ids: {
      segment: () => `segment-${crypto.randomUUID ? crypto.randomUUID() : Date.now()}`
    },
    testHooks: {
      beforeSplitSave: (segment) => {
        if (LOOPCAT_TEST_BUILD && segment[SPLIT_SAVE_FAILURE_TEST_FLAG]) {
          throw new Error("Simulated split save failure");
        }
      },
      beforeMergeSave: (segment) => {
        if (LOOPCAT_TEST_BUILD && segment[MERGE_POST_DELETE_FAILURE_TEST_FLAG]) {
          throw new Error("Simulated merge transaction failure");
        }
      }
    }
  });
  structuralSegmentController.mount();

  const editorContextController = appRuntime?.featureFactories?.createEditorContextController?.({
    getContext: () => ({
      projectId: editorSessionStore.getProject()?.id || "",
      segmentId: applicationActiveSegmentService.get()?.id || ""
    }),
    renderReview: () =>
      qualityReviewController?.renderReview?.({ segment: applicationActiveSegmentService.get(), force: false }),
    renderHistory: revisionHistoryPresentationService.render,
    renderAi: aiSuggestionListController.render,
    renderQuality: qualityWorkbenchController.render,
    refreshMatches: async () => {
      await tmMatchesController.refresh();
      predictiveTypingController?.prepare?.();
    },
    refreshTerms: async () => {
      await termSuggestionsController.refresh();
      predictiveTypingController?.prepare?.();
    }
  });

  segmentNavigationController = appRuntime.featureFactories.createSegmentNavigationController({
    session: { getSegments: editorSessionStore.getSegments },
    navigation: { getActiveIndex: () => applicationStore.getState().navigation.activeIndex },
    grid: {
      select: (index, segmentId) => verticalFeatureState?.segmentGrid?.selectSegment(index, segmentId),
      ensureVisible: (position, render) => verticalFeatureState.segmentGrid.ensureVisible(position, render)
    },
    inspector: {
      setContext: (context) => verticalFeatureState?.inspector?.setContext(context)
    },
    confirmation: { renderBusy: segmentConfirmationController.renderBusy },
    filters: {
      visiblePosition: segmentFilterService.visiblePosition,
      isOpen: segmentFilterService.isOpen,
      matches: segmentFilterService.matches,
      resetStatus: () => editorFilterStore.update({ status: "all" })
    },
    presentation: {
      renderSegments: segmentGridPresentationController.render,
      updateRow: segmentRowPresentationService.update,
      renderPrompt: aiPromptPreviewController.render
    },
    context: { refresh: editorContextController.refresh },
    focus: { target: targetEditController.focusActive },
    statusFilter: els.segmentStatusFilter
  });
  const segmentActionButtonsController = appRuntime.featureFactories.createSegmentActionButtonsController({
    elements: {
      saveTmButton: els.saveTmBtn,
      nextOpenButton: els.nextOpenBtn
    },
    actions: {
      saveToTm: segmentTmSaveController.saveActive,
      nextOpen: segmentNavigationController.nextOpen
    }
  });

  function openInspectorTab(tab) {
    if (!verticalFeatureState?.inspector?.isSheetMode?.()) {
      state.inspectorOpen = true;
      void workspaceLayoutController?.setInspectorOpen?.(true);
    }
    verticalFeatureState?.inspector?.setContext?.({ tab });
    editorShellPresentationController.render();
  }

  const filterPresetController = appRuntime?.featureFactories?.createFilterPresetController?.({
    select: els.filterPresetSelect,
    preferencesRepository: appRuntime.preferencesRepository,
    getProjectId: () => editorSessionStore.getProject()?.id || "",
    applyFilters: async (preset) => {
      editorFilterStore.update({ status: preset.status, reviewState: preset.reviewState, aiState: preset.aiState });
      els.segmentStatusFilter.value = preset.status;
      if (els.reviewStateFilter) els.reviewStateFilter.value = preset.reviewState;
      if (els.aiSegmentFilter) els.aiSegmentFilter.value = preset.aiState;
      segmentFilterService.invalidate();
      segmentGridPresentationController.render();
      const first = segmentFilterService.firstVisible();
      if (first !== -1) await segmentNavigationController.select(first);
    },
    setInspectorTab: openInspectorTab
  });
  const filterPresetReady = filterPresetController?.initialize?.() || Promise.resolve();

  let applicationCommandCatalogService;
  const paletteController = appRuntime?.featureFactories?.createPaletteController?.({
    overlay: els.commandPaletteOverlay,
    input: els.commandPaletteInput,
    results: els.commandPaletteResults,
    closeButton: els.closeCommandPaletteBtn,
    triggerButton: els.commandPaletteBtn,
    appShell: document.querySelector(".app-shell"),
    getCommands: () => applicationCommandCatalogService.list(),
    translate: uiLocalizationService.source,
    focusController,
    preferencesRepository: appRuntime.preferencesRepository,
    onError: (error) => applicationSaveStatusController.set(error?.message || "Command failed", "dirty")
  });
  if (LOOPCAT_TEST_BUILD) window.__loopcatTopLevelCheckpoint = "initializing palette controller";
  void paletteController?.initialize?.();

  const applicationMenuController = appRuntime.featureFactories.createApplicationMenuController({
    documentRoot: document,
    selectors: {
      menus: ".menu",
      openMenus: ".menu[open]",
      buttons: "button"
    }
  });
  const applicationViewController = appRuntime.featureFactories.createApplicationViewController({
    elements: {
      brandHomeLink: els.brandHomeLink,
      projectsButton: els.projectsViewBtn
    },
    navigation: applicationNavigation,
    context: {
      getProjectId: () => editorSessionStore.getProject()?.id || null,
      getNavigation: () => applicationStore.getState().navigation
    },
    presentation: { renderEditor: editorShellPresentationController.render },
    refresh: {
      projects: projectSummaryController.refresh,
      resources: resourceCatalogRefreshController.refresh
    }
  });
  const applicationCommandButtonsController = appRuntime.featureFactories.createApplicationCommandButtonsController({
    elements: {
      emptyTrashButton: els.emptyTrashBtn,
      undoButton: els.undoBtn,
      redoButton: els.redoBtn
    },
    actions: {
      emptyTrash: applicationTrashController.empty,
      undo: applicationCommandHistoryController.undo,
      redo: applicationCommandHistoryController.redo
    }
  });
  const applicationOfflineShellController = appRuntime.featureFactories.createApplicationOfflineShellController({
    browser: {
      hasServiceWorker: () => "serviceWorker" in navigator,
      getServiceWorker: () => navigator.serviceWorker,
      hasCacheStorage: () => "caches" in window,
      getCacheStorage: () => caches,
      fetchAsset: (asset) => fetch(asset),
      location: window.location,
      setTimeout: (callback, timeoutMs) => setTimeout(callback, timeoutMs)
    },
    updates: {
      create: (options) => appRuntime?.featureFactories?.createUpdateController?.(options),
      trustScriptUrl: appRuntime.safeHtml.trustedScriptUrl
    },
    assets: {
      cachePrefix: "loopcat-offline-",
      warmup: (window.LoopCATProductionAssets?.offlineAssets || []).map((asset) => `./${asset}`)
    },
    persistence: {
      pauseEditing: () => reliabilityControls.pauseEditing(),
      flush: async () => {
        await autosaveService.flush();
        await storageApi.flushMutations();
      },
      shouldSaveRecovery: () => Boolean(state.workspaceStatus?.connected && state.workspaceDirtyProjectIds.size),
      saveRecovery: () => workspacePackageSaveController.saveRecovery()
    },
    presentation: {
      elements: {
        banner: els.updateReadyBanner,
        title: els.updateReadyTitle,
        message: els.updateReadyMessage,
        reloadButton: els.reloadUpdateBtn,
        deferButton: els.deferUpdateBtn
      },
      localize: (value) => uiLocalizationService.source(value),
      setStatus: applicationSaveStatusController.set
    },
    logger: console
  });
  const applicationUpdateControlsController = appRuntime.featureFactories.createApplicationUpdateControlsController({
    elements: {
      reloadButton: els.reloadUpdateBtn,
      deferButton: els.deferUpdateBtn
    },
    actions: {
      activate: applicationOfflineShellController.activate,
      defer: applicationOfflineShellController.defer
    }
  });
  const uiLocaleOrchestrationController = appRuntime.featureFactories.createUiLocaleOrchestrationController({
    elements: {
      localeSelect: els.uiLocaleSelect,
      importInput: els.uiLocaleImportInput
    },
    locale: uiI18n,
    localization: { source: (value) => uiLocalizationService.source(value) },
    dom: {
      body: document.body,
      createOption: () => document.createElement("option")
    },
    application: {
      dispatchLocale: (locale) =>
        applicationStore?.dispatch?.({
          type: "interface/locale-changed",
          payload: { locale }
        }),
      getView: () => applicationStore.getState().navigation.view
    },
    session: { getProject: () => editorSessionStore.getProject() },
    presentation: {
      renderPanels: () => panelToggleController.renderAll(),
      renderFocusMode: () => focusModeController.render(),
      renderWorkspaceStatus: () => workspaceRecoveryPresentationService.renderStatus(),
      renderProjectStorageStatus: workspaceRecoveryPresentationService.renderProjectStorage,
      renderProjectList: projectListPresentationController.render,
      renderProjectsView: projectsViewPresentationController.render,
      renderResourcesView: () => resourcesController?.render?.(),
      renderProjectHome: projectHomePresentationController.render,
      renderProjectAnalysis: projectAnalysisController.render,
      renderEditor: editorShellPresentationController.render,
      renderProgress: segmentProgressPresentationService.render,
      renderReview: () =>
        qualityReviewController?.renderReview?.({ segment: applicationActiveSegmentService.get(), force: false }),
      renderWorkbench: () => qualityWorkbenchController.render(),
      renderRevisionHistory: () => revisionHistoryPresentationService.render(),
      renderQaResults: () => qaResultsController.render(),
      refreshEditorContext: () => editorContextController.refresh()
    },
    downloads: { write: applicationDownloadController.download },
    status: { set: applicationSaveStatusController.set },
    clock: { now: () => new Date() }
  });
  const uiLocaleControlsController = appRuntime.featureFactories.createUiLocaleControlsController({
    elements: {
      localeSelect: els.uiLocaleSelect,
      importInput: els.uiLocaleImportInput,
      exportButton: els.exportUiSourceBtn
    },
    loader: { ensure: (locale) => appRuntime.localeLoader.ensure(locale) },
    locale: { set: (locale) => uiI18n?.setLocale?.(locale) },
    presentation: { refresh: uiLocaleOrchestrationController.refresh },
    actions: {
      importCatalog: uiLocaleOrchestrationController.importCatalog,
      exportSource: uiLocaleOrchestrationController.exportSource
    }
  });
  const projectHomeController = appRuntime.featureFactories.createProjectHomeController({
    elements: {
      projectFilesButton: els.projectFilesBtn,
      deleteButton: els.projectHomeDeleteBtn
    },
    session: {
      getProject: () => editorSessionStore.getProject(),
      getSegments: () => editorSessionStore.getSegments()
    },
    navigation: applicationNavigation,
    presentation: { renderAll: applicationAggregatePresentationController.render },
    actions: { confirmDelete: projectDeletionController.deleteProject }
  });
  const projectFilterControlsController = appRuntime.featureFactories.createProjectFilterControlsController({
    elements: {
      searchInput: els.projectSearchInput,
      languagePairFilter: els.languagePairFilter,
      sortOrder: els.projectSortOrder
    },
    presentation: {
      render: projectsViewPresentationController.render,
      renderSortedProjects() {
        projectsViewPresentationController.render();
        projectListPresentationController.render();
      }
    }
  });
  const focusModeController = appRuntime.featureFactories.createFocusModeController({
    elements: {
      body: document.body,
      workspace: els.workspace,
      toggleButton: els.focusModeBtn,
      exitButton: els.exitFocusModeBtn
    },
    store: applicationStore,
    session: { getProject: () => editorSessionStore.getProject() },
    localization: { translate: (key) => uiLocalizationService.translate(key) },
    menu: applicationMenuController,
    frame: { request: (callback) => requestAnimationFrame(callback) },
    editor: {
      renderSegments: segmentGridPresentationController.render,
      focusActive: () => targetEditController.focusActive()
    }
  });
  const focusSegmentSearch = () => {
    els.segmentSearchInput.focus();
    els.segmentSearchInput.select?.();
  };
  const openReviewComment = () => {
    openInspectorTab("review");
    requestAnimationFrame(() => els.reviewCommentInput.focus());
  };
  const globalKeyboardController = appRuntime.featureFactories.createGlobalKeyboardController({
    target: window,
    normalizeKey: applicationTextSafetyService.stableLower,
    commands: {
      getProjectId: () => state.commandProjectId || editorSessionStore.getProject()?.id || null,
      canUndo: (projectId) => Boolean(appRuntime?.commands?.bus?.canUndo?.(projectId)),
      canRedo: (projectId) => Boolean(appRuntime?.commands?.bus?.canRedo?.(projectId)),
      undo: applicationCommandHistoryController.undo,
      redo: applicationCommandHistoryController.redo
    },
    context: {
      getView: () => applicationStore.getState().navigation.view,
      hasProject: () => Boolean(editorSessionStore.getProject())
    },
    palette: {
      isOpen: () => !els.commandPaletteOverlay.classList.contains("hidden"),
      open: paletteController?.open,
      close: paletteController?.close
    },
    concordance: {
      isOpen: () => !els.concordanceOverlay.classList.contains("hidden"),
      open: concordanceController.open,
      close: concordanceController.close
    },
    quickInsert: {
      isOpen: quickInsertController.isOpen,
      close: quickInsertController.close
    },
    focus: {
      isActive: () => applicationStore.getState().interface.focusMode,
      toggle: focusModeController.toggle,
      disable: () => focusModeController.set(false)
    },
    editor: {
      focusSearch: focusSegmentSearch,
      openReplace: targetReplacementController.open,
      openReviewComment,
      copySource: targetProducerController.copySourceToTarget,
      nextOpen: segmentNavigationController.nextOpen,
      previousOpen: segmentNavigationController.previousOpen,
      nextQualityRisk: qualityWorkbenchController.nextRisk,
      runQa: projectQaController.run,
      splitSegment: structuralSegmentController.split,
      mergeSegment: structuralSegmentController.merge
    }
  });

  const themeController = appRuntime?.featureFactories?.createThemeController?.({
    documentRoot: document.documentElement,
    themeColorMeta: document.querySelector('meta[name="theme-color"]'),
    select: els.themeSelect,
    preferencesRepository: appRuntime.preferencesRepository,
    matchMedia: window.matchMedia?.bind(window)
  });

  const workspaceLayoutController = appRuntime?.featureFactories?.createWorkspaceLayoutController?.({
    documentRoot: document.documentElement,
    collectionDocument: document,
    onCollectionPreferenceError: () =>
      applicationSaveStatusController.set("View changed, but the preference could not be saved.", "dirty"),
    workspace: els.workspace,
    densitySelect: els.densitySelect,
    resetButton: els.resetLayoutBtn,
    inspector: els.sidebar,
    inspectorResizer: els.inspectorResizer,
    translate: uiLocalizationService.source,
    preferencesRepository: appRuntime.preferencesRepository,
    onInspectorPreference: (inspectorOpen) => {
      state.inspectorOpen = inspectorOpen;
      editorShellPresentationController.render();
    }
  });
  const inspectorToggleController = appRuntime.featureFactories.createInspectorToggleController({
    element: els.inspectorToggleBtn,
    sheet: { toggle: () => verticalFeatureState?.inspector?.toggleSheet?.() },
    closeElement: document.querySelector("#inspectorCloseBtn"),
    state: {
      getOpen: () => state.inspectorOpen,
      setOpen: (inspectorOpen) => {
        state.inspectorOpen = inspectorOpen;
      }
    },
    layout: {
      setOpen: (inspectorOpen) => workspaceLayoutController?.setInspectorOpen?.(inspectorOpen)
    },
    presentation: { renderEditor: editorShellPresentationController.render },
    frame: { request: (callback) => requestAnimationFrame(callback) },
    selection: {
      getSelected: () => document.querySelector("[data-inspector-tab][aria-selected='true']")
    }
  });
  const panelToggleController = appRuntime.featureFactories.createPanelToggleController({
    documentRoot: document,
    selectors: {
      toggles: "[data-panel-toggle]",
      panel: "[data-collapsible-panel]",
      heading: "h2, h3"
    },
    localization: { translate: (value) => uiLocalizationService.source(value) },
    inspector: {
      setOpen: (inspectorOpen) => {
        if (!verticalFeatureState?.inspector?.isSheetMode?.()) state.inspectorOpen = inspectorOpen;
      },
      persistOpen: (inspectorOpen) => {
        if (!verticalFeatureState?.inspector?.isSheetMode?.())
          return workspaceLayoutController?.setInspectorOpen?.(inspectorOpen);
      },
      setContext: (context) => verticalFeatureState?.inspector?.setContext(context)
    }
  });
  const editorFilterControlsController = appRuntime.featureFactories.createEditorFilterControlsController({
    elements: {
      documentFilter: els.documentFilter,
      searchInput: els.segmentSearchInput,
      searchScope: els.segmentSearchScope,
      regexInput: els.segmentRegexInput,
      caseInput: els.segmentCaseInput,
      statusFilter: els.segmentStatusFilter,
      reviewStateFilter: els.reviewStateFilter,
      aiStateFilter: els.aiSegmentFilter
    },
    navigation: applicationNavigation,
    store: editorFilterStore,
    filters: { firstVisible: segmentFilterService.firstVisible },
    presentation: {
      renderSegments: segmentGridPresentationController.render,
      renderProgress: segmentProgressPresentationService.render
    },
    preset: { markCustom: () => filterPresetController?.markCustom?.() },
    selection: { select: (index) => segmentNavigationController.select(index) }
  });
  const applicationPersistenceLifecycleController =
    appRuntime.featureFactories.createApplicationPersistenceLifecycleController({
      emergencyText: () => reliabilityControls.emergencyText(),
      pauseEditing: () => reliabilityControls.pauseEditing(),
      flushMutations: () => storageApi.flushMutations(),
      targets: { window, document },
      visibility: { getState: () => document.visibilityState },
      pending: { hasImport: () => Boolean(state.importTask) },
      autosave: {
        size: () => autosaveService.size(),
        flush: () => autosaveService.flush()
      },
      workspace: {
        hasUnsaved: workspaceDirtyStateController.hasUnsaved,
        autosaveDirty: () => workspacePackageSaveController.autosaveDirty()
      },
      logger: { warn: (error) => console.warn(error) }
    });
  const applicationEventWiringController = appRuntime.featureFactories.createApplicationEventWiringController({
    checkpoint: (message) => {
      if (LOOPCAT_TEST_BUILD) window.__loopcatTopLevelCheckpoint = message;
    },
    initialization: {
      renderLanguageDatalists: () => languageInputService.renderDatalists(),
      renderTextEncodingOptions: () => textEncodingInputService.renderOptions()
    },
    segmentGrid: {
      mountScroll: (listener) => verticalFeatureState.segmentGrid.mountScroll(listener),
      renderSegments: segmentGridPresentationController.render
    },
    lifecycles: {
      applicationMenu: applicationMenuController,
      globalKeyboard: globalKeyboardController,
      applicationView: applicationViewController,
      commandButtons: applicationCommandButtonsController,
      updateControls: applicationUpdateControlsController,
      uiLocaleControls: uiLocaleControlsController,
      projectHome: projectHomeController,
      focusMode: focusModeController,
      inspectorToggle: inspectorToggleController,
      palette: paletteController,
      projectFilterControls: projectFilterControlsController,
      segmentActionButtons: segmentActionButtonsController,
      projectQa: projectQaController,
      panelToggle: panelToggleController,
      editorFilterControls: editorFilterControlsController,
      termForm: termFormController,
      projectDomain: projectDomainController,
      applicationPersistence: applicationPersistenceLifecycleController
    }
  });
  const applicationStartupController = appRuntime.featureFactories.createApplicationStartupController({
    reporting: {
      checkpoint: (message) => {
        if (LOOPCAT_TEST_BUILD) window.__loopcatTopLevelCheckpoint = message;
      },
      progress: (message) => {
        if (LOOPCAT_TEST_BUILD) window.__loopcatAppWorkflowProgress = message;
      }
    },
    locale: { initialize: () => appRuntime.localeLoader.initialize() },
    ui: {
      initialize: () => uiI18n?.init?.(),
      renderLocaleOptions: uiLocaleOrchestrationController.renderOptions
    },
    wiring: applicationEventWiringController,
    workspace: {
      startAutosave: () => workspacePackageSaveController.startAutosave(),
      restoreDirty: () => workspaceDirtyStateController.restore(),
      reconnect: workspaceStorage ? () => workspaceStorage.reconnectSavedWorkspace() : null,
      assignStatus: (workspaceStatus) => {
        state.workspaceStatus = workspaceStatus;
      },
      renderStatus: () => workspaceRecoveryPresentationService.renderStatus()
    },
    durability: { refresh: applicationStorageDurabilityController.refresh },
    projects: {
      load: () => projectCollectionLoadController.load(false, { catalog: true }),
      preview: projectCollectionLoadController.preview,
      count: () => editorSessionStore.getProjects().length
    },
    preferences: {
      theme: themeController,
      layout: workspaceLayoutController
    },
    // @ts-expect-error The test renderer injects this lexical function at the checked marker below.
    workflow: { run: () => (LOOPCAT_TEST_BUILD ? runAppWorkflowTest() : undefined) },
    offline: { register: applicationOfflineShellController.register },
    errors: {
      log: (error) => console.error(error),
      setStatus: applicationSaveStatusController.set
    }
  });

  const diagnosticsService = appRuntime?.featureFactories?.createDiagnosticsService?.({
    platform: appRuntime.platform,
    browserNavigator: navigator,
    browserPerformance: performance,
    appVersion: window.LoopCATProductionAssets?.appVersion || "",
    getProjectSummary: async () => {
      const segments = await appRuntime.storageRepository.getAll("segments");
      const counts = new Map();
      for (const segment of segments) counts.set(segment.projectId, (counts.get(segment.projectId) || 0) + 1);
      return {
        projectCount: editorSessionStore.getProjects().length,
        segmentCount: segments.length,
        largestProjectSegmentCount: Math.max(0, ...counts.values())
      };
    },
    getInterfaceSummary: () => ({
      locale: uiLocalizationService.locale(),
      theme: themeController?.getPreference?.() || "light",
      density: workspaceLayoutController?.getState?.().density || "balanced",
      offlineUpdateAvailable: !els.updateReadyBanner?.classList.contains("hidden")
    }),
    getLastError: () => appRuntime.status.controller.getLastError()
  });

  const diagnosticsController = appRuntime?.featureFactories?.createDiagnosticsController?.({
    dialog: els.diagnosticsDialog,
    summaryList: els.diagnosticsSummary,
    preview: els.diagnosticsPreview,
    message: els.diagnosticsMessage,
    exportButton: els.exportDiagnosticsBtn,
    hardwareButton: els.diagnosticsHardwareBtn,
    service: diagnosticsService,
    platform: appRuntime.platform,
    download: (text, filename, type) => applicationDownloadController.download(filename, text, type),
    translate: uiLocalizationService.source
  });

  dialogLifecycleController?.register?.({
    id: "ai-provider",
    dialog: els.aiProviderDialog,
    opener: els.openProjectAiSettingsBtn,
    closer: els.closeAiProviderDialogBtn,
    initialFocus: els.localAiPresetSelect,
    beforeOpen: () => els.aiProviderSettingsMount.append(els.aiSettingsForm),
    onClose: () => els.projectAiSettingsMount.append(els.aiSettingsForm)
  });
  dialogLifecycleController?.register?.({
    id: "about",
    dialog: els.aboutDialog,
    opener: els.aboutBtn,
    closer: els.closeAboutBtn,
    initialFocus: els.closeAboutBtn,
    returnTarget: els.workspaceMenuSummary
  });
  dialogLifecycleController?.register?.({
    id: "diagnostics",
    dialog: els.diagnosticsDialog,
    opener: els.diagnosticsBtn,
    closer: els.closeDiagnosticsBtn,
    initialFocus: els.closeDiagnosticsBtn,
    returnTarget: els.workspaceMenuSummary,
    afterOpen: () => {
      void diagnosticsController?.refresh?.().catch((error) => {
        els.diagnosticsMessage.textContent = uiLocalizationService.source(
          error?.message || "Diagnostics could not be collected."
        );
      });
    }
  });
  dialogLifecycleController?.register?.({
    id: "trash",
    dialog: els.trashDialog,
    opener: els.trashBtn,
    closer: els.closeTrashBtn,
    initialFocus: els.closeTrashBtn,
    beforeOpen: applicationTrashController.renderList
  });
  let projectExportController;
  let workspacePackageSaveController;
  let workspaceSyncController;
  let workspaceBackupExportController;
  let workspaceHealthRepairController;
  const recoveryWorkspaceController = appRuntime?.featureFactories?.createRecoveryWorkspaceController?.({
    elements: {
      menu: els.workspaceMenu,
      menuSummary: els.workspaceMenuSummary,
      health: els.workspaceHealth,
      chooseWorkspaceButton: els.chooseWorkspaceBtn,
      saveProjectButton: els.saveWorkspaceProjectBtn,
      syncWorkspaceButton: els.syncWorkspaceBtn,
      exportWorkspaceBackupButton: els.workspaceBackupBtn,
      repairWorkspaceButton: els.repairWorkspaceBtn,
      recoveryPanel: els.workspaceRecoveryPanel,
      recoveryMessage: els.workspaceRecoveryMessage,
      recoveryList: els.workspaceRecoveryList,
      saveRecoveryButton: els.workspaceRecoverySaveBtn,
      openRecoveryButton: els.workspaceRecoveryOpenBtn,
      dismissRecoveryButton: els.workspaceRecoveryDismissBtn,
      backupReminderPanel: els.backupReminderPanel,
      backupReminderMessage: els.backupReminderMessage,
      exportRecoveryCopyButton: els.backupReminderExportBtn,
      dismissBackupReminderButton: els.backupReminderDismissBtn,
      projectStorageStatus: els.projectStorageStatus,
      saveProjectToFolderInput: els.saveProjectToFolderInput,
      projectChooseWorkspaceButton: els.projectChooseWorkspaceBtn
    },
    translate: uiLocalizationService.translate,
    source: uiLocalizationService.source,
    label: uiLocalizationService.label,
    formatDateTime: applicationDateTimeService.dateTime,
    safeText: applicationTextSafetyService.displaySafeText,
    chooseWorkspace: (...args) => workspacePackageSaveController.chooseFolder(...args),
    saveProject: (...args) => workspacePackageSaveController.saveCurrent(...args),
    syncWorkspace: () => fileImportService.runTask("Workspace sync", () => workspaceSyncController.sync()),
    exportWorkspaceBackup: (...args) => workspaceBackupExportController.exportBackup(...args),
    repairWorkspace: (...args) => workspaceHealthRepairController.repair(...args),
    saveRecovery: (...args) => workspacePackageSaveController.saveRecovery(...args),
    exportRecoveryCopy: (...args) => projectExportController.exportProjectPackage(...args),
    dismissBackupReminder: () => workspaceBackupReminderService.dismiss(),
    scheduleFrame: requestAnimationFrame,
    onError: (error, context) => {
      if (error?.name === "AbortError" && context?.phase === "choose-workspace") return;
      const fallback =
        {
          "choose-workspace": uiLocalizationService.source("Could not choose workspace folder"),
          "save-project": uiLocalizationService.source("Project package save failed"),
          "sync-workspace": uiLocalizationService.source("Workspace sync failed"),
          "export-workspace-backup": uiLocalizationService.source("Workspace backup failed"),
          "repair-workspace": uiLocalizationService.source("Workspace repair check failed"),
          "save-recovery": uiLocalizationService.source("Workspace recovery save failed"),
          "export-recovery-copy": uiLocalizationService.source("Recovery copy export failed"),
          "dismiss-backup-reminder": uiLocalizationService.source("Backup reminder could not be dismissed")
        }[context?.phase] || uiLocalizationService.source("Workspace action failed");
      applicationSaveStatusController.set(error?.message || fallback, "dirty");
      if (context?.phase === "save-recovery") workspaceRecoveryPresentationService.renderRecovery();
    }
  });
  workspaceBackupReminderService = appRuntime.featureFactories.createWorkspaceBackupReminderService({
    session: {
      getProject: editorSessionStore.getProject,
      getActivityEvents: editorSessionStore.getActivityEvents
    },
    storage: {
      getItem: (key) => localStorage.getItem(key),
      setItem: (key, value) => localStorage.setItem(key, value),
      removeItem: (key) => localStorage.removeItem(key)
    },
    clock: {
      now: () => new Date(),
      nowMs: () => Date.now(),
      create: (value) => new Date(value)
    },
    recovery: {
      render: (viewModel) => recoveryWorkspaceController?.renderBackupReminder?.(viewModel)
    }
  });
  recoveryWorkspaceController?.mount?.();
  const projectPackagePortabilityService = appRuntime.featureFactories.createProjectPackagePortabilityService({
    validation: { validate: validatePackage },
    storage: { getAll, getMany: storageApi.getMany },
    records: { sanitize: sanitizePortableValue },
    ids: { make: makeId },
    projects: { getAll: editorSessionStore.getProjects },
    clock: { now: () => new Date().toISOString() }
  });
  const projectExportBuildService = appRuntime.featureFactories.createProjectExportBuildService({
    session: {
      getProject: editorSessionStore.getProject,
      getSegments: editorSessionStore.getSegments
    },
    autosave: { flush: autosaveService.flush },
    storage: {
      getProjectSegments,
      getAllByIndex,
      listTerms,
      listActivityEvents,
      exportAllData,
      createArchiveExport: storageApi.createArchiveExport,
      exportProjectSnapshot: storageApi.exportProjectSnapshot
    },
    resources: {
      getLinks: projectResourceContextService.links,
      getTmNames: projectResourceContextService.tmNames,
      getTermBaseNames: projectResourceContextService.termBaseNames
    },
    documents: { manifest: projectDocumentManifestService.manifest },
    ai: { normalizeProjectSettings: aiRuntimeSettingsService.normalizeProjectSettings },
    portable: {
      createContext: createPortableSanitizerContext,
      sanitize: sanitizePortableValue,
      validateProjectPackage: projectPackagePortabilityService.validate,
      hasOriginalLocalizationStructure: projectPackagePortabilityService.hasOriginalLocalizationStructure
    },
    backup: { validate: validateBackupFile },
    validation: { summary: reportSummary },
    workspace: { isConnected: () => Boolean(state.workspaceStatus?.connected) },
    constants: {
      appName: APP_NAME,
      projectPackageSchemaVersion: storageConstants.PROJECT_PACKAGE_SCHEMA_VERSION
    },
    clock: { now: () => new Date().toISOString() }
  });
  workspaceBackupExportController = appRuntime.featureFactories.createWorkspaceBackupExportController({
    connection: {
      isConnected: () => Boolean(workspaceStorage && state.workspaceStatus?.connected)
    },
    build: projectExportBuildService,
    storage: {
      exportFullBackup: (backup, options) => workspaceStorage.exportFullBackup(backup, options),
      getStatus: () => workspaceStorage.getStatus()
    },
    workspace: {
      setStatus: (workspaceStatus) => {
        state.workspaceStatus = workspaceStatus;
      }
    },
    validation: {
      count: reportCount,
      errorReport: fileImportService.errorReport
    },
    presentation: {
      renderWorkspaceStatus: workspaceRecoveryPresentationService.renderStatus,
      renderValidation: applicationValidationPresentationController.render
    },
    status: { set: applicationSaveStatusController.set }
  });
  workspaceHealthRepairController = appRuntime.featureFactories.createWorkspaceHealthRepairController({
    connection: {
      isConnected: () => Boolean(workspaceStorage && state.workspaceStatus?.connected)
    },
    storage: {
      repairManifest: () => workspaceStorage.repairWorkspaceManifest(),
      getStatus: () => workspaceStorage.getStatus(),
      buildHealthReport: (input) => workspaceStorage.buildHealthReport(input)
    },
    workspace: {
      setStatus: (workspaceStatus) => {
        state.workspaceStatus = workspaceStatus;
      }
    },
    resources: {
      listTmEntries,
      listTerms: () => getAll("terms")
    },
    session: editorSessionStore,
    dirty: { ids: workspaceDirtyStateController.ids },
    presentation: {
      renderValidation: applicationValidationPresentationController.render,
      renderWorkspaceStatus: workspaceRecoveryPresentationService.renderStatus
    },
    status: { set: applicationSaveStatusController.set }
  });
  projectExportController = appRuntime.featureFactories.createProjectExportController({
    confirmReferences: (count) =>
      window.confirm(
        uiLocalizationService.source("Include linked screenshots in this shared project?") + " (" + count + ")"
      ),
    build: projectExportBuildService,
    session: editorSessionStore,
    persistence: {
      getProject: (id) => storageApi.get("projects", id),
      updateProject,
      bulkPut,
      listActivityEvents
    },
    activity: {
      draft: projectActivityController.draft,
      appendWarning: projectActivityController.appendWarning
    },
    files: {
      safeName: applicationTextSafetyService.fileSafeName,
      download: applicationDownloadController.download,
      choose: (filename, mime) => createVerifiedOutputService(window).choose(filename, mime)
    },
    validation: {
      count: reportCount,
      errorReport: fileImportService.errorReport
    },
    presentation: {
      renderValidation: applicationValidationPresentationController.render,
      renderEditor: editorShellPresentationController.render,
      renderBackupReminder: workspaceBackupReminderService.render
    },
    workspace: { markDirty: workspaceDirtyStateController.mark },
    status: { set: applicationSaveStatusController.set, mode: projectActivityController.statusMode },
    clock: {
      now: () => new Date().toISOString(),
      nowMs: () => Date.now()
    },
    test: {
      shouldFailActivity: () =>
        Boolean(LOOPCAT_TEST_BUILD && editorSessionStore.getProject()?.[EXPORT_ACTIVITY_FAILURE_TEST_FLAG])
    },
    logger: console
  });
  workspacePackageSaveController = appRuntime.featureFactories.createWorkspacePackageSaveController({
    storage: {
      isSupported: () => Boolean(workspaceStorage?.isSupported()),
      chooseFolder: (options) => workspaceStorage.chooseWorkspaceFolder(options),
      getStatus: () => workspaceStorage.getStatus(),
      saveProjectPackage: (pkg, options) => workspaceStorage.saveProjectPackage(pkg, options)
    },
    session: {
      getProject: editorSessionStore.getProject,
      replaceActivityEvents: editorSessionStore.replaceActivityEvents
    },
    autosave: { flush: autosaveService.flush },
    build: projectExportBuildService,
    projects: {
      knownById: projectRecordLookupService.findById,
      list: listProjects
    },
    activity: {
      draft: projectActivityController.draft,
      bulkPut,
      list: listActivityEvents
    },
    workspace: {
      isConnected: () => Boolean(state.workspaceStatus?.connected),
      setStatus: (status) => {
        state.workspaceStatus = status;
      },
      markMissingLocalDirty: workspaceProjectCoverageService.markMissingLocalDirty,
      generation: workspaceDirtyStateController.generation,
      checkWrite: async (projectId) => {
        const references = await workspaceStorage.listProjectPackages();
        return storageApi.checkProjectPackageFreshness(
          projectId,
          references.find((reference) => reference.id === projectId)
        );
      },
      captureSnapshot: (projectId) => storageApi.getProjectPackageSnapshot(projectId),
      acknowledgeSnapshot: (snapshot, reference) => storageApi.acknowledgeProjectPackage(snapshot, reference),
      refreshDirty: refreshWorkspaceFreshness,
      resourceGeneration: (projectId) => storageApi.getProjectResourceGeneration(projectId),
      acknowledgeResourceGeneration: (projectId, generation) =>
        storageApi.acknowledgeProjectResourceGeneration(projectId, generation),
      clearDirty: workspaceDirtyStateController.clear,
      markDirty: workspaceDirtyStateController.mark,
      hasDirty: () => Boolean(state.workspaceDirtyProjectIds.size),
      dirtyIds: workspaceDirtyStateController.ids,
      recoveryIds: workspaceRecoveryPresentationService.ids,
      isAutosaving: () => Boolean(state.workspaceAutosaving),
      setAutosaving: (value) => {
        state.workspaceAutosaving = value;
      },
      getAutosaveTimer: () => state.workspaceAutosaveTimer,
      setAutosaveTimer: (timer) => {
        state.workspaceAutosaveTimer = timer;
      }
    },
    validation: { count: reportCount },
    presentation: {
      renderWorkspaceStatus: workspaceRecoveryPresentationService.renderStatus,
      renderValidation: applicationValidationPresentationController.render,
      renderBackupReminder: workspaceBackupReminderService.render,
      renderRecovery: workspaceRecoveryPresentationService.renderRecovery
    },
    status: { set: applicationSaveStatusController.set },
    preferences: {
      saveToFolder: () => Boolean(els.saveProjectToFolderInput?.checked)
    },
    timers: {
      clear: (timer) => clearInterval(timer),
      set: (callback, delayMs) => setInterval(callback, delayMs)
    },
    test: {
      shouldFailActivity: () => Boolean(LOOPCAT_TEST_BUILD && state[WORKSPACE_SAVE_ACTIVITY_FAILURE_TEST_FLAG])
    },
    logger: console
  });
  const projectImportRestoreController = appRuntime.featureFactories.createProjectImportRestoreController({
    files: {
      progress: applicationImportProgressController.reportProgress,
      parseJson: fileImportService.parseJson
    },
    portability: projectPackagePortabilityService,
    backup: { validate: validateBackupFile },
    session: {
      ...editorSessionStore,
      beginNavigation: () => {
        const transition = editorSessionStore.beginNavigation();
        aiCommandLifecycleCoordinator.reset();
        return transition;
      }
    },
    autosave: { flush: autosaveService.flush },
    persistence: {
      importProjectPackageRecords,
      importAllData,
      prepareRestore: storageApi.prepareRestore,
      commitRestore: (plan) => reliabilityControls.withEditingPaused(() => storageApi.commitRestore(plan))
    },
    indexes: {
      rebuildTm: rebuildAllTmIndexes,
      rebuildTerms: rebuildAllTermIndexes
    },
    activity: {
      logForProject: projectActivityController.logOptionalForProject,
      appendWarning: projectActivityController.appendWarning
    },
    navigation: {
      openProjects: applicationNavigation.openProjects,
      clearSelection: applicationNavigation.clearSelection
    },
    projects: {
      load: projectCollectionLoadController.load,
      open: projectOpenController.open
    },
    workspace: {
      isConnected: () => Boolean(state.workspaceStatus?.connected),
      clearDirty: workspaceDirtyStateController.clear,
      markDirty: workspaceDirtyStateController.mark,
      clearDirtyMarkers: workspaceDirtyStateController.clearAll,
      markProjectsDirty: workspaceDirtyStateController.markProjects
    },
    validation: {
      count: reportCount,
      alertText: applicationValidationPresentationController.alertText
    },
    presentation: {
      renderValidation: applicationValidationPresentationController.render,
      renderWorkspaceStatus: workspaceRecoveryPresentationService.renderStatus
    },
    status: { set: applicationSaveStatusController.set, mode: projectActivityController.statusMode },
    localization: {
      alert: uiLocalizationService.alert,
      confirm: uiLocalizationService.confirm
    },
    text: { safe: applicationTextSafetyService.displaySafeText }
  });
  workspaceSyncController = appRuntime.featureFactories.createWorkspaceSyncController({
    connection: {
      isConnected: () => Boolean(workspaceStorage && state.workspaceStatus?.connected)
    },
    autosave: { flush: autosaveService.flush },
    packages: {
      list: () => workspaceStorage.listProjectPackages(),
      read: (reference) => workspaceStorage.readProjectPackage(reference)
    },
    dirty: { has: (projectId) => state.workspaceDirtyProjectIds.has(projectId) },
    freshness: { check: (projectId, reference) => storageApi.checkProjectPackageFreshness(projectId, reference) },
    imports: { importProjectPackageData: projectImportRestoreController.importProjectPackageData },
    validation: { count: reportCount },
    text: { redact: applicationTextSafetyService.redactSensitiveText },
    session: {
      ...editorSessionStore,
      beginNavigation: () => {
        const transition = editorSessionStore.beginNavigation();
        aiCommandLifecycleCoordinator.reset();
        return transition;
      }
    },
    navigation: {
      openProjects: applicationNavigation.openProjects,
      clearSelection: applicationNavigation.clearSelection
    },
    projects: { load: projectCollectionLoadController.load },
    workspace: {
      getStatus: () => workspaceStorage.getStatus(),
      setStatus: (workspaceStatus) => {
        state.workspaceStatus = workspaceStatus;
      }
    },
    presentation: {
      renderWorkspaceStatus: workspaceRecoveryPresentationService.renderStatus,
      renderValidation: applicationValidationPresentationController.render
    },
    status: { set: applicationSaveStatusController.set }
  });
  const projectDocumentImportController = appRuntime.featureFactories.createProjectDocumentImportController({
    session: editorSessionStore,
    catalog: {
      list: projectDocumentCatalogService.list,
      manifest: projectDocumentManifestService.manifest
    },
    files: {
      assertSize: fileImportService.assertSize,
      maxBytes: MAX_PROJECT_IMPORT_BYTES
    },
    formats: {
      extractDocx: extractDocxSegments,
      parseLocalization: parseLocalizationFile,
      parseXliff: parseXliffFile,
      decodingOptions: textEncodingInputService.decodingOptions,
      isXliffType: (extension) => XLIFF_DOCUMENT_TYPES.has(extension)
    },
    repository: {
      append: appendProjectSegmentsAndUpdateProject,
      getProjectSegments
    },
    histories: { prepare: segmentTargetStateService.prepareHistories },
    progress: { report: applicationImportProgressController.reportProgress },
    ids: { next: () => (crypto.randomUUID ? crypto.randomUUID() : Date.now()) },
    summaries: { refresh: projectSummaryController.refresh },
    navigation: { selectDocument: applicationNavigation.selectDocument },
    activity: {
      log: projectActivityController.logOptional,
      appendWarning: projectActivityController.appendWarning
    },
    workspace: { markDirty: workspaceDirtyStateController.mark },
    status: { set: applicationSaveStatusController.set, mode: projectActivityController.statusMode },
    presentation: {
      renderAll: applicationAggregatePresentationController.render,
      refreshEditorContext: editorContextController.refresh
    },
    text: {
      lower: applicationTextSafetyService.stableLower,
      safe: applicationTextSafetyService.displaySafeText
    },
    confirm: uiLocalizationService.confirm
  });
  const multilingualExcelImportDialog = createMultilingualExcelImportDialog({
    document,
    translate: uiLocalizationService.source,
    inspect: (file) => {
      fileImportService.assertSize(file, "Project file", MAX_PROJECT_IMPORT_BYTES);
      return inspectMultilingualExcel(file);
    },
    showDialog: (dialog, initialFocus) =>
      focusController.showModal(dialog, { initialFocus, returnTarget: document.activeElement })
  });
  const batchImportController = createBatchImportController({
    document,
    session: editorSessionStore,
    translate: uiLocalizationService.source,
    accept: els.projectFileImportInput.accept,
    encodingOptions: () =>
      encodingApi.TEXT_ENCODING_OPTIONS || [...els.fileEncodingSelect.options].map((o) => [o.value, o.textContent]),
    confirm: uiLocalizationService.confirm,
    flush: () => autosaveService.flush(),
    runTask: fileImportService.runTask,
    importFile: projectDocumentImportController.importFile,
    configureMultilingualExcel: multilingualExcelImportDialog.configure,
    finishBatch: projectDocumentImportController.finishBatch,
    showDialog: (dialog, initialFocus) =>
      focusController.showModal(dialog, { initialFocus, returnTarget: document.activeElement }),
    openStatistics: (documentIds) => statisticsController.open("files", documentIds)
  });
  importExportController = appRuntime?.featureFactories?.createImportExportController?.({
    elements: {
      projectFileImportButton: els.projectFileImportBtn,
      projectsImportProjectButton: els.projectsImportProjectBtn,
      projectFileImportInput: els.projectFileImportInput,
      docxInput: els.docxInput,
      localizationInput: els.localizationInput,
      projectPackageImportInput: els.projectPackageImportInput,
      backupImportInput: els.backupImportInput,
      tmxImportInput: els.tmxImportInput,
      tbxImportInput: els.tbxImportInput,
      termListImportInput: els.termListImportInput,
      projectPackageExportButton: els.projectPackageExportBtn,
      exportTargetDocxButton: els.exportDocxBtn,
      exportBilingualDocxButton: els.exportBilingualDocxBtn,
      exportTargetTextButton: els.exportTargetBtn,
      exportLocalizationButton: els.exportLocalizationBtn,
      exportXliff12Button: els.exportXliffBtn,
      exportXliff22Button: els.exportXliff22Btn,
      exportProjectReportButton: els.exportProjectReportBtn,
      exportQualityPassportButton: els.exportQualityPassportMenuBtn,
      exportAnonymizedReportButton: els.exportAnonymizedProjectReportBtn,
      tmxExportButton: els.tmxExportBtn,
      tbxExportButton: els.tbxExportBtn,
      backupExportButton: els.backupExportBtn,
      validationPanel: els.validationReportPanel,
      validationMeta: els.validationReportMeta,
      validationList: els.validationReportList,
      fileEncodingSelect: els.fileEncodingSelect,
      resourceTmxImportInput: els.resourceTmxImportInput,
      resourceTbxImportInput: els.resourceTbxImportInput,
      resourceTermListImportInput: els.resourceTermListImportInput
    },
    hasProject: () => Boolean(editorSessionStore.getProject()),
    runImportTask: fileImportService.runTask,
    reviewProjectFiles: batchImportController.review,
    importProjectFile: async (file) => {
      await autosaveService.flush();
      return projectDocumentImportController.importFile(file);
    },
    importProjectPackage: async (file) => {
      await autosaveService.flush();
      const pkg = await readExchangePackage(file, (value) => fileImportService.parseJson(value, "Project package"));
      if (
        ["translation-package", "return-package"].includes(pkg?.type) ||
        ["loopcat-translation-package", "loopcat-return-package"].includes(pkg?.format)
      )
        return assignmentController.importData(pkg);
      return projectImportRestoreController.importProjectPackageData(pkg, { sourceName: file.name });
    },
    restoreBackup: async (file) => {
      await autosaveService.flush();
      return projectImportRestoreController.restoreBackupFile(file);
    },
    importTmx: projectResourceTransferController.importTmx,
    importTbx: projectResourceTransferController.importTbx,
    importTermList: projectResourceTransferController.importTermList,
    exportProjectPackage: projectExportController.exportProjectPackage,
    exportTargetDocx: deliveryExportController.exportTargetDocx,
    exportBilingualDocx: deliveryExportController.exportBilingualDocx,
    exportTargetText: deliveryExportController.exportTargetText,
    exportLocalization: () => {
      const documentId = applicationStore.getState().navigation.documentId;
      const file = editorSessionStore.getProject()?.documents?.find((d) => d.id === documentId);
      return file?.type === "docx"
        ? deliveryExportController.exportTargetDocx(documentId)
        : deliveryExportController.exportLocalization(documentId);
    },
    exportXliff12: deliveryExportController.exportXliff12,
    exportXliff22: deliveryExportController.exportXliff22,
    exportProjectReport: reportExportController.exportProjectReport,
    exportQualityPassport: reportExportController.exportQualityPassport,
    exportAnonymizedReport: reportExportController.exportAnonymizedReport,
    exportTmx: projectResourceTransferController.exportTmx,
    exportTbx: projectResourceTransferController.exportTbx,
    exportBackup: projectExportController.exportBrowserBackup,
    onValidationDismiss: () => {
      state.lastValidationReport = null;
    },
    scheduleFrame: requestAnimationFrame,
    onError: (error, context) => {
      console.warn(`Import/export action failed (${context?.phase || "unknown"}).`, error);
      applicationSaveStatusController.set(
        error?.message || uiLocalizationService.source("Import or export action failed."),
        "dirty"
      );
    }
  });
  importExportController?.mount?.();
  const resourceCatalogService = appRuntime.featureFactories.createResourceCatalogService({
    getState: () => resourcesController?.getState?.() || { tmEntries: [], terms: [], resources: [] }
  });
  const projectResourceSelectionController = appRuntime.featureFactories.createProjectResourceSelectionController({
    elements: {
      dialog: els.projectDialog,
      resourceDialog: els.resourceSettingsDialog,
      resourceForm: els.resourceSettingsForm,
      projectNameInput: els.projectNameInput,
      sourceLanguageInput: els.sourceLangInput,
      targetLanguageInput: els.targetLangInput,
      tmResourceList: els.projectTmResourceList,
      tbResourceList: els.projectTbResourceList,
      newTmNameInput: els.newTmNameInput,
      newTermBaseNameInput: els.newTermBaseNameInput,
      openButton: els.optionalResourceSettingsBtn,
      summary: els.projectResourceSummary,
      defaultNotice: els.projectResourceDefaultNotice,
      pairLabel: els.resourceSettingsPair,
      searchInput: els.resourceSettingsSearchInput,
      tmTab: els.resourceSettingsTmTab,
      tbTab: els.resourceSettingsTbTab,
      tmPanel: els.resourceSettingsTmPanel,
      tbPanel: els.resourceSettingsTbPanel,
      message: els.resourceSettingsMessage,
      addTmButton: els.addNewTmBtn,
      addTbButton: els.addNewTermBaseBtn,
      recommendedButton: els.recommendedResourceSettingsBtn,
      cancelButton: els.cancelResourceSettingsBtn
    },
    getProject: () => editorSessionStore.getProject(),
    getMode: () => projectDialogController?.getMode?.() || null,
    normalizeLanguageValue: languageInputService.normalizeInput,
    normalizeLanguageInput: languageInputService.normalizeElement,
    projectResources: {
      tmNames: projectResourceContextService.tmNames,
      termBaseNames: projectResourceContextService.termBaseNames,
      mainTmName: projectResourceContextService.mainTm,
      links: projectResourceContextService.links
    },
    catalog: resourceCatalogService,
    localization: uiLocalizationService,
    presentation: {
      replaceSafeHtml,
      escapeHtml: applicationTextSafetyService.escapeHtml,
      displaySafeHtml: applicationTextSafetyService.displaySafeHtml,
      languagePairDisplay: languageInputService.pairDisplay
    },
    names: { unique: projectNameService.unique, clean: projectNameService.clean },
    makeId,
    dialogLifecycle: dialogLifecycleController,
    resumeProject: () =>
      projectDialogController?.open?.(projectDialogController.getMode(), {
        resume: true,
        returnTarget: els.optionalResourceSettingsBtn
      }),
    onError: (error) =>
      applicationSaveStatusController.set(error?.message || "Resource settings could not be opened.", "dirty")
  });
  const projectLanguagePairShortcutsController =
    appRuntime.featureFactories.createProjectLanguagePairShortcutsController({
      root: els.frequentLanguagePairs,
      getProjects: () => editorSessionStore.getProjects(),
      getCurrentValues: projectResourceSelectionController.values,
      normalizeLanguage: languageInputService.normalizeInput,
      defaultPairs: DEFAULT_LANGUAGE_PAIRS,
      languagePairDisplay: languageInputService.pairDisplay,
      escapeHtml: applicationTextSafetyService.escapeHtml,
      replaceSafeHtml
    });
  const projectDialogSaveController = appRuntime.featureFactories.createProjectDialogSaveController({
    form: {
      hasValidityCheck: () => Boolean(els.projectForm?.checkValidity),
      checkValidity: () => els.projectForm.checkValidity(),
      reportValidity: () => els.projectForm.reportValidity?.(),
      name: () => els.projectNameInput.value,
      creator: () => els.projectCreatorInput?.value || "",
      domain: () => els.projectDomainInput.value,
      saveToFolder: () => Boolean(els.saveProjectToFolderInput?.checked),
      setSaveToFolder: (value) => {
        els.saveProjectToFolderInput.checked = value;
      },
      reset: () => els.projectForm.reset(),
      clearNewTmName: () => {
        els.newTmNameInput.value = "";
      },
      clearNewTermBaseName: () => {
        els.newTermBaseNameInput.value = "";
      },
      close: () => els.projectDialog.close()
    },
    mode: { get: () => projectDialogController?.getMode?.() || null },
    resources: {
      collect: projectResourceSelectionController.collect,
      mainTmName: projectResourceContextService.mainTm,
      tmNames: projectResourceContextService.tmNames,
      termBaseNames: projectResourceContextService.termBaseNames
    },
    session: editorSessionStore,
    projects: {
      update: updateProject,
      create: createProject,
      load: projectCollectionLoadController.load,
      open: projectOpenController.open
    },
    creator: { remember: projectNameService.rememberCreator },
    language: {
      setSource: (value) => languageInputService.setInput(els.sourceLangInput, value),
      setTarget: (value) => languageInputService.setInput(els.targetLangInput, value)
    },
    refresh: {
      terms: projectTermRefreshController.refresh,
      summaries: projectSummaryController.refresh,
      editorContext: editorContextController.refresh
    },
    presentation: {
      renderAll: applicationAggregatePresentationController.render,
      renderStorageStatus: workspaceRecoveryPresentationService.renderProjectStorage
    },
    activity: {
      logProject: projectActivityController.log,
      record: recordActivityEvent
    },
    workspace: {
      isSupported: () => Boolean(workspaceStorage?.isSupported()),
      isConnected: () => Boolean(state.workspaceStatus?.connected),
      chooseFolder: workspacePackageSaveController.chooseFolder,
      markDirty: workspaceDirtyStateController.mark,
      maybeSaveFromSettings: workspacePackageSaveController.maybeSaveFromSettings
    },
    status: { set: applicationSaveStatusController.set },
    test: {
      shouldFailSettingsActivity: () =>
        Boolean(LOOPCAT_TEST_BUILD && els.projectForm[PROJECT_SETTINGS_ACTIVITY_FAILURE_TEST_FLAG]),
      shouldFailCreationActivity: () =>
        Boolean(LOOPCAT_TEST_BUILD && els.projectForm[CREATE_PROJECT_ACTIVITY_FAILURE_TEST_FLAG])
    },
    logger: console
  });
  const projectDialogController = appRuntime.featureFactories.createProjectDialogController({
    dialogLifecycle: dialogLifecycleController,
    elements: {
      dialog: els.projectDialog,
      form: els.projectForm,
      title: els.projectDialogTitle,
      saveButton: els.saveProjectBtn,
      cancelButton: els.cancelProjectBtn,
      nameInput: els.projectNameInput,
      creatorInput: els.projectCreatorInput,
      domainInput: els.projectDomainInput,
      sourceLanguageInput: els.sourceLangInput,
      targetLanguageInput: els.targetLangInput,
      advancedOptions: els.projectAdvancedOptions,
      saveToFolderInput: els.saveProjectToFolderInput,
      chooseWorkspaceButton: els.projectChooseWorkspaceBtn,
      storageStatus: els.projectStorageStatus,
      tmResourceList: els.projectTmResourceList,
      tbResourceList: els.projectTbResourceList,
      newTmNameInput: els.newTmNameInput,
      newTermBaseNameInput: els.newTermBaseNameInput,
      frequentPairs: els.frequentLanguagePairs,
      aiSettingsForm: els.aiSettingsForm,
      aiOptions: els.projectAiOptions,
      aiPresetSelect: els.localAiPresetSelect
    },
    openers: [
      { element: els.newProjectBtn, mode: "create" },
      { element: els.projectSettingsBtn, mode: "edit" },
      { element: els.editorProjectSettingsBtn, mode: "edit" }
    ],
    getProject: () => editorSessionStore.getProject(),
    refreshResources: resourceCatalogRefreshController.refresh,
    suggestedCreatorName: projectNameService.suggestedCreator,
    cleanCreatorName: projectNameService.cleanCreator,
    setLanguageValue: languageInputService.setInput,
    normalizeLanguageValue: languageInputService.normalizeElement,
    renderStorageStatus: workspaceRecoveryPresentationService.renderProjectStorage,
    prepareResourcePlan: projectResourceSelectionController.prepare,
    renderResourcePickers: projectResourceSelectionController.render,
    renderFrequentPairs: projectLanguagePairShortcutsController.render,
    save: projectDialogSaveController.save,
    chooseWorkspace: workspacePackageSaveController.chooseFolder,
    workspaceSupported: () => Boolean(workspaceStorage?.isSupported()),
    getActiveElement: () => document.activeElement,
    translate: uiLocalizationService.source,
    scheduleFrame: requestAnimationFrame,
    onError: (error) =>
      applicationSaveStatusController.setPersistence(
        `Project dialog could not be opened: ${error?.message || "Local storage is unavailable. Close LoopCAT completely and try again."}`,
        "dirty"
      )
  });
  projectDialogController.mount();
  projectResourceSelectionController.mount();
  const tmPretranslationDialogController = appRuntime?.featureFactories?.createTmPretranslationDialogController?.({
    dialogLifecycle: dialogLifecycleController,
    preview: previewPretranslationScope,
    elements: {
      dialog: els.tmPretranslateDialog,
      scopeSelect: document.querySelector("#tmPretranslateScope"),
      scopeCount: document.querySelector("#tmPretranslateScopeCount"),
      thresholdInput: els.tmPretranslateThresholdInput
    },
    defaultThreshold: 85,
    scheduleFrame: requestAnimationFrame,
    onError: (error) =>
      applicationSaveStatusController.set(error?.message || "TM pretranslation settings could not be opened.", "dirty")
  });
  const opusCatHelpController = appRuntime?.featureFactories?.createOpusCatHelpController?.({
    dialogLifecycle: dialogLifecycleController,
    elements: {
      dialog: els.opusCatHelpDialog,
      opener: els.localAiOpusCatHelpBtn,
      closer: els.closeOpusCatHelpBtn,
      retryButton: els.retryOpusCatConnectionBtn
    },
    retryConnection: aiProviderAdministrationOperationsController.testConnection,
    onError: (error) =>
      applicationSaveStatusController.set(
        error?.message || "OPUS-CAT connection help could not complete the action.",
        "dirty"
      )
  });
  opusCatHelpController?.mount?.();
  const resourceLibraryImportController = appRuntime.featureFactories.createResourceLibraryImportController({
    transfer: createResourceTransferService({ ...compatibilityModules }),
    decodingOptions: textEncodingInputService.decodingOptions,
    forms: {
      tmName: () => els.tmResourceNameInput.value,
      tbName: () => els.tbResourceNameInput.value,
      tmSourceLanguageInput: els.tmResourceSourceLangInput,
      tmTargetLanguageInput: els.tmResourceTargetLangInput,
      tmNameInput: els.tmResourceNameInput,
      createTmButton: els.createTmResourceBtn,
      tbSourceLanguageInput: els.tbResourceSourceLangInput,
      tbTargetLanguageInput: els.tbResourceTargetLangInput,
      tbNameInput: els.tbResourceNameInput,
      createTbButton: els.createTbResourceBtn,
      normalizeLanguageInput: languageInputService.normalizeElement
    },
    files: {
      assertSize: (file, label) => fileImportService.assertSize(file, label, MAX_RESOURCE_IMPORT_BYTES),
      readText: fileImportService.readText,
      reportProgress: applicationImportProgressController.reportProgress,
      progressDetail: fileImportService.progressDetail,
      yieldToUi: applicationImportProgressController.yieldToUi
    },
    parsers: {
      parseTmx: parseTmxAsync,
      parseTbx: parseTbxAsync,
      parseTermList,
      parseTermWorkbook
    },
    repositories: {
      importTmEntries,
      importTerms,
      createResource: async (input) => {
        const existing = (await listResources({ type: input.type, includeArchived: false })).find(
          (resource) =>
            resource.name === input.name &&
            resource.sourceLang === input.sourceLang &&
            resource.targetLang === input.targetLang
        );
        return existing || createResource(input);
      }
    },
    resources: {
      markProjectsUsingDirty: workspaceDirtyStateController.markProjectsUsingResource,
      open: (...args) => resourcesController?.openResource?.(...args),
      refresh: resourceCatalogRefreshController.refresh,
      refreshProjectTerms: projectTermRefreshController.refresh
    },
    alert: uiLocalizationService.alert,
    status: { set: applicationSaveStatusController.set }
  });
  async function loadResourceEntries(type, key, page = { after: null, limit: Infinity }) {
    const resource = (await storageApi.get("resources", key)) || resourceCatalogService.labelFromKey(key);
    return storageApi.resourceEntries(type, resource, page);
  }
  const resourceLibraryExportController = appRuntime.featureFactories.createResourceLibraryExportController({
    resources: {
      labelFromKey: (key) =>
        resourcesController?.getState?.().resources.find((resource) => resource.id === key) ||
        resourceCatalogService.labelFromKey(key),
      items: async (type, key) => (await loadResourceEntries(type, key)).rows
    },
    builders: { buildTmx, buildTbx },
    fileSafeName: applicationTextSafetyService.fileSafeName,
    download: applicationDownloadController.download,
    status: { set: applicationSaveStatusController.set }
  });
  const resourceMutationController = appRuntime.featureFactories.createResourceMutationController({
    session: { getProjectId: () => editorSessionStore.getProject()?.id || null },
    repositories: { updateTmEntry, updateTerm },
    resources: {
      markProjectsUsingDirty: workspaceDirtyStateController.markProjectsUsingResource,
      refresh: resourceCatalogRefreshController.refresh,
      refreshProjectTerms: projectTermRefreshController.refresh,
      labelFromKey: (key) =>
        resourcesController?.getState?.().resources.find((resource) => resource.id === key) ||
        resourceCatalogService.labelFromKey(key),
      items: async (type, key) => (await loadResourceEntries(type, key)).rows
    },
    commands: {
      execute: (...args) => appRuntime.commands.bus.execute(...args),
      createDeleteEntry: appRuntime.commands.createDeleteResourceEntryCommand,
      createDeleteResource: appRuntime.commands.createDeleteResourceCommand,
      setProjectId: (projectId) => {
        state.commandProjectId = projectId;
      }
    },
    trash: {
      entryFromCommandResult: applicationCommandHistoryController.entryFromCommandResult,
      synchronize: applicationCommandHistoryController.synchronize
    },
    presentation: { renderUndo: applicationCommandHistoryController.render },
    status: { set: applicationSaveStatusController.set },
    testHooks: {
      beforeSaveTm: (entry) => {
        if (LOOPCAT_TEST_BUILD && entry[RESOURCE_TM_SAVE_FAILURE_TEST_FLAG]) {
          throw new Error("Simulated TM resource save failure");
        }
      },
      beforeSaveTerm: (term) => {
        if (LOOPCAT_TEST_BUILD && term[RESOURCE_TERM_SAVE_FAILURE_TEST_FLAG]) {
          throw new Error("Simulated term resource save failure");
        }
      },
      beforeDeleteTm: (entry) => {
        if (LOOPCAT_TEST_BUILD && entry[RESOURCE_TM_DELETE_FAILURE_TEST_FLAG]) {
          throw new Error("Simulated TM resource delete failure");
        }
      },
      beforeDeleteTerm: (term) => {
        if (LOOPCAT_TEST_BUILD && term[RESOURCE_TERM_DELETE_FAILURE_TEST_FLAG]) {
          throw new Error("Simulated term resource delete failure");
        }
      },
      beforeDeleteResource: (type, key) => {
        if (LOOPCAT_TEST_BUILD && RESOURCE_BULK_DELETE_FAILURE_TEST_KEYS.has(`${type}:${key}`)) {
          throw new Error(`Simulated ${type === "tm" ? "TM" : "termbase"} resource delete failure`);
        }
      }
    },
    logger: console
  });
  const resourcesPresentationService = appRuntime?.featureFactories?.createResourcesPresentationService?.({
    elements: {
      tmDashboard: els.tmResourceDashboard,
      tbDashboard: els.tbResourceDashboard,
      tmDetail: els.tmResourceDetail,
      tbDetail: els.tbResourceDetail
    },
    document,
    summarizeResources: resourceCatalogService.summarize,
    labelFromKey: resourceCatalogService.labelFromKey,
    items: (type, key) => resourcesController?.getItems?.(type, key) || [],
    localization: uiLocalizationService,
    languagePairDisplay: languageInputService.pairDisplay,
    formatDate: applicationDateTimeService.date,
    displaySafeHtml: applicationTextSafetyService.displaySafeHtml,
    displaySafeText: applicationTextSafetyService.displaySafeText,
    escapeHtml: applicationTextSafetyService.escapeHtml,
    replaceSafeHtml
  });
  const resourceUi = createResourceUi(document, compatibilityModules.i18n);
  const resourceLibraryWorkspace = createResourceLibraryController({
    document,
    root: document.getElementById("resourcesView"),
    storage: storageApi,
    project: compatibilityModules.project,
    platform: appRuntime.platform,
    transfer: createResourceTransferService({ ...compatibilityModules }),
    i18n: compatibilityModules.i18n,
    refresh: () => resourceCatalogRefreshController.refresh(),
    normalizeLanguage: languageInputService.normalizeElement,
    reportError: (error) => applicationSaveStatusController.set(error.message || "Resource action failed.", "dirty")
  });
  const resourcesController = appRuntime?.featureFactories?.createResourcesController?.({
    openEditor: (descriptor) => appRuntime.platform.openResourceEditor(descriptor),
    loadPage: loadResourceEntries,
    elements: {
      viewButton: els.resourcesViewBtn,
      tmTab: els.tmResourceTab,
      tbTab: els.tbResourceTab,
      tmPanel: els.tmResourcesPanel,
      tbPanel: els.tbResourcesPanel,
      tmDashboard: els.tmResourceDashboard,
      tbDashboard: els.tbResourceDashboard,
      tmDetail: els.tmResourceDetail,
      tbDetail: els.tbResourceDetail,
      tmSourceLanguageInput: els.tmResourceSourceLangInput,
      tmTargetLanguageInput: els.tmResourceTargetLangInput,
      tbSourceLanguageInput: els.tbResourceSourceLangInput,
      tbTargetLanguageInput: els.tbResourceTargetLangInput,
      tmImportInput: els.resourceTmxImportInput,
      tbImportInput: els.resourceTbxImportInput,
      termListImportInput: els.resourceTermListImportInput
    },
    navigate: () => applicationViewController.show("resources"),
    render: resourceLibraryWorkspace.render,
    keyForItem: (item, type) =>
      item.resourceId || resourceCatalogService.key(item, type === "tm" ? "tmName" : "termBaseName"),
    normalizeLanguageInput: languageInputService.normalizeElement,
    runImportTask: fileImportService.runTask,
    importTm: resourceLibraryImportController.importTmx,
    importTb: resourceLibraryImportController.importTbx,
    importTermList: resourceLibraryImportController.importTermList,
    createResource: async (type, values) => {
      const resource = await createResource({
        ...values,
        type: type === "tm" ? "tm" : "termbase",
        languages: [values.sourceLang, values.targetLang]
      });
      await resourceCatalogRefreshController.refresh();
      resourcesController?.openResource?.(type, resource.id);
      applicationSaveStatusController.set(`${type === "tm" ? "Translation memory" : "Termbase"} created`, "saved");
      return resource;
    },
    renameResource: async (type, resourceId) => {
      const current = (resourcesController?.getState?.().resources || []).find(
        (resource) => resource.id === resourceId
      );
      const name = await new Promise((resolve) => {
        const input = resourceUi.node("input", {
          value: current?.name || "",
          "aria-label": resourceUi.t("Resource name")
        });
        let value = null;
        const view = resourceUi.dialog("Rename resource", resourceUi.field("Resource name", input), [
          resourceUi.button("Cancel", () => view.close()),
          resourceUi.button(
            "Rename",
            () => {
              if (input.value.trim()) {
                value = input.value.trim();
                view.close();
              }
            },
            { className: "primary" }
          )
        ]);
        view.addEventListener("close", () => resolve(value), { once: true });
      });
      if (!String(name || "").trim()) return current;
      const renamed = await renameResource(resourceId, name);
      await resourceCatalogRefreshController.refresh();
      return renamed;
    },
    duplicateResource: async (_type, resourceId) => {
      const duplicated = await duplicateResource(resourceId);
      await resourceCatalogRefreshController.refresh();
      applicationSaveStatusController.set(`Created ${duplicated.name}`, "saved");
      return duplicated;
    },
    setResourceArchived: async (_type, resourceId, archived) => {
      const updated = await setResourceArchived(resourceId, archived);
      await resourceCatalogRefreshController.refresh();
      applicationSaveStatusController.set(`${updated.name} ${archived ? "archived" : "restored"}`, "saved");
      return updated;
    },
    addEntry: async (type, resourceId) => {
      const resource = (resourcesController?.getState?.().resources || []).find(
        (candidate) => candidate.id === resourceId
      );
      if (!resource) throw new Error("Resource not found.");
      const source = window.prompt(type === "tm" ? "Source segment" : "Source term", "");
      if (!String(source || "").trim()) return null;
      const target = window.prompt(type === "tm" ? "Target segment" : "Target term", "");
      if (!String(target || "").trim()) return null;
      const record =
        type === "tm"
          ? await saveTmEntry({
              source,
              target,
              sourceLang: resource.sourceLang,
              targetLang: resource.targetLang,
              tmName: resource.name,
              resourceId: resource.id,
              isSeeded: true
            })
          : await saveTerm({
              sourceTerm: source,
              targetTerm: target,
              sourceLang: resource.sourceLang,
              targetLang: resource.targetLang,
              termBaseName: resource.name,
              resourceId: resource.id
            });
      await resourceCatalogRefreshController.refresh();
      applicationSaveStatusController.set(type === "tm" ? "TM entry added" : "Term added", "saved");
      return record;
    },
    deleteResource: resourceMutationController.deleteResource,
    exportResource: resourceLibraryExportController.exportResource,
    saveTmEntry: resourceMutationController.saveTmEntry,
    deleteTmEntry: resourceMutationController.deleteTmEntry,
    saveTerm: resourceMutationController.saveTerm,
    deleteTerm: resourceMutationController.deleteTerm,
    scheduleFrame: requestAnimationFrame,
    onError: (error) => applicationSaveStatusController.set(error?.message || "Resource action failed.", "dirty")
  });
  resourcesController?.mount?.();
  resourcesController?.selectType?.(resourceLibraryWorkspace.getPreferredType(), { render: false });
  qualityReviewController = appRuntime?.featureFactories?.createQualityReviewController?.({
    elements: {
      reviewForm: els.reviewForm,
      reviewStateSelect: els.reviewStateSelect,
      reviewSaveError: els.reviewSaveError,
      reviewNoteDetails: els.reviewNoteDetails,
      reviewNoteInput: els.reviewNoteInput,
      reviewCommentInput: els.reviewCommentInput,
      reviewCommentsList: els.reviewCommentsList,
      qualityForm: els.qualityForm,
      qualityStandardSelect: els.qualityStandardSelect,
      qualityReviewDepthSelect: els.qualityReviewDepthSelect,
      qualityRiskToleranceSelect: els.qualityRiskToleranceSelect,
      qualityTerminologyStrictnessSelect: els.qualityTerminologyStrictnessSelect,
      qualityAiDisclosureSelect: els.qualityAiDisclosureSelect,
      qualityAudienceInput: els.qualityAudienceInput,
      qualityToneInput: els.qualityToneInput,
      qualitySummary: els.qualitySummary,
      qualityActiveEvidence: els.qualityActiveEvidence,
      qualityDecisionForm: els.qualityDecisionForm,
      qualityIssueCategorySelect: els.qualityIssueCategorySelect,
      qualityIssueSeveritySelect: els.qualityIssueSeveritySelect,
      qualityDecisionNoteInput: els.qualityDecisionNoteInput,
      saveQualityDecisionBtn: els.saveQualityDecisionBtn,
      refreshQualityRiskBtn: els.refreshQualityRiskBtn,
      nextQualityRiskBtn: els.nextQualityRiskBtn,
      exportQualityPassportBtn: els.exportQualityPassportBtn,
      qualityRiskList: els.qualityRiskList
    },
    defaultProfile: defaultQualityProfile,
    source: uiLocalizationService.source,
    label: uiLocalizationService.label,
    profileLabel: qualityPresentationService.profile,
    categoryLabel: qualityPresentationService.category,
    riskLevelLabel: qualityPresentationService.riskLevel,
    formatDate: applicationDateTimeService.date,
    saveReview: (values) => reviewMetadataController.save(values),
    saveProfile: (values) => qualityProfileController.save(values),
    saveDecision: (values) => qualityDecisionController.save(values),
    refreshRisks: qualityWorkbenchController.refresh,
    nextRisk: qualityWorkbenchController.nextRisk,
    exportPassport: reportExportController.exportQualityPassport,
    openRisk: qualityWorkbenchController.openRisk,
    scheduleFrame: requestAnimationFrame,
    onError: (error) =>
      applicationSaveStatusController.set(error?.message || "Quality or review action failed.", "dirty")
  });
  qualityReviewController?.mount?.();
  const qualityProfileController = appRuntime.featureFactories.createQualityProfileController({
    editorSessionStore,
    profile: {
      normalize: defaultQualityProfile,
      buildRiskQueue: qualityWorkbenchController.buildQueue
    },
    persistence: {
      saveProject: updateProject,
      refreshSummaries: projectSummaryController.refresh
    },
    activity: {
      log: (qualityProfile) =>
        projectActivityController.logOptional(
          "quality-profile",
          "Quality profile saved",
          {
            standard: qualityProfile.standard,
            reviewDepth: qualityProfile.reviewDepth,
            riskTolerance: qualityProfile.riskTolerance,
            terminologyStrictness: qualityProfile.terminologyStrictness,
            aiDisclosure: qualityProfile.aiDisclosure
          },
          "Quality profile save"
        )
    },
    presentation: { renderWorkbench: qualityWorkbenchController.render },
    workspace: { markDirty: workspaceDirtyStateController.mark },
    status: { set: applicationSaveStatusController.set }
  });
  const reviewMetadataController = appRuntime.featureFactories.createReviewMetadataController({
    editorSessionStore,
    selection: { getActiveIndex: () => applicationStore.getState().navigation.activeIndex },
    mutation: {
      touch: segmentTargetStateService.touch,
      restore: (segment, snapshot) => {
        Reflect.ownKeys(segment).forEach((key) => delete segment[key]);
        Object.assign(segment, snapshot);
      },
      prepareHistory: segmentTargetStateService.prepareHistory
    },
    persistence: {
      clearPending: commandPersistence.clear,
      save: saveSegment,
      saveReviewAtomic: (segment) =>
        segment.assignmentProvenance
          ? commandPersistence.run([segment], () =>
              compatibilityModules.tm.reviewSegmentWithMainTm(editorSessionStore.getProject(), segment)
            )
          : saveSegment(segment)
    },
    activity: {
      log: (segment) =>
        projectActivityController.log("review", "Review metadata saved", {
          segmentId: segment.id,
          reviewState: segment.reviewState
        })
    },
    presentation: {
      renderProgress: segmentProgressPresentationService.render,
      renderReview: (options = {}) =>
        qualityReviewController?.renderReview?.({
          segment: applicationActiveSegmentService.get(),
          force: Boolean(options.force)
        }),
      updateRow: segmentRowPresentationService.update,
      renderHistory: revisionHistoryPresentationService.render,
      showError: (segmentId, failed) => {
        if (qualityReviewController?.getState().segmentId === segmentId) els.reviewSaveError.hidden = !failed;
      }
    },
    workspace: { markDirty: workspaceDirtyStateController.mark },
    status: { set: applicationSaveStatusController.set },
    ids: {
      comment: () => `comment-${crypto.randomUUID ? crypto.randomUUID() : Date.now()}`
    },
    testHooks: {
      beforeSave: (segment) => {
        if (LOOPCAT_TEST_BUILD && segment[REVIEW_METADATA_SAVE_FAILURE_TEST_FLAG]) {
          throw new Error("Simulated review metadata save failure");
        }
      }
    },
    logger: console
  });
  const qualityDecisionController = appRuntime.featureFactories.createQualityDecisionController({
    editorSessionStore,
    selection: { getActiveIndex: () => applicationStore.getState().navigation.activeIndex },
    mutation: {
      touch: segmentTargetStateService.touch,
      restore: (segment, snapshot) => {
        Reflect.ownKeys(segment).forEach((key) => delete segment[key]);
        Object.assign(segment, snapshot);
      },
      prepareHistory: segmentTargetStateService.prepareHistory
    },
    persistence: {
      clearPending: commandPersistence.clear,
      save: saveSegment
    },
    risk: { buildQueue: qualityWorkbenchController.buildQueue },
    activity: {
      log: (segment, _project, { category, severity }) =>
        projectActivityController.logOptional(
          "quality-decision",
          "Quality decision saved",
          { segmentId: segment.id, category, severity },
          "Quality decision save"
        )
    },
    presentation: {
      clearNote: () => qualityReviewController?.clearDecisionNote?.(),
      renderReview: (options = {}) =>
        qualityReviewController?.renderReview?.({
          segment: applicationActiveSegmentService.get(),
          force: Boolean(options.force)
        }),
      renderWorkbench: qualityWorkbenchController.render,
      updateRow: segmentRowPresentationService.update
    },
    workspace: { markDirty: workspaceDirtyStateController.mark },
    status: { set: applicationSaveStatusController.set },
    labels: {
      category: qualityPresentationService.category,
      severity: qualityPresentationService.decisionSeverity
    },
    ids: { comment: () => makeId("comment") }
  });
  const reviewStateController = appRuntime.featureFactories.createReviewStateController({
    editorSessionStore,
    commands: {
      bus: appRuntime.commands.bus,
      create: appRuntime.commands.createChangeReviewStateCommand,
      changed: applicationCommandHistoryController.render
    },
    selection: { getActiveIndex: () => applicationStore.getState().navigation.activeIndex },
    mutation: {
      toggle: (segment, reviewState) => {
        segment.reviewState = segment.reviewState === reviewState ? "" : reviewState;
      },
      touch: segmentTargetStateService.touch,
      restore: (segment, snapshot) => {
        Reflect.ownKeys(segment).forEach((key) => delete segment[key]);
        Object.assign(segment, snapshot);
      },
      prepareHistory: segmentTargetStateService.prepareHistory
    },
    persistence: {
      clearPending: commandPersistence.clear,
      save: saveSegment,
      saveReviewAtomic: (segment) =>
        segment.assignmentProvenance
          ? commandPersistence.run([segment], () =>
              compatibilityModules.tm.reviewSegmentWithMainTm(editorSessionStore.getProject(), segment)
            )
          : saveSegment(segment)
    },
    restoration: {
      restoreCommand: (segmentId, snapshot, options) =>
        segmentCommandRestorationController.restoreSnapshot(segmentId, snapshot, options)
    },
    activity: {
      log: (segment, _project, summary) =>
        projectActivityController.log("review", summary, {
          segmentId: segment.id,
          reviewState: segment.reviewState
        })
    },
    presentation: {
      renderProgress: segmentProgressPresentationService.render,
      syncState: (reviewState) => qualityReviewController?.syncReviewState?.(reviewState),
      renderReview: () =>
        qualityReviewController?.renderReview?.({ segment: applicationActiveSegmentService.get(), force: false }),
      updateRow: segmentRowPresentationService.update,
      renderHistory: revisionHistoryPresentationService.render
    },
    workspace: { markDirty: workspaceDirtyStateController.mark },
    status: { set: applicationSaveStatusController.set },
    describeState: (reviewState) => applicationTextSafetyService.stableLower(segmentLabelService.review(reviewState)),
    testHooks: {
      beforeSave: (segment) => {
        if (LOOPCAT_TEST_BUILD && segment[REVIEW_STATE_SAVE_FAILURE_TEST_FLAG]) {
          throw new Error("Simulated review state save failure");
        }
      }
    },
    logger: console
  });
  dialogLifecycleController?.mount?.();

  applicationCommandCatalogService = appRuntime.featureFactories.createApplicationCommandCatalogService({
    command: { getProjectId: () => state.commandProjectId },
    history: {
      canUndo: (projectId) => appRuntime?.commands?.bus?.canUndo?.(projectId),
      canRedo: (projectId) => appRuntime?.commands?.bus?.canRedo?.(projectId)
    },
    trash: { isAvailable: () => Boolean(appRuntime?.trashRepository) },
    session: {
      getProject: editorSessionStore.getProject,
      getSegments: editorSessionStore.getSegments
    },
    application: { getState: applicationStore.getState },
    selection: { getActiveSegment: applicationActiveSegmentService.get },
    ai: { getState: () => state.localAi },
    features: {
      fileAction: (action) =>
        window.dispatchEvent(new window.CustomEvent("loopcat:file-action", { detail: { action } })),
      statistics: () => window.dispatchEvent(new window.CustomEvent("loopcat:statistics")),
      history: applicationCommandHistoryController,
      trash: applicationTrashController,
      confirmation: segmentConfirmationController,
      navigation: segmentNavigationController,
      focus: focusModeController,
      targetProducer: targetProducerController,
      structural: structuralSegmentController,
      tm: segmentTmSaveController,
      projectDialog: projectDialogController.open,
      qa: projectQaController,
      reports: reportExportController,
      quality: qualityWorkbenchController,
      concordance: concordanceController,
      quickInsert: quickInsertController,
      search: { focus: focusSegmentSearch },
      replacement: targetReplacementController,
      review: { openComment: openReviewComment },
      filterPreset: { apply: (preset) => filterPresetController?.applyPreset?.(preset) },
      aiPretranslation: aiPretranslationController,
      aiReview: aiReviewController,
      aiTagRepair: aiTagRepairController,
      aiDraftEditing: aiDraftEditingController,
      aiAlternatives: aiAlternativesController,
      aiTerminologyApplication: aiTerminologyApplicationController,
      aiTerminologyExtraction: aiTerminologyExtractionController,
      aiProjectBrief: aiProjectBriefController,
      aiOpenAiSuggestion: aiOpenAiSuggestionController
    }
  });

  /* LOOPCAT_TEST_WORKFLOW_DRIVER */

  const reliabilityControls = createReliabilityControls({
    window,
    document,
    translate: uiLocalizationService.source,
    locale: uiLocalizationService.locale,
    storage: storageApi,
    saveState: appRuntime.status.save,
    session: editorSessionStore,
    autosave: autosaveService,
    status: applicationSaveStatusController,
    render: applicationAggregatePresentationController.render,
    reopen: projectOpenController.open,
    exports: {
      download: applicationDownloadController.download,
      project: projectExportController.exportProjectPackage,
      backup: projectExportController.exportBrowserBackup,
      restore: projectImportRestoreController.restoreBackupData
    },
    workspace: {
      connected: () => Boolean(state.workspaceStatus?.connected),
      backup: workspaceBackupExportController.exportBackup
    }
  });
  const toolbarSlots = createWorkspaceToolbarController({
    document,
    translate: uiLocalizationService.source,
    getProject: () => editorSessionStore.getProject()
  });
  const productivityHost = {
    session: editorSessionStore,
    document,
    window,
    apply: applyProductivityBatch,
    translate: uiLocalizationService.source,
    status: applicationSaveStatusController.set,
    qa: projectQaController.run,
    message: qaResultsController.message,
    flush: autosaveService.flush,
    download: applicationDownloadController.download,
    selection: () => fileManagementController.selectedFileIds(),
    documents: projectDocumentCatalogService.list,
    prepare: deliveryExportController.prepareNative,
    recover(file) {
      const result = recoveryFile(
        editorSessionStore.getProject(),
        editorSessionStore.getSegments(),
        file.id,
        "Batch delivery failed",
        false
      );
      if (!result) throw Error("No translations to recover.");
      return applicationDownloadController.download(
        applicationTextSafetyService.fileSafeName(file.name) + ".recovery.json",
        result.content,
        "application/json"
      );
    },
    async saveProject(p) {
      if (p.id !== editorSessionStore.getProject()?.id) throw Error("Project changed.");
      const updated = await updateProject(p);
      if (p.id === editorSessionStore.getProject()?.id) editorSessionStore.replaceProject(updated);
      workspaceDirtyStateController.mark(p.id);
      return updated;
    },
    scopeRows(scope) {
      const all = editorSessionStore.getSegments();
      if (scope === "project") return all;
      if (scope === "file") return projectDocumentCatalogService.currentSegments();
      if (scope === "visible") return segmentFilterService.visibleIndexes().map((i) => all[i]);
      return all.filter((s) => segmentSelection.has(s.id));
    },
    filters: () => ({ ...editorFilterStore.getState() }),
    applyFilters(filters) {
      const {
        query = "",
        status = "all",
        scope = "both",
        regex = false,
        caseSensitive = false,
        reviewState = "",
        aiState = ""
      } = filters || {};
      editorFilterStore.update({ query, status, scope, regex, caseSensitive, reviewState, aiState });
      els.segmentSearchInput.value = query;
      els.segmentStatusFilter.value = status;
      els.segmentSearchScope.value = scope;
      els.segmentRegexInput.checked = regex;
      els.segmentCaseInput.checked = caseSensitive;
      els.reviewStateFilter.value = reviewState;
      els.aiSegmentFilter.value = aiState;
      segmentFilterService.invalidate();
      segmentGridPresentationController.render();
    },
    async open(id) {
      const i = editorSessionStore.getSegments().findIndex((s) => s.id === id);
      if (i < 0) throw Error("Segment no longer available.");
      productivityHost.applyFilters({});
      await projectDocumentOpenController.open(editorSessionStore.getSegments()[i].documentId);
      await segmentNavigationController.select(i);
      targetEditController.focusActive();
    }
  };
  productivityTools = createProductivityTools(productivityHost);
  installDelivery(productivityHost, productivityTools.ui);
  installClientTools(
    {
      ...productivityHost,
      localStorage,
      createProject,
      buildTmx,
      listResources: () => storageApi.readResourceSummaries?.() || storageApi.getAll("resources"),
      transfer: createResourceTransferService({ ...compatibilityModules }),
      async openCreatedProject(id) {
        await projectCollectionLoadController.load(false);
        await projectOpenController.open(id);
      },
      async parse(file, sourceLang, targetLang) {
        fileImportService.assertSize(file, "Project file", MAX_PROJECT_IMPORT_BYTES);
        const ext = file.name.split(".").at(-1).toLowerCase();
        const result =
          ext === "docx"
            ? await extractDocxSegments(file)
            : XLIFF_DOCUMENT_TYPES.has(ext)
              ? await parseXliffFile(file, { sourceLang, targetLang })
              : await parseLocalizationFile(file, { encoding: "auto", sourceLang, targetLang });
        return result.segments;
      }
    },
    productivityTools.ui
  );
  installProductivityReview({
    document,
    session: editorSessionStore,
    translate: uiLocalizationService.source,
    status: applicationSaveStatusController.set,
    active: applicationActiveSegmentService.get,
    selected: segmentSelection.ids,
    current: projectDocumentCatalogService.currentSegments,
    filtered: () => segmentFilterService.visibleIndexes().map((i) => editorSessionStore.getSegments()[i]),
    flush: autosaveService.flush,
    apply: applyProductivityBatch,
    tags: protectedTagInspectionService,
    reason: revisionHistoryPresentationService.reasonLabel,
    date: applicationDateTimeService.dateTime,
    trusted: appRuntime.safeHtml.trusted,
    download: applicationDownloadController.download,
    choose: createVerifiedOutputService(window).choose,
    async saveBaseline(project, baseline) {
      if (editorSessionStore.getProject()?.id !== project.id) throw Error("Project changed.");
      const updated = await updateProject({ ...project, wordReviews: [...(project.wordReviews || []), baseline] });
      if (editorSessionStore.getProject()?.id === project.id) editorSessionStore.replaceProject(updated);
      workspaceDirtyStateController.mark(project.id);
    }
  });
  const statisticsController = createStatisticsController({
    hosts: toolbarSlots,
    document,
    session: editorSessionStore,
    selection: segmentSelection,
    translate: uiLocalizationService.source,
    getDocumentId: () => applicationStore.getState().navigation.documentId,
    defaultScope: () => {
      const navigation = applicationStore.getState().navigation;
      if (navigation.view === "editor" && navigation.documentId) return { kind: "file" };
      const documentIds = navigation.view === "project" ? fileManagementController.selectedFileIds() : [];
      return documentIds.length ? { kind: "files", documentIds } : { kind: "project" };
    },
    getVisibleIndexes: segmentFilterService.visibleIndexes,
    getVisibleSegments: () =>
      segmentFilterService
        .visibleIndexes()
        .map((i) => editorSessionStore.getSegments()[i])
        .filter(Boolean),
    refreshRows: () => segmentGridPresentationController.render({ preserveScroll: true }),
    mountFileActions: (root, file) => fileManagementController.mountMenu(root, file),
    openSegment: async (id) => {
      const i = editorSessionStore.getSegments().findIndex((s) => s.id === id);
      if (i < 0) {
        const historical = await storageApi.get("versionSegments", id);
        if (historical?.projectId === editorSessionStore.getProject()?.id)
          return fileManagementController.inspectHistoricalSegment(historical);
        throw new Error("This report segment is no longer available in the project.");
      }
      editorFilterStore.update({ query: "", status: "all", reviewState: "", aiState: "" });
      els.segmentSearchInput.value = "";
      els.segmentStatusFilter.value = "all";
      if (els.reviewStateFilter) els.reviewStateFilter.value = "";
      if (els.aiSegmentFilter) els.aiSegmentFilter.value = "";
      await projectDocumentOpenController.open(editorSessionStore.getSegments()[i].documentId);
      await segmentNavigationController.select(i);
      targetEditController.focusActive();
    },
    flush: () => autosaveService.flush(),
    listResources: async (ids) => {
      const [records, revisions] = await Promise.all([
        storageApi.getMany("resources", ids),
        storageApi.getMany(
          "appMeta",
          ids.map((id) => `resource-generation:${id}`)
        )
      ]);
      return records.flatMap((record, i) =>
        record ? [{ ...record, storageVersion: Math.max(record.storageVersion || 0, revisions[i]?.value || 0) }] : []
      );
    },
    listEntries: async (_project, ids) => (await storageApi.getAllByIndexMany("tmEntries", "resourceId", ids)).flat(),
    analyze: (request, signal, onProgress) => workerClient.analyzeTm({ request, signal, onProgress }),
    showDialog: (dialog, initialFocus) =>
      focusController.showModal(dialog, { initialFocus, returnTarget: document.activeElement }),
    download: applicationDownloadController.download,
    save: async (snapshot) => {
      const project = editorSessionStore.getProject();
      if (project.id !== snapshot.projectId) throw new Error("Project changed.");
      const reports = project.statisticsSnapshots || [];
      if (reports.some((report) => report.id === snapshot.id)) return;
      if (reports.length >= 20 || JSON.stringify([...reports, snapshot]).length > 10000000)
        throw new Error("Snapshot storage limit reached. Export or delete a saved snapshot first.");
      const updated = await updateProject({ ...project, statisticsSnapshots: [...reports, snapshot] });
      if (editorSessionStore.getProject()?.id === updated.id) editorSessionStore.replaceProject(updated);
      editorSessionStore.replaceProjects(
        editorSessionStore.getProjects().map((item) => (item.id === updated.id ? updated : item))
      );
      workspaceDirtyStateController.mark(project.id);
    },
    removeSnapshot: async (id) => {
      const project = editorSessionStore.getProject();
      const updated = await updateProject({
        ...project,
        statisticsSnapshots: (project.statisticsSnapshots || []).filter((r) => r.id !== id)
      });
      if (editorSessionStore.getProject()?.id === updated.id) editorSessionStore.replaceProject(updated);
      editorSessionStore.replaceProjects(
        editorSessionStore.getProjects().map((item) => (item.id === updated.id ? updated : item))
      );
      workspaceDirtyStateController.mark(project.id);
    }
  });
  const fileLifecycleService = createFileLifecycleService({
    storage: storageApi,
    resegment: (before) => prepareXliffResegmentation(before, xliffApi),
    compare: (previous, incoming, locale, signal) =>
      workerClient.analyzeTm({ sourceUpdate: { previous, incoming, locale }, signal }),
    prepare: async (file, settings) => {
      fileImportService.assertSize(file, "Project file", MAX_PROJECT_IMPORT_BYTES);
      const ext = file.name.split(".").pop().toLowerCase();
      const importOptions = {
        encoding: settings.encoding || "auto",
        ...(XLIFF_DOCUMENT_TYPES.has(ext) ? { splitBilingualBlocks: settings.splitBilingualBlocks !== false } : {}),
        ...(settings.multilingualExcel ? { multilingualExcel: settings.multilingualExcel } : {}),
        ...(ext === "tmx" ? { importedTranslationStatus: settings.importedTranslationStatus || "draft" } : {})
      };
      const parsed =
        ext === "docx"
          ? await extractDocxSegments(file)
          : XLIFF_DOCUMENT_TYPES.has(ext)
            ? await parseXliffFile(file, importOptions)
            : await parseLocalizationFile(file, {
                ...importOptions,
                sourceLang: editorSessionStore.getProject().sourceLang,
                targetLang: editorSessionStore.getProject().targetLang
              });
      const { retainDocumentOriginal } = await import("../features/import-export/document-fidelity.js");
      await retainDocumentOriginal(file, parsed);
      return {
        ...parsed,
        documentType: parsed.documentType || ext,
        importOptions
      };
    },
    validate: async (prepared, segments) => {
      if (prepared.documentType === "docx") await buildTargetDocx({ docxStructure: prepared.structure }, segments);
      else if (XLIFF_DOCUMENT_TYPES.has(prepared.documentType))
        await buildTargetXliff(editorSessionStore.getProject(), segments, prepared.structure);
      else await buildLocalizationFile(prepared.documentType, segments, prepared.structure);
    }
  });
  const refreshFileLifecycle = async (projectId) => {
    if (editorSessionStore.getProject()?.id !== projectId) return;
    return await runProjectOperation(editorSessionStore, async (operation) => {
      const oldSegmentIds = editorSessionStore.getSegments().map((s) => s.id);
      const originalSegments = JSON.stringify(editorSessionStore.getSegments());
      const originalProject = JSON.stringify(editorSessionStore.getProject());
      const oldProject = editorSessionStore.getProject(),
        oldId = applicationStore.getState().navigation.documentId;
      const project = await operation.wait(storageApi.get("projects", projectId));
      const segments = segmentTargetStateService.prepareHistories(await operation.wait(getProjectSegments(projectId)));
      if (
        JSON.stringify(editorSessionStore.getSegments()) !== originalSegments ||
        JSON.stringify(editorSessionStore.getProject()) !== originalProject
      )
        return false;
      editorSessionStore.replace({ project, segments });
      const currentIds = new Set(editorSessionStore.getSegments().map((s) => s.id));
      appRuntime.commands.undoStore.invalidateAffected(
        projectId,
        oldSegmentIds.filter((id) => !currentIds.has(id))
      );
      editorSessionStore.replaceProjects(
        editorSessionStore.getProjects().map((p) => (p.id === projectId ? project : p))
      );
      segmentSelection.sync(projectId, editorSessionStore.getSegments());
      segmentFilterService.invalidate();
      workspaceDirtyStateController.mark(projectId);
      await operation.wait(projectSummaryController.refresh());
      if (oldId && !project.documents.some((d) => d.id === oldId)) {
        const oldIndex = oldProject.documents.findIndex((d) => d.id === oldId);
        const next = project.documents[Math.min(oldIndex, project.documents.length - 1)];
        if (next) await operation.wait(projectDocumentOpenController.open(next.id));
        else {
          applicationNavigation.selectDocument({ documentId: "" });
          applicationNavigation.selectSegment({ activeIndex: -1, segmentId: "" });
          projectHomeController.show();
        }
      }
      applicationAggregatePresentationController.render();
      fileManagementController.refresh();
      await operation.wait(editorContextController.refresh());
    });
  };
  const fileManagementController = createFileManagementController({
    hosts: toolbarSlots,
    document,
    session: editorSessionStore,
    service: fileLifecycleService,
    assignmentWarning: async (projectId, documentId) => {
      const assignments = await storageApi.getAllByIndex("assignmentRecords", "projectId", projectId);
      return assignments.some(
        (row) =>
          row.kind === "owner" &&
          row.files.some(
            (file) => file.documentId === documentId && ["prepared", "sent", "pending"].includes(file.status)
          )
      )
        ? "This file has an active translator assignment. Changing its source or segmentation will block normal merging of that return. Reissue the affected file after the change."
        : "";
    },
    translate: uiLocalizationService.source,
    accept: els.projectFileImportInput.accept,
    encodingOptions: () => encodingApi.TEXT_ENCODING_OPTIONS,
    showDialog: (dialog) =>
      focusController.showModal(dialog, {
        initialFocus: dialog.querySelector("button"),
        returnTarget: document.activeElement
      }),
    flush: () => autosaveService.flush(),
    refresh: refreshFileLifecycle,
    render: () => applicationAggregatePresentationController.render(),
    openDocument: (id) => projectDocumentOpenController.open(id),
    statistics: (ids) => statisticsController.open("files", ids),
    getDocumentId: () => applicationStore.getState().navigation.documentId,
    exportFile: (file) =>
      file.type === "docx"
        ? deliveryExportController.exportTargetDocx(file.id)
        : deliveryExportController.exportLocalization(file.id),
    trash: appRuntime.trashRepository,
    moveTrash: (projectId, ids) => {
      let entryIds = [];
      return appRuntime.commands.bus.execute({
        id: "trash-files",
        label: "Move files to Trash",
        undoLabel: "Restore files from Trash",
        projectId,
        scope: "document",
        affectedIds: ids,
        execute: async () => {
          const requestId = crypto.randomUUID();
          const project = await fileLifecycleService.trash(projectId, ids, requestId);
          entryIds = (await storageApi.get("fileLifecycleReceipts", requestId)).entryIds;
          return { project, recoveryToken: requestId };
        },
        undo: async () => {
          const project = await fileLifecycleService.restoreTrash(entryIds);
          await refreshFileLifecycle(projectId);
          return { project };
        }
      });
    },
    restoreMany: (ids) => fileLifecycleService.restoreTrash(ids)
  });
  const packageWire = createPackageWireService();
  storageApi.setExchangeBackupValidator(packageWire.validateBackup);
  const assignmentService = createAssignmentService({
    storage: storageApi,
    wire: packageWire,
    originalFormats: {
      planDeliveryExport,
      buildTargetDocx,
      buildTargetXliff,
      buildLocalizationFile,
      xliffDocumentTypes: XLIFF_DOCUMENT_TYPES
    },
    packages: createAssignmentPackageService({ sanitize: sanitizePortableValue, makeId }),
    makeId,
    prepareTm: (project, segments) =>
      compatibilityModules.tm.prepareSegmentsTmMutation(
        project,
        segments.filter((segment) => linguistics.eligibleForTmUpdate(segment)),
        { recordReviewReceipt: false }
      ),
    rebuildIndexes: async () => {
      await rebuildAllTmIndexes();
      await rebuildAllTermIndexes();
    },
    validateTargets: async (project, segments) => {
      for (const segment of segments) {
        if (protectedTagInspectionService.missing(segment).length)
          throw new Error(
            "A target has missing or invalid protected tags. Correct it before returning or merging the file."
          );
      }
      for (const documentId of new Set(segments.map((segment) => segment.documentId))) {
        const file = project.documents.find((item) => item.id === documentId);
        if (!file) throw new Error("An assigned file no longer exists.");
        const rows = segments.filter((segment) => segment.documentId === documentId);
        if (await assignmentService.exportNative(project.id, documentId, rows)) continue;
        if (file.type === "docx")
          await buildTargetDocx(
            { ...project, docxStructure: project.docxStructures?.[file.id] || project.docxStructure },
            rows
          );
        else if (XLIFF_DOCUMENT_TYPES.has(file.type))
          await buildTargetXliff(project, rows, project.localizationStructures?.[file.id]);
        else await buildLocalizationFile(file.type, rows, project.localizationStructures?.[file.id]);
      }
    }
  });
  const assignmentController = createAssignmentController({
    document,
    service: assignmentService,
    session: editorSessionStore,
    translate: uiLocalizationService.source,
    flush: autosaveService.flush,
    setupResources: async (project) => {
      const links = (project.resourceLinks || []).filter((link) => ["tm", "termbase"].includes(link.type));
      const definitions = links.some((link) => !link.resourceId) ? await storageApi.getAll("resources") : [];
      return (
        await Promise.all(
          links.map(async (link) => {
            const entryStore = link.type === "tm" ? "tmEntries" : "terms";
            if (link.resourceId) {
              const [resource, entryCount] = await Promise.all([
                storageApi.get("resources", link.resourceId),
                storageApi.countByIndex(entryStore, "resourceId", link.resourceId)
              ]);
              return resource && { ...resource, entryCount };
            }
            const name = link.cachedName || link.name;
            if (!name) return null;
            const resource = definitions.find(
              (item) =>
                item.type === link.type &&
                item.name === name &&
                (item.type !== "tm" ||
                  (item.sourceLang === project.sourceLang && item.targetLang === project.targetLang) ||
                  (!item.sourceLang &&
                    !item.targetLang &&
                    item.languagePair === project.sourceLang + "::" + project.targetLang))
            );
            const entryCount = resource?.id
              ? await storageApi.countByIndex(entryStore, "resourceId", resource.id)
              : await storageApi.countByIndex(entryStore, link.type === "tm" ? "tmName" : "termBaseName", name);
            return { ...(resource || { type: link.type, name }), legacyName: name, entryCount };
          })
        )
      ).filter(Boolean);
    },
    needsTranslation: (row) => Boolean(row.source?.trim()) && !linguistics.isPreservedXliffLayout(row),
    packageFilename: (name) => applicationDownloadController.safeFilename(name),
    confirm: (message) => window.confirm(message),
    resources: () => storageApi.getAll("resources"),
    cancelPackage: cancelPackageJobs,
    readPackage: (file) =>
      readExchangePackage(file, (value) => fileImportService.parseJson(value, "Assignment package")),
    writePackage: async (pkg, rawName) => {
      const filename = applicationDownloadController.safeFilename(rawName);
      const common = ["loopcat-translation-package", "loopcat-return-package"].includes(pkg.format);
      const destination = await createVerifiedOutputService(window).choose(
        filename,
        "application/zip",
        common ? { verification: "bytes" } : {}
      );
      try {
        if (common)
          return await writeExchangePackage(pkg, destination, applicationDownloadController.download, filename);
        const { writeArchive } = await import("../features/import-export/archive-worker-client.js");
        const written = await writeArchive(pkg, destination?.writable);
        return destination
          ? await destination.verify(written.digest)
          : applicationDownloadController.download(filename, written.data, "application/zip");
      } catch (error) {
        await destination?.abort?.().catch(() => {});
        throw error;
      }
    },
    showDialog: (dialog) =>
      focusController.showModal(dialog, {
        initialFocus: dialog.querySelector("h2"),
        returnTarget: document.activeElement
      }),
    refresh: async (projectId) => {
      if (editorSessionStore.getProject()?.id === projectId) await refreshFileLifecycle(projectId);
      else workspaceDirtyStateController.mark(projectId);
    },
    openProject: async (projectId) => {
      await projectCollectionLoadController.load(false);
      await projectOpenController.open(projectId);
    }
  });
  installAssignmentWorkflowApi(window, assignmentService, assignmentController);
  const subtitleController = installSubtitleController({
    session: editorSessionStore,
    application: applicationStore,
    host: els.segmentGridWrap,
    bus: appRuntime.commands.bus,
    flush: autosaveService.flush,
    save: saveSegment,
    saveStructure: saveSegmentStructure,
    render: applicationAggregatePresentationController.render,
    invalidate: segmentFilterService.invalidate,
    detectTags: detectProtectedTags,
    retry: autosaveService.debounce,
    saveProject: updateProject,
    dirty: workspaceDirtyStateController.mark,
    openDocument: (id) => projectDocumentOpenController.open(id),
    translate: uiLocalizationService.source
  });
  installSegmentContext({
    document,
    session: editorSessionStore,
    application: applicationStore,
    filters: segmentFilterService,
    filterStore: editorFilterStore,
    host: els.segmentGridWrap,
    translate: uiLocalizationService.source,
    openInfo: () => openInspectorTab("info"),
    select: async (index) => {
      await segmentNavigationController.select(index);
      segmentNavigationController.ensureVisible(index);
      verticalFeatureState?.inspector?.closeForNavigation();
      targetEditController.focusActive();
    },
    save: updateProject,
    readEntries: async (bytes) => {
      const { archiveJob } = await import("../features/import-export/archive-worker-client.js");
      return archiveJob("entries", bytes);
    },
    trust: appRuntime.safeHtml.trusted,
    dirty: workspaceDirtyStateController.mark,
    changed: (limitsChanged) => {
      if (!limitsChanged) return;
      segmentFilterService.invalidate();
      editorSessionStore.replaceQaChecks([]);
      qaResultsController.render();
    }
  });
  editorSessionStore.subscribe(() => fileManagementController.refresh());
  applicationStore.subscribe(() => {
    fileManagementController.refresh();
    statisticsController.refreshControls();
  });
  window.addEventListener("loopcat-files-purged", (event) =>
    appRuntime.commands.undoStore.invalidateAffected(event.detail.projectId, event.detail.ids)
  );
  window.addEventListener("loopcat:file-action", (event) => {
    const detail = event.detail || {};
    const project = editorSessionStore.getProject();
    const file = project?.documents?.find(
      (d) => d.id === (detail.documentId || applicationStore.getState().navigation.documentId)
    );
    if (detail.action === "project-trash") void fileManagementController.projectTrash();
    else if (file)
      void fileManagementController
        .dispatch(detail.action, project.id, file)
        .catch((error) => applicationSaveStatusController.set(error.message, "dirty"));
    else applicationSaveStatusController.set("Select a file first.", "dirty");
  });
  window.addEventListener(
    "loopcat:statistics",
    () => void statisticsController.open().catch((error) => applicationSaveStatusController.set(error.message, "dirty"))
  );
  installWorkspaceShell({
    document,
    window,
    session: editorSessionStore,
    store: applicationStore,
    translate: uiLocalizationService.source,
    show: (view) => (view === "project" ? projectHomeController.show() : applicationViewController.show(view)),
    openCommands: () => paletteController.open(),
    openStatistics: () => window.dispatchEvent(new window.CustomEvent("loopcat:statistics")),
    resumeEditor: (previous) => {
      const segments = editorSessionStore.getSegments();
      const project = editorSessionStore.getProject();
      if (!project || !segments.length) return;
      let activeIndex = previous?.segmentId ? segments.findIndex((row) => row.id === previous.segmentId) : -1;
      if (activeIndex < 0 && previous?.documentId)
        activeIndex = segments.findIndex((row) => row.documentId === previous.documentId);
      activeIndex = Math.max(0, activeIndex);
      const segment = segments[activeIndex];
      applicationNavigation.openEditor({
        projectId: project.id,
        documentId: previous && !previous.documentId ? "" : segment.documentId || "",
        segmentId: segment.id,
        activeIndex
      });
      applicationAggregatePresentationController.render();
      void editorContextController.refresh();
    }
  });
  spelling = installSpelling({
    document,
    session: editorSessionStore,
    application: applicationStore,
    locale: () => uiLocalizationService.locale() || "en",
    target: () => languageInputService.normalizeInput(editorSessionStore.getProject()?.targetLang || ""),
    targetTags: protectedTagInspectionService.targetTags,
    clipboardAction: window.LoopCATDesktop?.editSpellingSelection,
    showDialog: (dialog, initialFocus) =>
      focusController.showModal(dialog, { initialFocus, returnTarget: document.activeElement }),
    confirm: (message) => window.confirm(message),
    saveFile: applicationDownloadController.download,
    status: (text) => applicationSaveStatusController.set(text, "dirty"),
    jump: (issue) => qualityWorkbenchController.openRisk(issue),
    saveProject: async (project) => {
      if (editorSessionStore.getProject()?.id !== project.id) throw Error("Project changed.");
      const updated = await updateProject(project);
      if (editorSessionStore.getProject()?.id === updated.id) editorSessionStore.replaceProject(updated);
      editorSessionStore.replaceProjects(
        editorSessionStore.getProjects().map((p) => (p.id === updated.id ? updated : p))
      );
      workspaceDirtyStateController.mark(project.id);
    }
  });
  reliabilityControls.mount();
  window.addEventListener("loopcat:localechange", () => languageInputService.renderDatalists());
  window.addEventListener("loopcat-catalog-ready", () => {
    const view = applicationStore.getState().navigation.view;
    if (view === "projects") void projectCollectionLoadController.load(false, { catalog: true }).catch(console.error);
    if (view === "resources" && !resourcesController.getState().openKey)
      void resourceCatalogRefreshController.refresh().catch(console.error);
  });
  let resourceChangeTimer;
  const knownResourceGenerations = new Map();
  async function refreshWorkspaceFreshness() {
    if (!workspaceStorage || !state.workspaceStatus?.connected) return;
    const references = await workspaceStorage.listProjectPackages();
    const dirty = await storageApi.listProjectPackageDirtyProjects(references);
    workspaceDirtyStateController.markProjects(dirty.filter((id) => !state.workspaceDirtyProjectIds.has(id)));
  }
  window.addEventListener("loopcat-workspace-connected", () => void refreshWorkspaceFreshness().catch(console.warn));
  async function refreshSharedResources() {
    await Promise.all([
      refreshWorkspaceFreshness().catch((error) =>
        console.warn("Workspace freshness refresh failed; local resources remain available.", error)
      ),
      refreshSharedResourceEntries()
    ]);
  }
  async function refreshSharedResourceEntries() {
    const dirty = await storageApi.listResourceDirtyProjects();
    const changed = dirty.filter(({ projectId, generation }) => knownResourceGenerations.get(projectId) !== generation);
    for (const { projectId, generation } of changed) knownResourceGenerations.set(projectId, generation);
    workspaceDirtyStateController.markProjects(changed.map(({ projectId }) => projectId));
    if (applicationStore.getState().navigation.view === "resources") await resourceCatalogRefreshController.refresh();
    const activeId = editorSessionStore.getProject()?.id;
    if (activeId && changed.some(({ projectId }) => projectId === activeId)) {
      await projectTermRefreshController.refresh({ rerender: true });
      await Promise.all([tmMatchesController.refresh(), termSuggestionsController.refresh()]);
      editorSessionStore.replaceQaChecks([]);
      qaResultsController.render();
    }
  }
  const scheduleResourceRefresh = () => {
    clearTimeout(resourceChangeTimer);
    resourceChangeTimer = setTimeout(() => void refreshSharedResources().catch(console.warn), 200);
  };
  window.addEventListener("loopcat-resources-changed", scheduleResourceRefresh);
  window.addEventListener("focus", scheduleResourceRefresh);
  async function openResourceLibrary() {
    await applicationViewController.show("resources");
    await resourceCatalogRefreshController.refresh();
  }
  window.LoopCATDesktop?.onResourceLibraryOpen?.(() => void openResourceLibrary().catch(console.warn));
  window.addEventListener("message", (event) => {
    if (
      window.location.origin !== "null" &&
      event.origin === window.location.origin &&
      event.data?.type === "loopcat-resource-library-open"
    )
      void openResourceLibrary().catch(console.warn);
  });
  aiCredentialStorageService
    .migrateRemembered()
    .catch(() =>
      applicationSaveStatusController.set(
        "Remembered key migration could not finish; the original key was retained",
        "dirty"
      )
    );
  function startApplicationWithResources() {
    const started = applicationStartupController.start();
    started
      .then(async () => {
        if (window.location.hash === "#resources") await openResourceLibrary();
        if (!LOOPCAT_TEST_BUILD) {
          installTutorialInvitation({
            document,
            window,
            storage: localStorage,
            sessionStorage,
            getView: () => applicationStore.getState().navigation.view,
            isBusy: () => Boolean(state.importTask || document.querySelector("#workspaceRecoveryPanel:not(.hidden)"))
          });
        }
        await refreshSharedResources();
      })
      .catch(console.warn);
    return started;
  }
  if (window.LoopCATDesktop?.consumeRecoveryRequest) {
    window.LoopCATDesktop.consumeRecoveryRequest()
      .then(async ({ needed }) => {
        if (needed) await storageApi.replayCommittedJournal();
      })
      .catch((error) =>
        applicationSaveStatusController.setPersistence(`Recovery needs attention: ${error.message}`, "dirty")
      )
      .finally(startApplicationWithResources);
  } else startApplicationWithResources();
}

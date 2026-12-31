// ═══════════════════════════════════════════════
// ui/state.js — centralized app state
//
// Replaces the ~25 module-level `let` globals of v1.0.0 (src:1574-1599) with a
// single object. A factory (not a singleton) so tests get fresh state and the
// app stays free of hidden cross-talk.
// ═══════════════════════════════════════════════

export function createState() {
  return {
    // data
    allCards: [],          // all parsed anchor cards
    filtered: [],          // currently displayed
    fileTree: {},          // { folderKey: { display, files: { fileName: count } } }

    // view / filter
    activeFilter: 'ALL',
    activeFolder: null,    // null = all
    activeFile: null,      // null = all in folder
    selectedIdx: -1,
    cols: 2,
    searchQuery: '',
    flagView: false,
    collapsedFolders: {},
    lpanelCollapsed: false,
    rpanelCollapsed: false,

    // editing / interaction
    dragCardId: null,
    savedCardOrder: [],
    pendingImageResolve: null,
    inlineEditingCardId: null,
    previewEditingCardId: null,

    // tag colors
    tagColorMap: {},
    tagColorOffset: 0,
    manualTagColors: {},
    tagColorPopoverOpen: false,

    // provenance + persistence
    provenanceSession: null,
    lastAnchorExportPath: null,
    anchorFolderPath: null,
    anchorSessionFilePath: null,
    lastSessionMissing: null,   // the session file the prefs remembered, when the disk no longer has it
  };
}

import React, { useState, useEffect, useRef } from 'react';
import {
  Menu,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  FolderPlus,
  FilePlus,
  UploadCloud,
  RefreshCw,
  Eye,
  EyeOff,
  LayoutGrid,
  List,
  Search,
  X,
  FileSearch,
  FolderTree,
  FolderInput,
  Keyboard,
  Edit3,
  ChevronDown,
  Copy,
  Archive,
  Download,
  ShieldAlert,
  Trash2,
  Maximize2,
  Minimize2,
  Layers
} from 'lucide-react';
import PathAutocomplete from './PathAutocomplete';

export default function FileTopBar({
  currentPath,
  canGoBack,
  canGoForward,
  onGoBack,
  onGoForward,
  onGoUp,
  onNavigate,
  onNavigatePath,
  token,
  onRefresh,
  onOpenKeyboardGuide,
  onCreateFolder,
  onCreateFile,
  onUpload,
  showHidden,
  onToggleHidden,
  viewMode,
  onChangeViewMode,
  searchQuery,
  onSearchChange,
  isRecursiveSearch,
  onToggleRecursiveSearch,
  isContentSearch,
  onToggleContentSearch,
  isLoading,
  onToggleSidebar,
  selectedCount = 0,
  onCopyTo,
  onMoveTo,
  onBulkArchive,
  onBulkDownload,
  onBulkChmod,
  onBulkDelete,
  onMoveRequest,
  isFullScreen = false,
  onToggleFullScreen,
  searchInputRef,
  quickPathTrigger = 0
}) {
  const [isEditingPath, setIsEditingPath] = useState(false);
  const [manualPath, setManualPath] = useState(currentPath);
  const [breadcrumbDropTarget, setBreadcrumbDropTarget] = useState(null);
  const [isBulkMenuOpen, setIsBulkMenuOpen] = useState(false);
  const editContainerRef = useRef(null);
  const breadcrumbScrollRef = useRef(null);
  const bulkMenuRef = useRef(null);

  const handleBreadcrumbDragOver = (e, targetPath) => {
    if (targetPath === currentPath) return; // Disallow drop on current folder
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (breadcrumbDropTarget !== targetPath) {
      setBreadcrumbDropTarget(targetPath);
    }
  };

  const handleBreadcrumbDragLeave = (e, targetPath) => {
    if (breadcrumbDropTarget === targetPath) {
      setBreadcrumbDropTarget(null);
    }
  };

  const handleBreadcrumbDrop = (e, targetPath) => {
    e.preventDefault();
    setBreadcrumbDropTarget(null);
    if (targetPath === currentPath) return;

    try {
      const data = JSON.parse(e.dataTransfer.getData('application/json'));
      if (data && Array.isArray(data.sources) && data.sources.length > 0) {
        const validSources = data.sources.filter(
          (src) => src !== targetPath && !targetPath.startsWith(src + '/')
        );
        if (validSources.length > 0) {
          onMoveRequest?.(validSources, targetPath);
        }
      }
    } catch (err) {
      console.warn('[Breadcrumb DND Drop error]', err);
    }
  };

  useEffect(() => {
    setManualPath(currentPath);
  }, [currentPath]);

  // Auto-scroll breadcrumb strip to rightmost (active) directory on path change
  useEffect(() => {
    if (!isEditingPath && breadcrumbScrollRef.current) {
      breadcrumbScrollRef.current.scrollLeft = breadcrumbScrollRef.current.scrollWidth;
    }
  }, [currentPath, isEditingPath]);

  // Click outside to cancel editing
  useEffect(() => {
    if (!isEditingPath) return;
    const handleClickOutside = (e) => {
      if (editContainerRef.current && !editContainerRef.current.contains(e.target)) {
        setIsEditingPath(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isEditingPath]);

  // Programmatic trigger from keyboard shortcut (P or Alt+D)
  useEffect(() => {
    if (quickPathTrigger > 0) {
      setManualPath(currentPath);
      setIsEditingPath(true);
    }
  }, [quickPathTrigger]);

  // Close Bulk Actions menu when selection clears
  useEffect(() => {
    if (selectedCount === 0 && isBulkMenuOpen) {
      setIsBulkMenuOpen(false);
    }
  }, [selectedCount, isBulkMenuOpen]);

  // Close Bulk Actions menu on outside click or Escape
  useEffect(() => {
    if (!isBulkMenuOpen) return;
    const handleClickOutside = (e) => {
      if (bulkMenuRef.current && !bulkMenuRef.current.contains(e.target)) {
        setIsBulkMenuOpen(false);
      }
    };
    const handleEsc = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setIsBulkMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleEsc, true);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleEsc, true);
    };
  }, [isBulkMenuOpen]);

  const handleOpenPathEditor = () => {
    setManualPath(currentPath);
    setIsEditingPath(true);
  };

  const handleQuickPathSubmit = (e) => {
    if (e) e.preventDefault();
    const target = manualPath.trim();
    if (!target) return;
    setIsEditingPath(false);
    if (onNavigatePath) {
      onNavigatePath(target);
    } else {
      onNavigate(target);
    }
  };

  const handleBreadcrumbClick = (index, segments) => {
    if (index === -1) {
      onNavigate('/');
      return;
    }
    const newPath = '/' + segments.slice(0, index + 1).join('/');
    onNavigate(newPath);
  };

  const pathSegments = currentPath === '/' ? [] : currentPath.split('/').filter(Boolean);

  return (
    <header className="bg-white/95 dark:bg-zinc-950/90 border-b border-zinc-200 dark:border-zinc-800/80 px-2.5 sm:px-4 py-2 sm:py-2.5 flex flex-col gap-2 select-none relative z-30">
      {/* Top Bar: Two-Row Responsive Layout on Mobile (< md), Unified Inline Row on Desktop (>= md) */}
      <div className="flex flex-wrap md:flex-nowrap items-center justify-between gap-2">
        {/* Left: Mobile Hamburger + Back/Forward/Up Controls */}
        <div className="flex items-center gap-1.5 shrink-0 order-1">
          {/* Mobile Hamburger Drawer Trigger */}
          <button
            type="button"
            onClick={onToggleSidebar}
            className="md:hidden p-1.5 min-w-[38px] min-h-[38px] flex items-center justify-center bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-900/90 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300 border border-zinc-200 dark:border-zinc-800 rounded-lg shrink-0 transition-colors active:scale-95"
            title="Open Navigation Menu"
            aria-label="Open Navigation Menu"
          >
            <Menu className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          </button>

          <div className="flex items-center bg-zinc-100 dark:bg-zinc-900/80 rounded-md border border-zinc-200 dark:border-zinc-800 p-0.5 text-zinc-500 dark:text-zinc-400 shrink-0">
            <button
              onClick={onGoBack}
              disabled={!canGoBack}
              title="Back"
              className="p-1.5 min-w-[32px] min-h-[32px] sm:min-w-[34px] sm:min-h-[34px] flex items-center justify-center hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-200 dark:hover:bg-zinc-800/60 rounded disabled:opacity-30 disabled:hover:bg-transparent"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <button
              onClick={onGoForward}
              disabled={!canGoForward}
              title="Forward"
              className="p-1.5 min-w-[32px] min-h-[32px] sm:min-w-[34px] sm:min-h-[34px] flex items-center justify-center hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-200 dark:hover:bg-zinc-800/60 rounded disabled:opacity-30 disabled:hover:bg-transparent"
            >
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              onClick={onGoUp}
              disabled={currentPath === '/'}
              title="Parent Directory"
              className="p-1.5 min-w-[32px] min-h-[32px] sm:min-w-[34px] sm:min-h-[34px] flex items-center justify-center hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-200 dark:hover:bg-zinc-800/60 rounded disabled:opacity-30 disabled:hover:bg-transparent"
            >
              <ArrowUp className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Dedicated Full-Width Breadcrumb & Quick Path Bar on Mobile (< md) / Inline on Desktop (md:flex-1) */}
        <div
          ref={editContainerRef}
          className={`w-full md:w-auto md:flex-1 min-w-0 order-3 md:order-2 bg-zinc-100/90 dark:bg-zinc-900/80 border border-zinc-200 dark:border-zinc-800 rounded-md ${
            isEditingPath ? 'p-1 relative z-40 overflow-visible' : 'pl-2.5 sm:pl-3 pr-1 py-1 overflow-hidden'
          } flex items-center gap-1 font-mono text-xs text-zinc-800 dark:text-zinc-300 min-h-[40px]`}
        >
          {isEditingPath ? (
            <form
              onSubmit={handleQuickPathSubmit}
              className="flex-1 flex items-center gap-1.5 w-full min-w-0"
            >
              <PathAutocomplete
                value={manualPath}
                onChange={setManualPath}
                token={token}
                includeFiles={true}
                autoFocus
                placeholder="Type directory or file path..."
                className="flex-1 min-w-0"
                onNavigate={(navPath, isDir) => {
                  setIsEditingPath(false);
                  if (onNavigatePath) {
                    onNavigatePath(navPath, isDir);
                  } else {
                    onNavigate(navPath);
                  }
                }}
                onCancel={() => setIsEditingPath(false)}
              />
              <button
                type="submit"
                className="px-2.5 py-1.5 min-h-[34px] bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white font-sans font-semibold text-xs rounded-md transition-colors shrink-0 shadow-sm"
                title="Go to path"
              >
                Go
              </button>
              <button
                type="button"
                onClick={() => setIsEditingPath(false)}
                className="p-1.5 min-w-[32px] min-h-[34px] flex items-center justify-center text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-zinc-800 rounded-md transition-colors shrink-0"
                title="Close (Esc)"
                aria-label="Cancel path edit"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </form>
          ) : (
            <>
              <div
                ref={breadcrumbScrollRef}
                onClick={(e) => {
                  if (e.target === e.currentTarget) {
                    handleOpenPathEditor();
                  }
                }}
                onDoubleClick={handleOpenPathEditor}
                className="flex-1 min-w-0 flex items-center gap-1 overflow-x-auto whitespace-nowrap no-scrollbar touch-pan-x cursor-text py-0.5"
                title="Click empty space or edit icon to type path"
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleBreadcrumbClick(-1, []);
                  }}
                  onDragOver={(e) => handleBreadcrumbDragOver(e, '/')}
                  onDragLeave={(e) => handleBreadcrumbDragLeave(e, '/')}
                  onDrop={(e) => handleBreadcrumbDrop(e, '/')}
                  className={`hover:text-emerald-600 dark:hover:text-emerald-400 px-1.5 py-1 rounded transition-colors shrink-0 ${
                    breadcrumbDropTarget === '/'
                      ? 'ring-2 ring-emerald-500 bg-emerald-500/20 text-emerald-600 font-bold'
                      : 'text-zinc-500 dark:text-zinc-400 hover:underline'
                  }`}
                >
                  /
                </button>
                {pathSegments.map((segment, idx) => {
                  const segmentPath = '/' + pathSegments.slice(0, idx + 1).join('/');
                  return (
                    <React.Fragment key={idx}>
                      <span className="text-zinc-400 dark:text-zinc-600 shrink-0">/</span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleBreadcrumbClick(idx, pathSegments);
                        }}
                        onDragOver={(e) => handleBreadcrumbDragOver(e, segmentPath)}
                        onDragLeave={(e) => handleBreadcrumbDragLeave(e, segmentPath)}
                        onDrop={(e) => handleBreadcrumbDrop(e, segmentPath)}
                        className={`hover:text-emerald-600 dark:hover:text-emerald-400 px-1.5 py-1 rounded transition-colors shrink-0 ${
                          breadcrumbDropTarget === segmentPath
                            ? 'ring-2 ring-emerald-500 bg-emerald-500/20 text-emerald-600 font-bold'
                            : idx === pathSegments.length - 1
                            ? 'text-zinc-900 dark:text-zinc-100 font-semibold'
                            : 'text-zinc-600 dark:text-zinc-400'
                        }`}
                      >
                        {segment}
                      </button>
                    </React.Fragment>
                  );
                })}
              </div>

              {/* Visible Tap-to-Edit Quick Path Trigger */}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleOpenPathEditor();
                }}
                className="p-1.5 min-w-[32px] min-h-[32px] flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:text-emerald-600 dark:hover:text-emerald-400 hover:bg-zinc-200/80 dark:hover:bg-zinc-800 rounded transition-colors shrink-0 border-l border-zinc-200/80 dark:border-zinc-800/80 ml-0.5"
                title="Quick Path Jump / Edit Path"
                aria-label="Edit path"
              >
                <Edit3 className="w-3.5 h-3.5" />
              </button>
            </>
          )}
        </div>

        {/* Right: Action Buttons */}
        <div className="flex items-center gap-1 shrink-0 order-2 md:order-3">
          {/* Bulk Actions Dropdown Menu (visible when selectedCount > 0) */}
          {selectedCount > 0 && (
            <div ref={bulkMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setIsBulkMenuOpen((v) => !v)}
                aria-expanded={isBulkMenuOpen}
                aria-haspopup="menu"
                className="flex items-center gap-1.5 px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-medium rounded-md text-xs shadow-sm transition-colors animate-in fade-in zoom-in-95 duration-100"
                title={`Bulk actions for ${selectedCount} selected item${selectedCount > 1 ? 's' : ''}`}
              >
                <Layers className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">Actions</span>
                <span className="px-1.5 py-0.2 rounded bg-white/20 font-mono text-[10px] leading-4">
                  {selectedCount}
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform duration-150 ${
                    isBulkMenuOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {isBulkMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-1.5 w-56 z-50 bg-white/95 dark:bg-zinc-950/95 backdrop-blur-md border border-zinc-200 dark:border-zinc-800 rounded-lg shadow-2xl py-1.5 text-xs text-zinc-800 dark:text-zinc-200 animate-in fade-in zoom-in-95 duration-100"
                >
                  <div className="px-3 py-1.5 mb-1 border-b border-zinc-200 dark:border-zinc-800/80 flex items-center justify-between text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                    <span>Bulk Actions</span>
                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-semibold">
                      {selectedCount} selected
                    </span>
                  </div>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setIsBulkMenuOpen(false);
                      onCopyTo?.();
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-zinc-100 dark:hover:bg-zinc-800/80 text-zinc-700 dark:text-zinc-200 transition-colors text-left"
                  >
                    <Copy className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                    <span>Copy to...</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setIsBulkMenuOpen(false);
                      onMoveTo?.();
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-zinc-100 dark:hover:bg-zinc-800/80 text-zinc-700 dark:text-zinc-200 transition-colors text-left"
                  >
                    <FolderInput className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    <span>Move to...</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setIsBulkMenuOpen(false);
                      onBulkArchive?.('tar.gz');
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-zinc-100 dark:hover:bg-zinc-800/80 text-zinc-700 dark:text-zinc-200 transition-colors text-left"
                  >
                    <Archive className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    <span>Compress (.tar.gz)</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setIsBulkMenuOpen(false);
                      onBulkArchive?.('zip');
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-zinc-100 dark:hover:bg-zinc-800/80 text-zinc-700 dark:text-zinc-200 transition-colors text-left"
                  >
                    <Archive className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span>Compress (.zip)</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setIsBulkMenuOpen(false);
                      onBulkDownload?.();
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-zinc-100 dark:hover:bg-zinc-800/80 text-zinc-700 dark:text-zinc-200 transition-colors text-left"
                  >
                    <Download className="w-3.5 h-3.5 text-cyan-500 shrink-0" />
                    <span>Download {selectedCount > 1 ? '(Bundle)' : ''}</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setIsBulkMenuOpen(false);
                      onBulkChmod?.();
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-zinc-100 dark:hover:bg-zinc-800/80 text-zinc-700 dark:text-zinc-200 transition-colors text-left"
                  >
                    <ShieldAlert className="w-3.5 h-3.5 text-purple-500 shrink-0" />
                    <span>Permissions (chmod)</span>
                  </button>

                  <div className="my-1 border-t border-zinc-200 dark:border-zinc-800/80" />

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setIsBulkMenuOpen(false);
                      onBulkDelete?.();
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 hover:bg-rose-500/15 text-rose-600 dark:text-rose-400 font-medium transition-colors text-left"
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Delete Selected ({selectedCount})</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Desktop-Only Action Buttons (Hidden on mobile where FAB is used) */}
          <button
            onClick={onCreateFolder}
            className="hidden md:flex items-center gap-1.5 px-2.5 py-1.5 bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-900 dark:hover:bg-zinc-800 text-zinc-800 dark:text-zinc-200 border border-zinc-200 dark:border-zinc-800 rounded-md text-xs font-medium transition-colors"
            title="New Folder"
          >
            <FolderPlus className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            <span>Folder</span>
          </button>
          <button
            onClick={onCreateFile}
            className="hidden md:flex items-center gap-1.5 px-2.5 py-1.5 bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-900 dark:hover:bg-zinc-800 text-zinc-800 dark:text-zinc-200 border border-zinc-200 dark:border-zinc-800 rounded-md text-xs font-medium transition-colors"
            title="New File"
          >
            <FilePlus className="w-3.5 h-3.5 text-blue-500 dark:text-blue-400" />
            <span>File</span>
          </button>
          <button
            onClick={onUpload}
            className="hidden md:flex items-center gap-1.5 px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-medium rounded-md text-xs shadow-sm transition-colors"
            title="Upload Files"
          >
            <UploadCloud className="w-3.5 h-3.5" />
            <span>Upload</span>
          </button>

          <div className="hidden md:block h-4 w-px bg-zinc-200 dark:bg-zinc-800 mx-0.5" />

          {/* Toggle Hidden Files */}
          <button
            onClick={onToggleHidden}
            title={showHidden ? 'Hide hidden files' : 'Show hidden files'}
            className={`p-1.5 min-w-[36px] min-h-[36px] sm:min-w-0 sm:min-h-0 flex items-center justify-center rounded-md border text-xs transition-colors ${
              showHidden
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
                : 'bg-zinc-100 dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
            }`}
          >
            {showHidden ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
          </button>

          {/* View Mode Toggle (List / Grid) */}
          <div className="flex items-center bg-zinc-100 dark:bg-zinc-900 rounded-md border border-zinc-200 dark:border-zinc-800 p-0.5">
            <button
              onClick={() => onChangeViewMode('list')}
              title="List View"
              className={`p-1.5 sm:p-1 min-w-[32px] min-h-[32px] sm:min-w-0 sm:min-h-0 flex items-center justify-center rounded ${
                viewMode === 'list'
                  ? 'bg-white dark:bg-zinc-800 text-emerald-600 dark:text-emerald-400 shadow-sm'
                  : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
              }`}
            >
              <List className="w-4 h-4" />
            </button>
            <button
              onClick={() => onChangeViewMode('grid')}
              title="Grid View"
              className={`p-1.5 sm:p-1 min-w-[32px] min-h-[32px] sm:min-w-0 sm:min-h-0 flex items-center justify-center rounded ${
                viewMode === 'grid'
                  ? 'bg-white dark:bg-zinc-800 text-emerald-600 dark:text-emerald-400 shadow-sm'
                  : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
              }`}
            >
              <LayoutGrid className="w-4 h-4" />
            </button>
          </div>

          {/* Refresh Button */}
          <button
            onClick={onRefresh}
            title="Refresh"
            disabled={isLoading}
            className="p-1.5 min-w-[36px] min-h-[36px] sm:min-w-0 sm:min-h-0 flex items-center justify-center bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-900 dark:hover:bg-zinc-800 border border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 rounded-md transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin text-emerald-600 dark:text-emerald-400' : ''}`} />
          </button>

          {/* Full-Screen Mode Toggle */}
          {onToggleFullScreen && (
            <button
              type="button"
              onClick={onToggleFullScreen}
              title={isFullScreen ? 'Exit Full-Screen (F / Esc)' : 'Full-Screen View (F)'}
              aria-label={isFullScreen ? 'Exit Full-Screen' : 'Full-Screen View'}
              className={`p-1.5 min-w-[36px] min-h-[36px] sm:min-w-0 sm:min-h-0 flex items-center justify-center rounded-md border transition-colors ${
                isFullScreen
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
                  : 'bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-900 dark:hover:bg-zinc-800 border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
              }`}
            >
              {isFullScreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
          )}

          {/* Keyboard Guide (Desktop) */}
          <button
            onClick={onOpenKeyboardGuide}
            title="Keyboard Shortcuts Guide (?)"
            className="hidden sm:flex items-center justify-center p-1.5 bg-zinc-100 hover:bg-zinc-200 dark:bg-zinc-900 dark:hover:bg-zinc-800 border border-zinc-200 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200 rounded-md transition-colors"
          >
            <Keyboard className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Search Filter Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-1.5 sm:gap-2">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400 dark:text-zinc-500" />
          <input
            ref={searchInputRef}
            type="text"
            placeholder={
              isContentSearch
                ? 'Grep file content in folder... (Alt+R to switch)'
                : isRecursiveSearch
                ? 'Search files recursively... (Alt+R to switch)'
                : 'Filter current folder... (/ or Ctrl+F)'
            }
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            className="w-full bg-zinc-100/80 dark:bg-zinc-900/60 border border-zinc-200 dark:border-zinc-800/80 rounded-md pl-8 pr-8 py-1.5 text-xs text-zinc-900 dark:text-zinc-200 placeholder-zinc-400 dark:placeholder-zinc-500 focus:outline-none focus:border-emerald-500/50 min-h-[38px] sm:min-h-0"
          />
          {searchQuery && (
            <button
              onClick={() => onSearchChange('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 dark:text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300 p-1"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Search Modifiers */}
        <div className="flex items-center gap-1 shrink-0 overflow-x-auto no-scrollbar">
          <button
            onClick={onToggleRecursiveSearch}
            title={isRecursiveSearch ? 'Recursive search active' : 'Enable recursive search'}
            className={`flex-1 sm:flex-none flex items-center justify-center gap-1 px-2.5 py-1.5 rounded text-[11px] font-mono border transition-colors min-h-[36px] sm:min-h-0 ${
              isRecursiveSearch
                ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-600 dark:text-emerald-400'
                : 'bg-zinc-100 dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-300'
            }`}
          >
            <FolderTree className="w-3 h-3" />
            <span>Recursive</span>
          </button>
          <button
            onClick={onToggleContentSearch}
            title={isContentSearch ? 'Content grep active' : 'Enable content grep'}
            className={`flex-1 sm:flex-none flex items-center justify-center gap-1 px-2.5 py-1.5 rounded text-[11px] font-mono border transition-colors min-h-[36px] sm:min-h-0 ${
              isContentSearch
                ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-600 dark:text-emerald-400'
                : 'bg-zinc-100 dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-300'
            }`}
          >
            <FileSearch className="w-3 h-3" />
            <span>Grep</span>
          </button>
        </div>
      </div>
    </header>
  );
}

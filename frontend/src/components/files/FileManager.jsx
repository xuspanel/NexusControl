import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Plus, FolderPlus, FilePlus, UploadCloud, FolderInput, X, CheckCircle2, AlertCircle, Loader2 } from 'lucide-react';
import FileSidebar from './FileSidebar';
import FileTopBar from './FileTopBar';
import FileTable from './FileTable';
import FileStatusBar from './FileStatusBar';
import FileContextMenu from './FileContextMenu';
import CodeEditorModal from './CodeEditorModal';
import HexViewerModal from './HexViewerModal';
import ImageViewerModal from './ImageViewerModal';
import PdfViewerModal from './PdfViewerModal';
import ChmodModal from './ChmodModal';
import ConflictModal from './ConflictModal';
import MoveConfirmModal from './MoveConfirmModal';
import UploadModal from './UploadModal';
import TaskPopover from './TaskPopover';
import TrashModal from './TrashModal';
import KeyboardShortcutsModal from './KeyboardShortcutsModal';
import CopyToModal from './CopyToModal';
import FileDetailsModal from './FileDetailsModal';
import ConfirmModal from '../ConfirmModal';
import { isImageFile, isPdfFile, isArchiveFile } from './fileIcons';

const QUICK_ACCESS_STORAGE_KEY = 'nx_fm_quick_access';
const MAX_PINNED_FOLDERS = 8;
const DROP_UPLOAD_CHUNK_SIZE = 2 * 1024 * 1024; // 2 MB chunks for smooth XHR progress

function hasExternalFiles(e) {
  const types = Array.from(e.dataTransfer?.types || []);
  return types.includes('Files') && !types.includes('application/json');
}

function loadPinnedFolders() {
  try {
    const raw = localStorage.getItem(QUICK_ACCESS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry) => entry && typeof entry.path === 'string' && entry.path.trim())
      .slice(0, MAX_PINNED_FOLDERS)
      .map((entry) => ({
        path: entry.path,
        name: entry.name || entry.path.split('/').filter(Boolean).pop() || '/'
      }));
  } catch {
    return [];
  }
}

function isTextEntryElement(el) {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (el.type || 'text').toLowerCase();
    return !['checkbox', 'radio', 'button', 'submit', 'reset'].includes(type);
  }
  if (el.isContentEditable) return true;
  if (el.closest && el.closest('.monaco-editor') !== null) return true;
  return false;
}

export default function FileManager({ token, onShowToast }) {
  // Navigation & Directory State
  const [currentPath, setCurrentPath] = useState('/root');
  const [history, setHistory] = useState(['/root']);
  const [historyIndex, setHistoryIndex] = useState(0);

  // File Listing State
  const [items, setItems] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [showHidden, setShowHidden] = useState(true);
  const [viewMode, setViewMode] = useState('list'); // 'list' | 'grid'
  const [sortBy, setSortBy] = useState('name');
  const [sortOrder, setSortOrder] = useState('asc');

  // Search & Filter State
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState('');
  const [isRecursiveSearch, setIsRecursiveSearch] = useState(false);
  const [isContentSearch, setIsContentSearch] = useState(false);
  const abortControllerRef = useRef(null);

  // Debounce search query by 300ms
  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedSearchQuery(searchQuery);
    }, 300);
    return () => clearTimeout(handler);
  }, [searchQuery]);

  // Drag & Drop Move Modal State
  const [moveModalState, setMoveModalState] = useState(null); // { sources, destination, conflicts }

  // Selection & Clipboard
  const [selectedItems, setSelectedItems] = useState([]); // Stores an array of file/folder names or paths
  const [clipboard, setClipboard] = useState({ mode: null, items: [] });
  const holdTimeout = useRef(null);

  // Derive selectedPaths from selectedItems for backwards compatibility with batch operations
  const selectedPaths = useMemo(() => {
    const set = new Set();
    for (const it of items) {
      if (selectedItems.includes(it.name) || selectedItems.includes(it.path)) {
        set.add(it.path);
      }
    }
    return set;
  }, [selectedItems, items]);

  const setSelectedPaths = useCallback((updater) => {
    if (typeof updater === 'function') {
      setSelectedItems((prev) => {
        const prevSet = new Set(
          items.filter((i) => prev.includes(i.name) || prev.includes(i.path)).map((i) => i.path)
        );
        const nextSet = updater(prevSet);
        const nextPaths = Array.from(nextSet);
        return items.filter((i) => nextPaths.includes(i.path)).map((i) => i.name);
      });
    } else {
      const arr = Array.from(updater || []);
      setSelectedItems(items.filter((i) => arr.includes(i.path) || arr.includes(i.name)).map((i) => i.name));
    }
  }, [items]);

  // Context Menu State
  const [contextMenu, setContextMenu] = useState(null); // { x, y, targetItem }

  // Modals State
  const [activeEditorFile, setActiveEditorFile] = useState(null);
  const [activeHexFile, setActiveHexFile] = useState(null);
  const [activeImageFile, setActiveImageFile] = useState(null);
  const [activePdfFile, setActivePdfFile] = useState(null);
  const [chmodTargetItem, setChmodTargetItem] = useState(null);
  const [detailsTargetItem, setDetailsTargetItem] = useState(null);
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [isTrashOpen, setIsTrashOpen] = useState(false);
  const [isTasksOpen, setIsTasksOpen] = useState(false);
  const [isKeyboardGuideOpen, setIsKeyboardGuideOpen] = useState(false);
  const [isCopyToOpen, setIsCopyToOpen] = useState(false);
  const [copyToMode, setCopyToMode] = useState('copy'); // 'copy' | 'move'
  const [copyToTarget, setCopyToTarget] = useState([]);
  const [confirmDeletePaths, setConfirmDeletePaths] = useState(null);
  const [activeTasks, setActiveTasks] = useState([]);
  const [trashCount, setTrashCount] = useState(0);

  // Full-Screen & Quick Path / Search Refs
  const [isFullScreen, setIsFullScreen] = useState(false);
  const [quickPathTrigger, setQuickPathTrigger] = useState(0);
  const searchInputRef = useRef(null);

  // Drag-and-Drop File Upload Overlay & Progress Tray State
  const dragCounterRef = useRef(0);
  const [isFileDragActive, setIsFileDragActive] = useState(false);
  const [dropUploads, setDropUploads] = useState([]); // [{ id, uploadId, name, size, progress, status, error }]
  const activeUploadCtrlsRef = useRef(new Map()); // id -> { xhr, cancelled, uploadId }

  // Custom Quick Access Pinned Folders (persisted in localStorage, max 8)
  const [pinnedFolders, setPinnedFolders] = useState(loadPinnedFolders);

  useEffect(() => {
    try {
      localStorage.setItem(QUICK_ACCESS_STORAGE_KEY, JSON.stringify(pinnedFolders));
    } catch {}
  }, [pinnedFolders]);

  const handleTogglePinFolder = useCallback((item) => {
    if (!item || !item.isDirectory || !item.path) return;
    setPinnedFolders((prev) => {
      const exists = prev.some((f) => f.path === item.path);
      if (exists) {
        onShowToast?.(`Removed '${item.name}' from Quick Access`, 'info');
        return prev.filter((f) => f.path !== item.path);
      }
      if (prev.length >= MAX_PINNED_FOLDERS) {
        onShowToast?.(
          `Quick Access limit reached (${MAX_PINNED_FOLDERS}/${MAX_PINNED_FOLDERS}). Unpin a folder first.`,
          'warning'
        );
        return prev;
      }
      onShowToast?.(`Pinned '${item.name}' to Quick Access`, 'success');
      return [...prev, { name: item.name, path: item.path }];
    });
  }, [onShowToast]);

  const handleUnpinFolder = useCallback((folderPath) => {
    setPinnedFolders((prev) => {
      const target = prev.find((f) => f.path === folderPath);
      if (target) {
        onShowToast?.(`Removed '${target.name}' from Quick Access`, 'info');
      }
      return prev.filter((f) => f.path !== folderPath);
    });
  }, [onShowToast]);

  // Conflict Modal State
  const [conflictState, setConflictState] = useState(null); // { conflicts, actionType, sources, destDir }

  // Prompt Modal (Simple custom dialog for Create/Rename)
  const [promptModal, setPromptModal] = useState(null); // { title, placeholder, initialValue, onSubmit }

  // Mobile Drawer & FAB State
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [isFabOpen, setIsFabOpen] = useState(false);

  // Fetch file list with 300ms debounce & AbortController cancellation
  const fetchDirectory = useCallback(async (dirPath) => {
    if (!token) return;

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setIsLoading(true);
    try {
      let url = `/api/files/list?path=${encodeURIComponent(dirPath)}&showHidden=${showHidden}&sortBy=${sortBy}&sortOrder=${sortOrder}`;
      if (debouncedSearchQuery.trim()) {
        url = `/api/files/search?path=${encodeURIComponent(dirPath)}&query=${encodeURIComponent(debouncedSearchQuery)}&recursive=${isRecursiveSearch}&content=${isContentSearch}`;
      }

      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
        signal: controller.signal
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to list directory');

      const newItems = Array.isArray(data.items) ? data.items : Array.isArray(data) ? data : [];
      setItems(newItems);

      // Reconcile selections: preserve existing selections that still exist
      setSelectedItems((prev) => {
        if (!prev || prev.length === 0) return [];
        const validNames = new Set(newItems.map((i) => i.name));
        const validPaths = new Set(newItems.map((i) => i.path));
        return prev.filter((val) => validNames.has(val) || validPaths.has(val));
      });
    } catch (err) {
      if (err.name === 'AbortError') return;
      onShowToast?.(`Error: ${err.message}`, 'error');
    } finally {
      setIsLoading(false);
    }
  }, [token, showHidden, sortBy, sortOrder, debouncedSearchQuery, isRecursiveSearch, isContentSearch, onShowToast]);

  // Load directory on path or filter change
  useEffect(() => {
    fetchDirectory(currentPath);
  }, [currentPath, showHidden, sortBy, sortOrder, debouncedSearchQuery, isRecursiveSearch, isContentSearch, fetchDirectory]);

  // Reset selections ONLY when navigating to a different folder path
  useEffect(() => {
    setSelectedItems([]);
  }, [currentPath]);

  // Safety reset for drag overlay if drag ends outside viewport
  useEffect(() => {
    const resetDrag = () => {
      dragCounterRef.current = 0;
      setIsFileDragActive(false);
    };
    window.addEventListener('dragend', resetDrag);
    return () => window.removeEventListener('dragend', resetDrag);
  }, []);

  // Drag-and-Drop File Upload Handlers (uses XMLHttpRequest for live xhr.upload.onprogress)
  const updateDropUpload = useCallback((id, patch) => {
    setDropUploads((prev) => prev.map((u) => (u.id === id ? { ...u, ...patch } : u)));
  }, []);

  const uploadSingleDroppedFile = useCallback(async (entry, targetDir) => {
    const { id, uploadId, file } = entry;
    const ctrl = { xhr: null, cancelled: false, uploadId };
    activeUploadCtrlsRef.current.set(id, ctrl);

    const totalChunks = Math.max(1, Math.ceil(file.size / DROP_UPLOAD_CHUNK_SIZE));

    try {
      for (let i = 0; i < totalChunks; i++) {
        if (ctrl.cancelled) return false;

        const start = i * DROP_UPLOAD_CHUNK_SIZE;
        const end = Math.min(start + DROP_UPLOAD_CHUNK_SIZE, file.size);
        const blob = file.size > 0 ? file.slice(start, end) : new Blob([]);

        const formData = new FormData();
        formData.append('uploadId', uploadId);
        formData.append('fileId', uploadId);
        formData.append('chunkIndex', String(i));
        formData.append('chunk', blob, file.name);

        await new Promise((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          ctrl.xhr = xhr;

          xhr.open('POST', '/api/files/upload/chunk', true);
          if (token) {
            xhr.setRequestHeader('Authorization', `Bearer ${token}`);
          }

          xhr.upload.onprogress = (ev) => {
            if (ctrl.cancelled) return;
            if (file.size === 0) {
              updateDropUpload(id, { progress: 90 });
              return;
            }
            const loadedInChunk = ev.lengthComputable ? ev.loaded : 0;
            const totalLoaded = Math.min(file.size, start + loadedInChunk);
            const pct = Math.min(99, Math.round((totalLoaded / file.size) * 100));
            updateDropUpload(id, { progress: pct });
          };

          xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300) {
              const pct = Math.min(99, Math.round(((i + 1) / totalChunks) * 99));
              updateDropUpload(id, { progress: pct });
              resolve();
            } else {
              let errText = `Upload failed (HTTP ${xhr.status})`;
              try {
                const parsed = JSON.parse(xhr.responseText);
                if (parsed?.error) errText = parsed.error;
              } catch {}
              reject(new Error(errText));
            }
          };

          xhr.onerror = () => reject(new Error('Network error during upload'));
          xhr.onabort = () => reject(new Error('CANCELLED'));

          xhr.send(formData);
        });
      }

      if (ctrl.cancelled) return false;

      const completeRes = await fetch('/api/files/upload/complete', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          targetDir,
          fileName: file.name,
          uploadId,
          fileId: uploadId,
          totalChunks
        })
      });

      if (!completeRes.ok) {
        let errText = `Failed to finalize upload (HTTP ${completeRes.status})`;
        try {
          const data = await completeRes.json();
          if (data?.error) errText = data.error;
        } catch {}
        throw new Error(errText);
      }

      updateDropUpload(id, { progress: 100, status: 'done', error: null });
      return true;
    } catch (err) {
      if (ctrl.cancelled || err.message === 'CANCELLED') {
        updateDropUpload(id, { status: 'error', error: 'Cancelled' });
        return false;
      }
      updateDropUpload(id, { status: 'error', error: err.message || 'Upload failed' });
      return false;
    } finally {
      activeUploadCtrlsRef.current.delete(id);
    }
  }, [token, updateDropUpload]);

  const handleCancelDropUpload = useCallback((id) => {
    const ctrl = activeUploadCtrlsRef.current.get(id);
    if (ctrl) {
      ctrl.cancelled = true;
      if (ctrl.xhr) {
        try {
          ctrl.xhr.abort();
        } catch {}
      }
      fetch('/api/files/upload/cancel', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ uploadId: ctrl.uploadId, fileId: ctrl.uploadId })
      }).catch(() => {});
    }
    updateDropUpload(id, { status: 'error', error: 'Cancelled' });
  }, [token, updateDropUpload]);

  const handleDismissUploadTray = useCallback(() => {
    for (const [id] of activeUploadCtrlsRef.current.entries()) {
      handleCancelDropUpload(id);
    }
    setDropUploads([]);
  }, [handleCancelDropUpload]);

  const handleFileDragEnter = useCallback((e) => {
    if (isUploadOpen || !hasExternalFiles(e)) return;
    e.preventDefault();
    dragCounterRef.current += 1;
    setIsFileDragActive(true);
  }, [isUploadOpen]);

  const handleFileDragOver = useCallback((e) => {
    if (isUploadOpen || !hasExternalFiles(e)) return;
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = 'copy';
    }
  }, [isUploadOpen]);

  const handleFileDragLeave = useCallback((e) => {
    if (isUploadOpen || !hasExternalFiles(e)) return;
    e.preventDefault();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setIsFileDragActive(false);
    }
  }, [isUploadOpen]);

  const handleFileDrop = useCallback(async (e) => {
    if (isUploadOpen || !hasExternalFiles(e)) return;
    e.preventDefault();
    dragCounterRef.current = 0;
    setIsFileDragActive(false);

    const filesToUpload = [];
    let skippedFolder = false;

    const dtItems = e.dataTransfer?.items;
    if (dtItems && dtItems.length > 0) {
      for (let i = 0; i < dtItems.length; i++) {
        const dtItem = dtItems[i];
        if (dtItem.kind !== 'file') continue;
        const fsEntry = typeof dtItem.webkitGetAsEntry === 'function' ? dtItem.webkitGetAsEntry() : null;
        if (fsEntry && fsEntry.isDirectory) {
          skippedFolder = true;
          continue;
        }
        const f = dtItem.getAsFile();
        if (f) filesToUpload.push(f);
      }
    } else if (e.dataTransfer?.files?.length) {
      for (const f of Array.from(e.dataTransfer.files)) {
        filesToUpload.push(f);
      }
    }

    if (skippedFolder) {
      onShowToast?.('Folder drag-and-drop is not supported — compress to .zip first', 'warning');
    }

    if (filesToUpload.length === 0) return;

    const targetDir = currentPath;
    const batch = filesToUpload.map((file, idx) => {
      const uid = `${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 9)}`;
      return {
        id: uid,
        uploadId: uid,
        name: file.name,
        size: file.size,
        progress: 0,
        status: 'uploading',
        error: null,
        file
      };
    });

    setDropUploads((prev) => [
      ...prev,
      ...batch.map(({ file: _f, ...meta }) => meta)
    ]);

    const results = await Promise.all(
      batch.map((entry) => uploadSingleDroppedFile(entry, targetDir))
    );

    const successCount = results.filter(Boolean).length;
    if (successCount > 0) {
      onShowToast?.(
        `Uploaded ${successCount} file${successCount > 1 ? 's' : ''} to ${targetDir}`,
        'success'
      );
      fetchDirectory(targetDir);
    }
  }, [currentPath, fetchDirectory, isUploadOpen, onShowToast, uploadSingleDroppedFile]);

  // Periodic poll for background tasks & trash count
  useEffect(() => {
    if (!token) return;

    const poll = async () => {
      try {
        const [tasksRes, trashRes] = await Promise.all([
          fetch('/api/files/tasks', { headers: { Authorization: `Bearer ${token}` } }),
          fetch('/api/files/trash', { headers: { Authorization: `Bearer ${token}` } })
        ]);

        if (tasksRes.ok) {
          const tasksData = await tasksRes.json();
          if (Array.isArray(tasksData)) setActiveTasks(tasksData);
        }

        if (trashRes.ok) {
          const trashData = await trashRes.json();
          if (Array.isArray(trashData)) setTrashCount(trashData.length);
        }
      } catch {}
    };

    poll();
    const interval = setInterval(poll, 3000);
    return () => clearInterval(interval);
  }, [token]);

  // Navigation handlers
  const navigateTo = (newPath) => {
    if (newPath === currentPath) return;
    const nextHistory = history.slice(0, historyIndex + 1);
    nextHistory.push(newPath);
    setHistory(nextHistory);
    setHistoryIndex(nextHistory.length - 1);
    setCurrentPath(newPath);
  };

  const handleGoBack = () => {
    if (historyIndex > 0) {
      const newIndex = historyIndex - 1;
      setHistoryIndex(newIndex);
      setCurrentPath(history[newIndex]);
    }
  };

  const handleGoForward = () => {
    if (historyIndex < history.length - 1) {
      const newIndex = historyIndex + 1;
      setHistoryIndex(newIndex);
      setCurrentPath(history[newIndex]);
    }
  };

  const handleGoUp = () => {
    if (currentPath === '/') return;
    const parent = currentPath.split('/').slice(0, -1).join('/') || '/';
    navigateTo(parent);
  };

  // Row Click & Double-Click handlers
  const handleRowClick = (e, item) => {
    e.preventDefault();
    e.stopPropagation();

    if (selectedItems.length > 0) {
      // Mobile smart-toggle or normal Ctrl-click
      handleToggleSelect(item.name, { ctrlKey: true });
    } else if (e.ctrlKey || e.metaKey) {
      handleToggleSelect(item.name, { ctrlKey: true });
    } else {
      // Desktop single click (selects ONLY this item)
      setSelectedItems([item.name]);
    }
  };

  const handleRowDoubleClick = (e, item) => {
    e.preventDefault();
    e.stopPropagation();
    handleOpenItem(item);
  };

  const handleItemClick = handleRowClick;

  const handleTouchStart = (item) => {
    holdTimeout.current = setTimeout(() => {
      if (navigator.vibrate) navigator.vibrate(50); // Haptic feedback
      setSelectedItems((prev) =>
        prev.includes(item.name)
          ? prev.filter((name) => name !== item.name)
          : [...prev, item.name]
      );
    }, 500); // 500ms long hold
  };

  const handleTouchClear = () => {
    if (holdTimeout.current) clearTimeout(holdTimeout.current);
  };

  const handleToggleSelect = (itemOrPath, { shiftKey, ctrlKey, index } = {}) => {
    const it =
      typeof itemOrPath === 'object' && itemOrPath !== null
        ? itemOrPath
        : items.find((i) => i.path === itemOrPath || i.name === itemOrPath);
    const itemName = it ? it.name : itemOrPath;

    setSelectedItems((prev) => {
      if (ctrlKey) {
        return prev.includes(itemName)
          ? prev.filter((name) => name !== itemName)
          : [...prev, itemName];
      } else {
        return [itemName];
      }
    });
  };

  const handleSelectAll = (selectAll) => {
    if (selectAll) {
      setSelectedItems(items.map((i) => i.name));
    } else {
      setSelectedItems([]);
    }
  };

  // Smart Open item (double click or enter)
  const handleOpenItem = (item) => {
    if (!item) return;
    if (item.isDirectory) {
      navigateTo(item.path);
    } else if (isImageFile(item.name)) {
      setActiveImageFile(item.path);
    } else if (isPdfFile(item.name)) {
      setActivePdfFile(item.path);
    } else if (isArchiveFile(item.name)) {
      handleExtract(item);
    } else {
      // Default: Code / Text / Config editor
      setActiveEditorFile(item.path);
    }
  };

  // Smart path navigation for PathAutocomplete address bar
  const handleNavigatePath = async (targetPath, isDirHint) => {
    if (!targetPath) return;
    const cleanPath = targetPath.trim();
    if (!cleanPath) return;

    let isDir = isDirHint;

    // If type not specified, check if trailing slash or probe via list API
    if (isDir === undefined) {
      if (cleanPath.endsWith('/')) {
        isDir = true;
      } else {
        try {
          const res = await fetch(`/api/files/list?path=${encodeURIComponent(cleanPath)}`, {
            headers: { Authorization: `Bearer ${token}` }
          });
          isDir = res.ok;
        } catch {
          isDir = false;
        }
      }
    }

    if (isDir) {
      const normalizedDir = cleanPath.length > 1 && cleanPath.endsWith('/') ? cleanPath.slice(0, -1) : cleanPath;
      if (normalizedDir === currentPath) {
        fetchDirectory(currentPath);
      } else {
        navigateTo(normalizedDir);
      }
    } else {
      // It is a file: extract parent dir and file name
      const cleanFilePath = cleanPath.endsWith('/') ? cleanPath.slice(0, -1) : cleanPath;
      const lastSlashIdx = cleanFilePath.lastIndexOf('/');
      const parentDir = lastSlashIdx <= 0 ? '/' : cleanFilePath.slice(0, lastSlashIdx);
      const fileName = cleanFilePath.slice(lastSlashIdx + 1);

      // Navigate to parent directory if different
      if (parentDir !== currentPath) {
        navigateTo(parentDir);
      }

      // Automatically trigger file preview/editor logic
      handleOpenItem({
        path: cleanFilePath,
        name: fileName,
        isDirectory: false
      });
    }
  };

  // Download item using authenticated fetch & blob
  const handleDownload = async (item) => {
    if (!item || !item.path) return;
    try {
      onShowToast?.(`Preparing download for ${item.name}...`, 'info');
      const res = await fetch(`/api/files/download?path=${encodeURIComponent(item.path)}`, {
        headers: {
          Authorization: `Bearer ${token}`
        }
      });

      if (!res.ok) {
        let errText = `Download failed (HTTP ${res.status})`;
        try {
          const errData = await res.json();
          if (errData?.error) errText = errData.error;
        } catch {}
        throw new Error(errText);
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = item.name || 'download';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      onShowToast?.(`Downloaded ${item.name}`, 'success');
    } catch (err) {
      console.error('Download error:', err);
      onShowToast?.(`Download error: ${err.message}`, 'error');
    }
  };

  // Bulk Download (Single regular file -> direct download; multiple items or directory -> archive bundle)
  const handleBulkDownload = async () => {
    const selected = items.filter((i) => selectedPaths.has(i.path));
    if (selected.length === 0) return;

    if (selected.length === 1 && !selected[0].isDirectory) {
      return handleDownload(selected[0]);
    }

    try {
      const paths = selected.map((i) => i.path);
      onShowToast?.(`Preparing download bundle for ${paths.length} item${paths.length > 1 ? 's' : ''}...`, 'info');
      const res = await fetch('/api/files/download-batch', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ paths })
      });

      if (!res.ok) {
        let errText = `Batch download failed (HTTP ${res.status})`;
        try {
          const errData = await res.json();
          if (errData?.error) errText = errData.error;
        } catch {}
        throw new Error(errText);
      }

      let filename = res.headers.get('X-Archive-Filename') || `nexus-bundle-${paths.length}-items.zip`;
      const disposition = res.headers.get('Content-Disposition') || '';
      const match = disposition.match(/filename="?([^"]+)"?/i);
      if (match && match[1]) filename = match[1];

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      onShowToast?.(`Downloaded ${filename}`, 'success');
    } catch (err) {
      console.error('Batch download error:', err);
      onShowToast?.(`Download error: ${err.message}`, 'error');
    }
  };

  // Duplicate item
  const handleDuplicate = async (item) => {
    try {
      const res = await fetch('/api/files/duplicate', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ path: item.path })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Duplicate failed');
      onShowToast?.(`Duplicated ${item.name}`, 'success');
      fetchDirectory(currentPath);
    } catch (err) {
      onShowToast?.(`Duplicate error: ${err.message}`, 'error');
    }
  };

  // Copy / Cut / Paste
  const handleCopy = (target = null) => {
    let itemsToCopy = [];
    if (Array.isArray(target)) {
      itemsToCopy = target;
    } else if (target && typeof target === 'object' && target.path) {
      itemsToCopy = [target.path];
    } else if (selectedPaths.size > 0) {
      itemsToCopy = Array.from(selectedPaths);
    }
    if (itemsToCopy.length === 0) return;
    setClipboard({ mode: 'copy', items: itemsToCopy });
    onShowToast?.(`Copied ${itemsToCopy.length} item${itemsToCopy.length > 1 ? 's' : ''} to clipboard`, 'info');
  };

  const handleCut = (target = null) => {
    let itemsToCut = [];
    if (Array.isArray(target)) {
      itemsToCut = target;
    } else if (target && typeof target === 'object' && target.path) {
      itemsToCut = [target.path];
    } else if (selectedPaths.size > 0) {
      itemsToCut = Array.from(selectedPaths);
    }
    if (itemsToCut.length === 0) return;
    setClipboard({ mode: 'cut', items: itemsToCut });
    onShowToast?.(`Cut ${itemsToCut.length} item${itemsToCut.length > 1 ? 's' : ''} to clipboard`, 'info');
  };

  const handlePaste = async (destFolder = null) => {
    if (!clipboard.mode || !clipboard.items || clipboard.items.length === 0) return;

    const targetDir = destFolder || currentPath;
    const isCut = clipboard.mode === 'cut';
    const endpoint = isCut ? '/api/files/move' : '/api/files/copy';

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          sources: clipboard.items,
          destinationDir: targetDir
        })
      });

      const data = await res.json();

      if (res.status === 409) {
        // Conflict detected! Open ConflictModal
        setConflictState({
          conflicts: data.conflicts,
          actionType: clipboard.mode,
          sources: clipboard.items,
          destDir: targetDir
        });
        return;
      }

      if (!res.ok) throw new Error(data.error || 'Paste operation failed');

      onShowToast?.(`${isCut ? 'Moved' : 'Copied'} ${clipboard.items.length} item${clipboard.items.length > 1 ? 's' : ''}`, 'success');
      if (isCut) setClipboard({ mode: null, items: [] });
      fetchDirectory(currentPath);
    } catch (err) {
      onShowToast?.(`Paste error: ${err.message}`, 'error');
    }
  };

  const handleResolveConflict = async (resolution) => {
    if (!conflictState) return;
    const { actionType, sources, destDir } = conflictState;
    const isCut = actionType === 'cut';
    const endpoint = isCut ? '/api/files/move' : '/api/files/copy';

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          sources,
          destinationDir: destDir,
          resolution
        })
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Resolved paste failed');

      onShowToast?.(`Completed with ${resolution}`, 'success');
      if (isCut) setClipboard({ mode: null, items: [] });
      setConflictState(null);
      fetchDirectory(currentPath);
    } catch (err) {
      onShowToast?.(`Conflict resolution error: ${err.message}`, 'error');
    }
  };

  // Drag & Drop Move Handlers
  const handleMoveRequest = async (sources, destination) => {
    if (!sources || sources.length === 0 || !destination) return;
    try {
      const res = await fetch('/api/files/move/check', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ sources, destination })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to check move conflicts');

      if (data.invalidMoves && data.invalidMoves.length > 0) {
        onShowToast?.('Cannot move item(s) into itself or its current directory.', 'warning');
      }

      const validSources = sources.filter((s) => !(data.invalidMoves || []).includes(s));
      if (validSources.length === 0) return;

      setMoveModalState({
        sources: validSources,
        destination,
        conflicts: data.conflicts || []
      });
    } catch (err) {
      onShowToast?.(`Move check error: ${err.message}`, 'error');
    }
  };

  const handleConfirmMove = async (conflictStrategy) => {
    if (!moveModalState) return;
    const { sources, destination } = moveModalState;
    try {
      const res = await fetch('/api/files/move', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          sources,
          destination,
          conflictStrategy
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Move operation failed');

      onShowToast?.(`Moved ${sources.length} item${sources.length > 1 ? 's' : ''} to ${destination}`, 'success');
      setMoveModalState(null);
      fetchDirectory(currentPath);
    } catch (err) {
      onShowToast?.(`Move error: ${err.message}`, 'error');
    }
  };

  // Copy To / Move To Dialog Handlers
  const handleOpenCopyTo = (target = null, mode = 'copy') => {
    let itemsToTransfer = [];
    if (Array.isArray(target)) {
      itemsToTransfer = target;
    } else if (target && typeof target === 'object' && target.path) {
      itemsToTransfer = [target.path];
    } else if (selectedPaths.size > 0) {
      itemsToTransfer = Array.from(selectedPaths);
    }
    if (itemsToTransfer.length === 0) return;
    setCopyToMode(mode);
    setCopyToTarget(itemsToTransfer);
    setIsCopyToOpen(true);
  };

  const handleConfirmCopyTo = async (destinationPath) => {
    if (!copyToTarget || copyToTarget.length === 0) return;

    const targetDir = (destinationPath || currentPath).replace(/\/+$/, '') || '/';

    if (copyToMode === 'move') {
      setIsCopyToOpen(false);
      await handleMoveRequest(copyToTarget, targetDir);
      return;
    }

    const res = await fetch('/api/files/copy', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        sources: copyToTarget,
        destinationDir: targetDir
      })
    });

    const data = await res.json();

    if (res.status === 409) {
      // Conflict detected! Open ConflictModal and close CopyToModal
      setIsCopyToOpen(false);
      setConflictState({
        conflicts: data.conflicts,
        actionType: 'copy',
        sources: copyToTarget,
        destDir: targetDir
      });
      return;
    }

    if (!res.ok) throw new Error(data.error || 'Copy operation failed');

    setIsCopyToOpen(false);
    onShowToast?.(`Copied ${copyToTarget.length} item${copyToTarget.length > 1 ? 's' : ''} to ${targetDir}`, 'success');
    fetchDirectory(currentPath);
  };

  // Delete to Trash (POST /api/files/trash)
  const handleTrash = async (target = null) => {
    let paths = [];
    if (Array.isArray(target)) {
      paths = target;
    } else if (target && typeof target === 'object' && target.path) {
      paths = [target.path];
    } else if (selectedPaths.size > 0) {
      paths = Array.from(selectedPaths);
    }
    if (paths.length === 0) return;

    try {
      const res = await fetch('/api/files/trash', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ paths })
      });

      if (!res.ok) {
        let errText = `Trash failed (HTTP ${res.status})`;
        try {
          const data = await res.json();
          if (data?.error) errText = data.error;
        } catch {}
        throw new Error(errText);
      }

      onShowToast?.(`Moved ${paths.length} item${paths.length > 1 ? 's' : ''} to Trash`, 'info');
      setSelectedPaths(new Set());
      fetchDirectory(currentPath);
    } catch (err) {
      onShowToast?.(`Delete error: ${err.message}`, 'error');
    }
  };

  // Permanent Delete (DELETE /api/files) - guarded by ConfirmModal
  const handlePermanentDelete = (target = null) => {
    let paths = [];
    if (Array.isArray(target)) {
      paths = target;
    } else if (target && typeof target === 'object' && target.path) {
      paths = [target.path];
    } else if (selectedPaths.size > 0) {
      paths = Array.from(selectedPaths);
    }
    if (paths.length === 0) return;
    setConfirmDeletePaths(paths);
  };

  const executePermanentDelete = async () => {
    if (!confirmDeletePaths || confirmDeletePaths.length === 0) return;
    const paths = confirmDeletePaths;
    setConfirmDeletePaths(null);

    try {
      const res = await fetch('/api/files', {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ paths })
      });

      if (!res.ok) {
        let errText = `Permanent delete failed (HTTP ${res.status})`;
        try {
          const data = await res.json();
          if (data?.error) errText = data.error;
        } catch {}
        throw new Error(errText);
      }

      onShowToast?.(`Permanently deleted ${paths.length} item${paths.length > 1 ? 's' : ''}`, 'info');
      setSelectedPaths(new Set());
      fetchDirectory(currentPath);
    } catch (err) {
      onShowToast?.(`Delete error: ${err.message}`, 'error');
    }
  };

  // Create Folder Dialog
  const handleCreateFolder = () => {
    setPromptModal({
      title: 'Create New Directory',
      placeholder: 'folder-name',
      initialValue: '',
      onSubmit: async (name) => {
        try {
          const res = await fetch('/api/files/mkdir', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({ path: currentPath, name })
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Mkdir failed');
          onShowToast?.(`Created folder '${name}'`, 'success');
          fetchDirectory(currentPath);
        } catch (err) {
          onShowToast?.(`Mkdir error: ${err.message}`, 'error');
        }
      }
    });
  };

  // Create File Dialog
  const handleCreateFile = () => {
    setPromptModal({
      title: 'Create New File',
      placeholder: 'file.txt',
      initialValue: '',
      onSubmit: async (name) => {
        try {
          const res = await fetch('/api/files/create', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({ path: currentPath, name })
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Create file failed');
          onShowToast?.(`Created file '${name}'`, 'success');
          fetchDirectory(currentPath);
        } catch (err) {
          onShowToast?.(`Create error: ${err.message}`, 'error');
        }
      }
    });
  };

  // Rename Dialog
  const handleRename = (item) => {
    setPromptModal({
      title: `Rename ${item.name}`,
      placeholder: item.name,
      initialValue: item.name,
      onSubmit: async (newName) => {
        try {
          const res = await fetch('/api/files/rename', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({ oldPath: item.path, newName })
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Rename failed');
          onShowToast?.(`Renamed to '${newName}'`, 'success');
          fetchDirectory(currentPath);
        } catch (err) {
          onShowToast?.(`Rename error: ${err.message}`, 'error');
        }
      }
    });
  };

  // Archive / Compress (supports 'tar.gz' and 'zip')
  const handleArchive = async (format = 'tar.gz') => {
    const selected = Array.from(selectedPaths);
    if (selected.length === 0) return;

    const ext = format === 'zip' ? 'zip' : 'tar.gz';
    const baseDir = currentPath === '/' ? '' : currentPath;
    const baseTarget = selected.length === 1 ? selected[0] : `${baseDir}/archive`;
    const targetFile = `${baseTarget}.${ext}`;

    try {
      const res = await fetch('/api/files/archive', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          sources: selected,
          targetFile,
          format: ext
        })
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Archive creation failed');

      onShowToast?.(`Archive (.${ext}) background job started`, 'info');
      setIsTasksOpen(true);
      fetchDirectory(currentPath);
    } catch (err) {
      onShowToast?.(`Archive error: ${err.message}`, 'error');
    }
  };

  // Extract Archive
  const handleExtract = async (item) => {
    if (!item || !item.path) return;
    if (!window.confirm(`Extract "${item.name}" into ${currentPath}?`)) return;

    try {
      const res = await fetch('/api/files/extract', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          archivePath: item.path,
          archiveFile: item.path,
          targetDir: currentPath,
          destinationDir: currentPath
        })
      });

      if (!res.ok) {
        let errText = `Extraction failed (HTTP ${res.status})`;
        try {
          const data = await res.json();
          if (data?.error) errText = data.error;
        } catch {}
        throw new Error(errText);
      }

      onShowToast?.(`Extraction started for ${item.name}`, 'info');
      setIsTasksOpen(true);
      fetchDirectory(currentPath);
    } catch (err) {
      onShowToast?.(`Extract error: ${err.message}`, 'error');
    }
  };

  // Context menu trigger
  const handleContextMenu = (e, item) => {
    if (item && !selectedPaths.has(item.path)) {
      setSelectedPaths(new Set([item.path]));
    }
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      targetItem: item
    });
  };

  // Keyboard Shortcuts Listener
  useEffect(() => {
    const handleKeyDown = (e) => {
      const hasBlockingModal = Boolean(
        activeEditorFile ||
        activeHexFile ||
        activeImageFile ||
        activePdfFile ||
        chmodTargetItem ||
        detailsTargetItem ||
        isUploadOpen ||
        isTrashOpen ||
        isCopyToOpen ||
        conflictState ||
        moveModalState ||
        confirmDeletePaths ||
        promptModal
      );

      if (confirmDeletePaths && e.key === 'Escape') {
        e.preventDefault();
        setConfirmDeletePaths(null);
        return;
      }

      if (hasBlockingModal) return;

      const activeElement = document.activeElement;
      const inTextEntry = isTextEntryElement(activeElement) || isTextEntryElement(e.target);
      const isSearchFocused = Boolean(
        searchInputRef.current &&
        (activeElement === searchInputRef.current || e.target === searchInputRef.current)
      );

      // 1. Alt+R: Toggle search mode between Recursive and Grep (allowed EVEN while search input is focused!)
      if (e.altKey && !e.ctrlKey && !e.metaKey && (e.code === 'KeyR' || e.key.toLowerCase() === 'r')) {
        if (!inTextEntry || isSearchFocused) {
          e.preventDefault();
          if (isContentSearch) {
            setIsContentSearch(false);
            setIsRecursiveSearch(true);
            onShowToast?.('Search mode: Recursive filename search', 'info');
          } else if (isRecursiveSearch) {
            setIsRecursiveSearch(false);
            setIsContentSearch(true);
            onShowToast?.('Search mode: Content Grep search', 'info');
          } else {
            setIsRecursiveSearch(true);
            setIsContentSearch(false);
            onShowToast?.('Search mode: Recursive filename search', 'info');
          }
          return;
        }
      }

      // 2. Ctrl/Cmd+F: Focus Search Bar (intercept browser find while inside File Manager)
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      // 3. Alt+D: Focus and activate Quick Path / Breadcrumb edit mode
      if (e.altKey && !e.ctrlKey && !e.metaKey && (e.code === 'KeyD' || e.key.toLowerCase() === 'd')) {
        e.preventDefault();
        setQuickPathTrigger((c) => c + 1);
        return;
      }

      // 4. Escape inside search input blurs search input
      if (e.key === 'Escape' && isSearchFocused) {
        e.preventDefault();
        searchInputRef.current?.blur();
        return;
      }

      // 5. Active text-entry guard (ignores single-key shortcuts inside inputs, textareas, selects, contentEditable, Monaco)
      if (inTextEntry) return;

      // 6. ? toggles Keyboard Shortcuts Guide even when the guide is currently open
      if (e.key === '?' || (e.shiftKey && e.key === '/')) {
        e.preventDefault();
        setIsKeyboardGuideOpen((prev) => !prev);
        return;
      }

      // If Keyboard Shortcuts Guide is open, let Escape close it and ignore other background keys
      if (isKeyboardGuideOpen) {
        if (e.key === 'Escape') {
          e.preventDefault();
          setIsKeyboardGuideOpen(false);
        }
        return;
      }

      const keyLower = e.key.toLowerCase();
      const noMods = !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;

      // Navigation: Enter to open selected item (prefers the most recently selected item)
      if (e.key === 'Enter' && noMods) {
        let targetItem = null;
        if (selectedItems.length > 0) {
          const lastKey = selectedItems[selectedItems.length - 1];
          targetItem = items.find((i) => i.name === lastKey || i.path === lastKey);
        }
        if (!targetItem && selectedPaths.size > 0) {
          const firstPath = Array.from(selectedPaths)[0];
          targetItem = items.find((i) => i.path === firstPath);
        }
        if (targetItem) {
          e.preventDefault();
          handleOpenItem(targetItem);
        }
        return;
      }

      // Navigation: Alt+ArrowLeft / Alt+ArrowRight / Alt+ArrowUp / Backspace
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        handleGoBack();
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key === 'ArrowRight') {
        e.preventDefault();
        handleGoForward();
        return;
      }
      if ((e.altKey && !e.ctrlKey && !e.metaKey && e.key === 'ArrowUp') || (e.key === 'Backspace' && noMods)) {
        e.preventDefault();
        handleGoUp();
        return;
      }

      // Quick Path: P
      if (keyLower === 'p' && noMods) {
        e.preventDefault();
        setQuickPathTrigger((c) => c + 1);
        return;
      }

      // Focus Search Bar: /
      if (e.key === '/' && noMods) {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      // Create: N (New File) & Shift+N (New Folder)
      if (keyLower === 'n' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        if (e.shiftKey) {
          handleCreateFolder();
        } else {
          handleCreateFile();
        }
        return;
      }

      // View Toggles: V (List/Grid), . or H (Hidden Files), F (Full-Screen)
      if (keyLower === 'v' && noMods) {
        e.preventDefault();
        setViewMode((prev) => (prev === 'list' ? 'grid' : 'list'));
        return;
      }
      if ((e.key === '.' || keyLower === 'h') && noMods) {
        e.preventDefault();
        setShowHidden((prev) => !prev);
        return;
      }
      if (keyLower === 'f' && noMods) {
        e.preventDefault();
        setIsFullScreen((prev) => !prev);
        return;
      }

      // Clipboard & Selection
      if ((e.ctrlKey || e.metaKey) && !e.altKey && keyLower === 'c') {
        e.preventDefault();
        handleCopy();
      } else if ((e.ctrlKey || e.metaKey) && !e.altKey && keyLower === 'x') {
        e.preventDefault();
        handleCut();
      } else if ((e.ctrlKey || e.metaKey) && !e.altKey && keyLower === 'v') {
        e.preventDefault();
        handlePaste();
      } else if ((e.ctrlKey || e.metaKey) && !e.altKey && keyLower === 'a') {
        e.preventDefault();
        handleSelectAll(true);
      } else if (e.key === 'Delete') {
        e.preventDefault();
        if (e.shiftKey) {
          handlePermanentDelete();
        } else {
          handleTrash();
        }
      } else if (e.key === 'F2') {
        e.preventDefault();
        const selected = Array.from(selectedPaths);
        if (selected.length === 1) {
          const item = items.find((i) => i.path === selected[0]);
          if (item) handleRename(item);
        }
      } else if (e.key === 'Escape') {
        if (contextMenu) {
          setContextMenu(null);
        } else if (isFullScreen) {
          setIsFullScreen(false);
        } else {
          setSelectedItems([]);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    selectedItems,
    selectedPaths,
    clipboard,
    items,
    currentPath,
    history,
    historyIndex,
    isRecursiveSearch,
    isContentSearch,
    isFullScreen,
    contextMenu,
    activeEditorFile,
    activeHexFile,
    activeImageFile,
    activePdfFile,
    chmodTargetItem,
    detailsTargetItem,
    isUploadOpen,
    isTrashOpen,
    isCopyToOpen,
    conflictState,
    moveModalState,
    confirmDeletePaths,
    promptModal,
    isKeyboardGuideOpen,
    onShowToast
  ]);

  const selectedItemsList = items.filter((i) => selectedPaths.has(i.path));
  const activeTasksCount = activeTasks.filter((t) => t.status === 'running').length;

  return (
    <div
      onDragEnter={handleFileDragEnter}
      onDragOver={handleFileDragOver}
      onDragLeave={handleFileDragLeave}
      onDrop={handleFileDrop}
      className={
        isFullScreen
          ? 'fixed inset-0 z-40 bg-zinc-50 dark:bg-[#09090b] flex flex-col overflow-hidden'
          : 'relative flex flex-col h-[calc(100vh-140px)] min-h-[580px] bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800/80 rounded-xl overflow-hidden shadow-2xl'
      }
    >
      {/* Drag-and-Drop File Upload Overlay */}
      {isFileDragActive && (
        <div
          className="absolute inset-0 z-40 pointer-events-none flex items-center justify-center p-6 bg-zinc-950/75 backdrop-blur-sm border-2 border-dashed border-emerald-500/80 rounded-xl animate-in fade-in duration-150"
          data-testid="file-drop-overlay"
        >
          <div className="flex flex-col items-center text-center gap-3 px-8 py-6 rounded-2xl bg-zinc-900/90 border border-emerald-500/30 shadow-2xl max-w-md">
            <div className="w-14 h-14 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center">
              <UploadCloud className="w-7 h-7" />
            </div>
            <div className="space-y-1">
              <p className="text-base font-semibold text-white">Drop files to upload</p>
              <p className="text-xs text-zinc-400">
                Release to upload directly into the active directory
              </p>
            </div>
            <div className="px-3 py-1.5 rounded-lg bg-zinc-950/90 border border-zinc-800 font-mono text-xs text-emerald-400 max-w-full truncate">
              {currentPath}
            </div>
          </div>
        </div>
      )}
      {/* Top Action Bar */}
      <FileTopBar
        currentPath={currentPath}
        canGoBack={historyIndex > 0}
        canGoForward={historyIndex < history.length - 1}
        onGoBack={handleGoBack}
        onGoForward={handleGoForward}
        onGoUp={handleGoUp}
        onNavigate={navigateTo}
        onNavigatePath={handleNavigatePath}
        token={token}
        onRefresh={() => fetchDirectory(currentPath)}
        onOpenKeyboardGuide={() => setIsKeyboardGuideOpen(true)}
        onCreateFolder={handleCreateFolder}
        onCreateFile={handleCreateFile}
        onUpload={() => setIsUploadOpen(true)}
        showHidden={showHidden}
        onToggleHidden={() => setShowHidden(!showHidden)}
        viewMode={viewMode}
        onChangeViewMode={setViewMode}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        isRecursiveSearch={isRecursiveSearch}
        onToggleRecursiveSearch={() => setIsRecursiveSearch(!isRecursiveSearch)}
        isContentSearch={isContentSearch}
        onToggleContentSearch={() => setIsContentSearch(!isContentSearch)}
        isLoading={isLoading}
        onToggleSidebar={() => setIsMobileSidebarOpen((v) => !v)}
        selectedCount={selectedItems.length}
        onCopyTo={() => handleOpenCopyTo(null, 'copy')}
        onMoveTo={() => handleOpenCopyTo(null, 'move')}
        onBulkArchive={(format) => handleArchive(format)}
        onBulkDownload={handleBulkDownload}
        onBulkChmod={() => {
          if (selectedItemsList.length > 0) {
            setChmodTargetItem(selectedItemsList);
          }
        }}
        onBulkDelete={() => handlePermanentDelete()}
        onMoveRequest={handleMoveRequest}
        isFullScreen={isFullScreen}
        onToggleFullScreen={() => setIsFullScreen((v) => !v)}
        searchInputRef={searchInputRef}
        quickPathTrigger={quickPathTrigger}
      />

      {/* Main Workspace Body */}
      <div className="flex-1 flex overflow-hidden relative">
        {/* Desktop Left Sidebar (Fixed on left for md and above) */}
        <div className="hidden md:flex h-full shrink-0">
          <FileSidebar
            currentPath={currentPath}
            onNavigate={navigateTo}
            onOpenTrash={() => setIsTrashOpen(true)}
            trashCount={trashCount}
            token={token}
            pinnedFolders={pinnedFolders}
            maxPins={MAX_PINNED_FOLDERS}
            onUnpinFolder={handleUnpinFolder}
          />
        </div>

        {/* Mobile Off-Canvas Sidebar Drawer (< md) */}
        {isMobileSidebarOpen && (
          <div className="fixed inset-0 z-50 md:hidden flex animate-in fade-in duration-150">
            {/* Backdrop blur overlay */}
            <div
              className="fixed inset-0 bg-black/40 dark:bg-black/75 backdrop-blur-sm"
              onClick={() => setIsMobileSidebarOpen(false)}
            />
            {/* Slide-in drawer container */}
            <div className="relative z-10 w-72 max-w-[85vw] h-full shadow-2xl animate-in slide-in-from-left duration-200">
              <FileSidebar
                currentPath={currentPath}
                onNavigate={(p) => {
                  navigateTo(p);
                  setIsMobileSidebarOpen(false);
                }}
                onOpenTrash={() => {
                  setIsTrashOpen(true);
                  setIsMobileSidebarOpen(false);
                }}
                trashCount={trashCount}
                token={token}
                onClose={() => setIsMobileSidebarOpen(false)}
                pinnedFolders={pinnedFolders}
                maxPins={MAX_PINNED_FOLDERS}
                onUnpinFolder={handleUnpinFolder}
              />
            </div>
          </div>
        )}

        {/* File Table / Grid */}
        <FileTable
          items={items}
          viewMode={viewMode}
          selectedItems={selectedItems}
          setSelectedItems={setSelectedItems}
          selectedPaths={selectedPaths}
          onToggleSelect={handleToggleSelect}
          onSelectAll={handleSelectAll}
          onOpenItem={handleOpenItem}
          onRowClick={handleRowClick}
          onRowDoubleClick={handleRowDoubleClick}
          onItemClick={handleItemClick}
          onTouchStart={handleTouchStart}
          onTouchClear={handleTouchClear}
          onContextMenu={handleContextMenu}
          sortBy={sortBy}
          sortOrder={sortOrder}
          onSortChange={(col) => {
            if (sortBy === col) {
              setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc');
            } else {
              setSortBy(col);
              setSortOrder('asc');
            }
          }}
          clipboard={clipboard}
          onMoveRequest={handleMoveRequest}
          currentPath={currentPath}
        />

        {/* Mobile Floating Action Button (FAB) Speed-Dial */}
        <div className="md:hidden">
          {/* Backdrop for open speed dial */}
          {isFabOpen && (
            <div
              className="fixed inset-0 z-40 bg-black/40 dark:bg-black/60 backdrop-blur-sm animate-in fade-in duration-150"
              onClick={() => setIsFabOpen(false)}
            />
          )}

          {/* Speed Dial Menu Items */}
          {isFabOpen && (
            <div className="fixed bottom-24 right-6 z-50 flex flex-col items-end gap-3 animate-in slide-in-from-bottom-4 duration-150 select-none">
              {selectedItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setIsFabOpen(false);
                    handleOpenCopyTo();
                  }}
                  className="flex items-center gap-3 px-4 py-3 bg-blue-600 text-white rounded-full shadow-2xl text-xs font-medium active:scale-95 transition-transform min-h-[44px]"
                >
                  <span className="font-semibold text-white">Copy To ({selectedItems.length})</span>
                  <div className="w-8 h-8 rounded-full bg-white/20 text-white flex items-center justify-center">
                    <FolderInput className="w-4 h-4" />
                  </div>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setIsFabOpen(false);
                  handleCreateFolder();
                }}
                className="flex items-center gap-3 px-4 py-3 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700/80 text-zinc-800 dark:text-zinc-100 rounded-full shadow-2xl text-xs font-medium active:scale-95 transition-transform min-h-[44px]"
              >
                <span className="font-semibold text-zinc-800 dark:text-zinc-200">New Folder</span>
                <div className="w-8 h-8 rounded-full bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                  <FolderPlus className="w-4 h-4" />
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsFabOpen(false);
                  handleCreateFile();
                }}
                className="flex items-center gap-3 px-4 py-3 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700/80 text-zinc-800 dark:text-zinc-100 rounded-full shadow-2xl text-xs font-medium active:scale-95 transition-transform min-h-[44px]"
              >
                <span className="font-semibold text-zinc-800 dark:text-zinc-200">New File</span>
                <div className="w-8 h-8 rounded-full bg-blue-500/20 text-blue-500 dark:text-blue-400 flex items-center justify-center">
                  <FilePlus className="w-4 h-4" />
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsFabOpen(false);
                  setIsUploadOpen(true);
                }}
                className="flex items-center gap-3 px-4 py-3 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700/80 text-zinc-800 dark:text-zinc-100 rounded-full shadow-2xl text-xs font-medium active:scale-95 transition-transform min-h-[44px]"
              >
                <span className="font-semibold text-zinc-800 dark:text-zinc-200">Upload Files</span>
                <div className="w-8 h-8 rounded-full bg-purple-500/20 text-purple-500 dark:text-purple-400 flex items-center justify-center">
                  <UploadCloud className="w-4 h-4" />
                </div>
              </button>
            </div>
          )}

          {/* Primary Floating Action Trigger */}
          <button
            type="button"
            onClick={() => setIsFabOpen((v) => !v)}
            className={`fixed bottom-6 right-6 z-50 w-14 h-14 rounded-full flex items-center justify-center shadow-[0_4px_25px_rgba(16,185,129,0.45)] transition-all duration-200 active:scale-95 ${
              isFabOpen
                ? 'bg-zinc-800 text-zinc-200 border border-zinc-700 rotate-45'
                : 'bg-emerald-500 text-black rotate-0 hover:bg-emerald-400'
            }`}
            aria-label="Create or Upload"
            title="Create or Upload"
          >
            <Plus className="w-7 h-7 stroke-[2.5]" />
          </button>
        </div>
      </div>

      {/* Bottom Status Bar */}
      <FileStatusBar
        totalItems={items.length}
        selectedItems={selectedItemsList}
        activeTasksCount={activeTasksCount}
        onOpenTasks={() => setIsTasksOpen(true)}
        onOpenKeyboardGuide={() => setIsKeyboardGuideOpen(true)}
        clipboard={clipboard}
      />

      {/* Global Right-Click Context Menu */}
      {contextMenu && (
        <FileContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          targetItem={contextMenu.targetItem}
          selectedItems={selectedItemsList}
          clipboard={clipboard}
          onClose={() => setContextMenu(null)}
          onOpenItem={handleOpenItem}
          onEditItem={(it) => setActiveEditorFile(it.path)}
          onViewHex={(it) => setActiveHexFile(it.path)}
          onDownload={handleDownload}
          onCopy={(target) => handleCopy(target)}
          onCopyTo={(target) => handleOpenCopyTo(target)}
          onCut={(target) => handleCut(target)}
          onPaste={(destFolder) => handlePaste(destFolder)}
          onDuplicate={handleDuplicate}
          onRename={handleRename}
          onChmod={(it) => setChmodTargetItem(it)}
          onArchive={() => handleArchive('tar.gz')}
          onExtract={handleExtract}
          onTrash={(target) => handleTrash(target)}
          onPermanentDelete={(target) => handlePermanentDelete(target)}
          onCreateFolder={handleCreateFolder}
          onCreateFile={handleCreateFile}
          onRefresh={() => fetchDirectory(currentPath)}
          onDetails={(it) => setDetailsTargetItem(it)}
          isPinned={Boolean(
            contextMenu.targetItem?.isDirectory &&
            pinnedFolders.some((f) => f.path === contextMenu.targetItem.path)
          )}
          onTogglePin={handleTogglePinFolder}
          pinnedCount={pinnedFolders.length}
          maxPins={MAX_PINNED_FOLDERS}
        />
      )}

      {/* Monaco Code Editor Modal */}
      {activeEditorFile && (
        <CodeEditorModal
          filePath={activeEditorFile}
          token={token}
          onClose={() => {
            setActiveEditorFile(null);
            fetchDirectory(currentPath);
          }}
          onShowToast={onShowToast}
        />
      )}

      {/* Hex Dump Viewer Modal */}
      {activeHexFile && (
        <HexViewerModal
          filePath={activeHexFile}
          token={token}
          onClose={() => setActiveHexFile(null)}
        />
      )}

      {/* Responsive Image Previewer Modal */}
      {activeImageFile && (
        <ImageViewerModal
          filePath={activeImageFile}
          token={token}
          onClose={() => setActiveImageFile(null)}
          onShowToast={onShowToast}
        />
      )}

      {/* Universal PDF Viewer Modal */}
      {activePdfFile && (
        <PdfViewerModal
          filePath={activePdfFile}
          token={token}
          onClose={() => setActivePdfFile(null)}
          onShowToast={onShowToast}
        />
      )}

      {/* File / Folder Details Modal */}
      {detailsTargetItem && (
        <FileDetailsModal
          item={detailsTargetItem}
          token={token}
          onClose={() => setDetailsTargetItem(null)}
          onShowToast={onShowToast}
        />
      )}

      {/* Chmod Permissions Modal (Single or Bulk) */}
      {chmodTargetItem && (
        <ChmodModal
          item={Array.isArray(chmodTargetItem) ? chmodTargetItem[0] : chmodTargetItem}
          items={Array.isArray(chmodTargetItem) ? chmodTargetItem : [chmodTargetItem]}
          token={token}
          onClose={() => setChmodTargetItem(null)}
          onSuccess={() => fetchDirectory(currentPath)}
          onShowToast={onShowToast}
        />
      )}

      {/* Conflict Resolution Modal */}
      {conflictState && (
        <ConflictModal
          conflicts={conflictState.conflicts}
          actionType={conflictState.actionType}
          onResolve={handleResolveConflict}
          onClose={() => setConflictState(null)}
        />
      )}

      {/* Drag & Drop Move Confirmation Modal */}
      {moveModalState && (
        <MoveConfirmModal
          sources={moveModalState.sources}
          destination={moveModalState.destination}
          conflicts={moveModalState.conflicts}
          onConfirm={handleConfirmMove}
          onClose={() => setMoveModalState(null)}
        />
      )}

      {/* Copy To / Move To Destination Modal */}
      {isCopyToOpen && (
        <CopyToModal
          isOpen={isCopyToOpen}
          onClose={() => setIsCopyToOpen(false)}
          itemsToCopy={copyToTarget || []}
          currentPath={currentPath}
          token={token}
          onConfirm={handleConfirmCopyTo}
          mode={copyToMode}
        />
      )}

      {/* Destructive Delete Confirmation Modal */}
      <ConfirmModal
        isOpen={Boolean(confirmDeletePaths && confirmDeletePaths.length > 0)}
        title="Delete Selected Permanently"
        message={
          confirmDeletePaths?.length === 1
            ? `Permanently delete "${confirmDeletePaths[0].split('/').pop() || confirmDeletePaths[0]}"? This action cannot be undone.`
            : `Permanently delete ${confirmDeletePaths?.length || 0} selected items? This action cannot be undone.`
        }
        confirmText="Delete Permanently"
        danger={true}
        onConfirm={executePermanentDelete}
        onCancel={() => setConfirmDeletePaths(null)}
      />

      {/* Chunked Upload Modal */}
      {isUploadOpen && (
        <UploadModal
          targetDir={currentPath}
          token={token}
          onClose={() => setIsUploadOpen(false)}
          onSuccess={() => fetchDirectory(currentPath)}
          onShowToast={onShowToast}
        />
      )}

      {/* Recycle Bin Modal */}
      <TrashModal
        token={token}
        isOpen={isTrashOpen}
        onClose={() => setIsTrashOpen(false)}
        onTrashUpdated={() => fetchDirectory(currentPath)}
        onShowToast={onShowToast}
      />

      {/* Background Tasks Monitor */}
      <TaskPopover
        tasks={activeTasks}
        isOpen={isTasksOpen}
        onClose={() => setIsTasksOpen(false)}
      />

      {/* Simple Prompt Dialog for Folder / File / Rename */}
      {promptModal && (
        <div className="fixed inset-0 z-50 bg-black/50 dark:bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 select-none">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const val = e.target.elements.val.value.trim();
              if (val) promptModal.onSubmit(val);
              setPromptModal(null);
            }}
            className="bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-xl max-w-sm w-full p-5 space-y-4 shadow-2xl"
          >
            <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">{promptModal.title}</h3>
            <input
              name="val"
              defaultValue={promptModal.initialValue}
              placeholder={promptModal.placeholder}
              autoFocus
              className="w-full bg-zinc-50 dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded-lg px-3 py-2 text-xs text-zinc-900 dark:text-zinc-100 font-mono outline-none focus:border-emerald-500"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPromptModal(null)}
                className="px-3 py-1.5 bg-zinc-100 dark:bg-zinc-900 hover:bg-zinc-200 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-400 border border-zinc-200 dark:border-zinc-800 rounded text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded text-xs font-medium"
              >
                Confirm
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Keyboard Shortcuts Guide Modal */}
      <KeyboardShortcutsModal
        isOpen={isKeyboardGuideOpen}
        onClose={() => setIsKeyboardGuideOpen(false)}
      />

      {/* Bottom-Right Drag-and-Drop Upload Progress Tray */}
      {dropUploads.length > 0 && (
        <div
          className="fixed bottom-4 right-4 z-50 w-80 sm:w-96 max-w-[calc(100vw-2rem)] bg-white/95 dark:bg-zinc-950/95 backdrop-blur-md border border-zinc-200 dark:border-zinc-800 rounded-xl shadow-2xl overflow-hidden animate-in slide-in-from-bottom-4 fade-in duration-150"
          data-testid="upload-progress-tray"
        >
          <div className="px-3.5 py-2.5 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/90 dark:bg-zinc-900/60 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <UploadCloud className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                {dropUploads.some((u) => u.status === 'uploading')
                  ? `Uploading ${dropUploads.filter((u) => u.status === 'uploading').length} file${
                      dropUploads.filter((u) => u.status === 'uploading').length > 1 ? 's' : ''
                    }...`
                  : `Uploads complete (${dropUploads.filter((u) => u.status === 'done').length}/${dropUploads.length})`}
              </span>
            </div>
            <button
              type="button"
              onClick={handleDismissUploadTray}
              title={
                dropUploads.some((u) => u.status === 'uploading')
                  ? 'Cancel all & close'
                  : 'Dismiss upload tray'
              }
              aria-label="Dismiss upload tray"
              className="p-1 rounded-md text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-200/70 dark:hover:bg-zinc-800 transition-colors shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="max-h-60 overflow-y-auto divide-y divide-zinc-200/70 dark:divide-zinc-800/70">
            {dropUploads.map((item) => (
              <div key={item.id} className="px-3.5 py-2.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {item.status === 'uploading' && (
                      <Loader2 className="w-3.5 h-3.5 text-emerald-500 animate-spin shrink-0" />
                    )}
                    {item.status === 'done' && (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    )}
                    {item.status === 'error' && (
                      <AlertCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                    )}
                    <span
                      className="text-xs font-medium text-zinc-800 dark:text-zinc-200 truncate"
                      title={item.name}
                    >
                      {item.name}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                      {item.status === 'error' ? 'Failed' : `${item.progress}%`}
                    </span>
                    {item.status === 'uploading' ? (
                      <button
                        type="button"
                        onClick={() => handleCancelDropUpload(item.id)}
                        title="Cancel upload"
                        className="px-1.5 py-0.5 rounded text-[10px] font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 transition-colors"
                      >
                        Cancel
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          setDropUploads((prev) => prev.filter((u) => u.id !== item.id))
                        }
                        title="Remove"
                        className="p-0.5 rounded text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 transition-colors"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Progress Bar */}
                <div className="w-full h-1.5 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-150 ${
                      item.status === 'error'
                        ? 'bg-rose-500'
                        : item.status === 'done'
                        ? 'bg-emerald-500'
                        : 'bg-emerald-500'
                    }`}
                    style={{ width: `${item.progress}%` }}
                  />
                </div>

                {item.error && (
                  <p className="text-[10px] text-rose-600 dark:text-rose-400 truncate">
                    {item.error}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

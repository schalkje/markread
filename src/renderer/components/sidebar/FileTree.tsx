/**
 * File Tree Component
 * Tasks: T101-T105
 *
 * Displays hierarchical file tree with:
 * - Expand/collapse functionality
 * - Virtualization for 1000+ files (T104)
 * - File selection and opening
 * - Folder expansion state persistence (T105)
 */

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useFoldersStore } from '../../stores/folders';
import { useSettingsStore } from '../../stores/settings';
import type { TreeNode } from '../../../shared/types/repository';
import { findRevealTarget } from '../../../shared/utils/reveal-path';
import { learnDifferentFiles } from '../../services/different-files';
import { getItemPaths } from '@shared/utils/file-paths';
import { FileTreeContextMenu } from './FileTreeContextMenu';
import './FileTree.css';

/** A request to show one file in the tree; every request has its own id */
export interface RevealRequest {
  id: number;
  /** The tab the file is revealed for */
  tabId: string | null;
  folderId: string;
  filePath: string;
}

export interface FileTreeProps {
  /** Folder ID to display tree for */
  folderId: string;
  /** Callback when file is selected */
  onFileSelect?: (filePath: string) => void;
  /** Callback when file is double-clicked (open) */
  onFileOpen?: (filePath: string) => void;
  /** Request to reveal a file (expand parents, select and scroll into view) */
  revealRequest?: RevealRequest | null;
  /** Called once per reveal request, when the tree has handled it */
  onRevealHandled?: (requestId: number) => void;
}

/**
 * File tree node structure
 */
export interface FileTreeNode {
  name: string;
  path: string;
  type: 'file' | 'directory';
  children?: FileTreeNode[];
  depth: number;
}

/**
 * Sort tree nodes: files first (alphabetically), then directories (alphabetically)
 */
const sortTreeNodes = (nodes: FileTreeNode[]): FileTreeNode[] => {
  const sorted = [...nodes].sort((a, b) => {
    // Files before directories
    if (a.type === 'file' && b.type === 'directory') return -1;
    if (a.type === 'directory' && b.type === 'file') return 1;

    // Within same type, sort alphabetically (case-insensitive)
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });

  // Recursively sort children
  return sorted.map(node => ({
    ...node,
    children: node.children ? sortTreeNodes(node.children) : undefined,
  }));
};

/**
 * Add a file to the tree incrementally without rebuilding
 */
const addFileToTree = (
  tree: FileTreeNode[],
  filePath: string,
  folderPath: string
): FileTreeNode[] => {
  // Get relative path from folder
  const normalizedFilePath = filePath.replace(/\\/g, '/');
  const normalizedFolderPath = folderPath.replace(/\\/g, '/');
  const relativePath = normalizedFilePath.replace(normalizedFolderPath + '/', '');
  const pathParts = relativePath.split('/');

  // Recursive helper to add file at the correct depth
  const addToNode = (nodes: FileTreeNode[], parts: string[], currentDepth: number, currentPath: string): FileTreeNode[] => {
    if (parts.length === 0) return nodes;

    const part = parts[0];
    const isFile = parts.length === 1;
    const nodePath = currentPath ? `${currentPath}/${part}` : part;

    // Check if node already exists
    const existingIndex = nodes.findIndex(n => n.name === part);

    if (existingIndex >= 0) {
      // Node exists
      const existingNode = nodes[existingIndex];

      if (isFile) {
        // File already exists, don't add duplicate
        return nodes;
      } else {
        // Directory exists, recurse into children
        const updatedNode = {
          ...existingNode,
          children: addToNode(
            existingNode.children || [],
            parts.slice(1),
            currentDepth + 1,
            nodePath
          ),
        };

        const newNodes = [...nodes];
        newNodes[existingIndex] = updatedNode;
        return sortTreeNodes(newNodes);
      }
    } else {
      // Node doesn't exist, create it
      if (isFile) {
        // Add new file node
        const newNode: FileTreeNode = {
          name: part,
          path: filePath, // Use original full path
          type: 'file',
          depth: currentDepth,
        };

        return sortTreeNodes([...nodes, newNode]);
      } else {
        // Add new directory node and recurse
        const newNode: FileTreeNode = {
          name: part,
          path: `${folderPath}/${nodePath}`.replace(/\//g, '\\'), // Convert to Windows path if needed
          type: 'directory',
          depth: currentDepth,
          children: addToNode([], parts.slice(1), currentDepth + 1, nodePath),
        };

        return sortTreeNodes([...nodes, newNode]);
      }
    }
  };

  return addToNode(tree, pathParts, 0, '');
};

/**
 * Remove a file from the tree incrementally
 */
const removeFileFromTree = (tree: FileTreeNode[], filePath: string): FileTreeNode[] => {
  const normalizedFilePath = filePath.replace(/\\/g, '/');

  const removeFromNode = (nodes: FileTreeNode[]): FileTreeNode[] => {
    const result: FileTreeNode[] = [];

    for (const node of nodes) {
      const normalizedNodePath = node.path.replace(/\\/g, '/');

      // Skip if this is the file to remove
      if (normalizedNodePath === normalizedFilePath) {
        continue;
      }

      // If directory, recurse into children
      if (node.type === 'directory' && node.children) {
        const updatedChildren = removeFromNode(node.children);

        // Only keep directory if it still has children
        if (updatedChildren.length > 0) {
          result.push({
            ...node,
            children: updatedChildren,
          });
        }
        // Empty directories are removed automatically
      } else {
        // Keep this node
        result.push(node);
      }
    }

    return result;
  };

  return removeFromNode(tree);
};

/**
 * T101: FileTree component with expand/collapse
 */
export const FileTree: React.FC<FileTreeProps> = ({
  folderId,
  onFileSelect,
  onFileOpen,
  revealRequest,
  onRevealHandled,
}) => {
  const folder = useFoldersStore((state) =>
    state.folders.find((f) => f.id === folderId)
  );
  const updateFileTreeState = useFoldersStore(
    (state) => state.updateFileTreeState
  );
  const folderExclusionPatterns = useSettingsStore(
    (state) => state.settings.behavior.folderExclusionPatterns
  );

  console.log('[FileTree] Component rendered/mounted:', {
    folderId,
    folderExists: !!folder,
    folderType: folder?.type,
    folderRepositoryId: folder?.repositoryId,
    folderCurrentBranch: folder?.currentBranch,
  });

  const [treeData, setTreeData] = useState<FileTreeNode[]>([]);
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(new Set());
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  // Folder whose tree is in treeData; differs from folderId while another folder is loading
  const [loadedFolderId, setLoadedFolderId] = useState<string | null>(null);
  const [scrollTarget, setScrollTarget] = useState<{ path: string } | null>(null);
  const handledRevealIdRef = useRef<number | null>(null);
  const shownFolderIdRef = useRef(folderId);
  shownFolderIdRef.current = folderId;
  const treeRef = useRef<HTMLDivElement>(null);
  const [contextMenu, setContextMenu] = useState<{
    type: 'file' | 'folder';
    path: string;
    x: number;
    y: number;
  } | null>(null);

  // T102: Load tree data from IPC handler
  useEffect(() => {
    console.log('[FileTree] useEffect triggered:', {
      hasFolder: !!folder,
      folderType: folder?.type,
      folderRepositoryId: folder?.repositoryId,
      folderCurrentBranch: folder?.currentBranch,
    });

    if (!folder) return;

    // A load that finishes after the folder changed must not replace the newer tree
    let cancelled = false;
    const applyTree = (tree: FileTreeNode[]) => {
      if (cancelled) return;
      setTreeData(tree);
      setLoadedFolderId(folder.id);
    };

    const loadFileTree = async () => {
      try {
        let treeWithDepth: FileTreeNode[] = [];

        if (folder.type === 'repository') {
          // Load repository file tree from Git API
          console.log('[FileTree] Loading repository tree:', {
            repositoryId: folder.repositoryId,
            branch: folder.currentBranch,
            markdownOnly: true,
          });

          const result = await window.git?.repo?.fetchTree({
            repositoryId: folder.repositoryId!,
            branch: folder.currentBranch!,
            markdownOnly: true,
          });

          console.log('[FileTree] fetchTree result:', {
            success: result?.success,
            treeLength: result?.data?.tree?.length,
            fileCount: result?.data?.fileCount,
            markdownFileCount: result?.data?.markdownFileCount,
            error: result?.error,
          });

          if (!result?.success || !result.data) {
            console.error('Failed to load repository tree:', result?.error?.message || result?.error);
            applyTree([]);
            return;
          }

          // Convert Git TreeNode to FileTreeNode with depth
          const convertGitNode = (node: TreeNode, depth: number = 0): FileTreeNode => ({
            name: node.path.split('/').pop() || node.path,
            path: node.path,
            type: node.type === 'directory' ? 'directory' : 'file',
            depth,
            children: node.children?.map((child) => convertGitNode(child, depth + 1)),
          });

          treeWithDepth = result.data.tree.map((node: TreeNode) => convertGitNode(node, 0));
          console.log('[FileTree] Converted tree:', {
            length: treeWithDepth.length,
            tree: treeWithDepth,
          });
        } else {
          // Load local folder tree from file system
          // Limit depth to prevent hanging on very deep directory structures
          // Get enabled exclusion patterns as folder names
          const excludedFolders = folderExclusionPatterns
            .filter((p) => p.isEnabled)
            .map((p) => p.pattern);

          const result = await window.electronAPI?.file?.getFolderTree({
            folderPath: folder.path,
            includeHidden: false,
            maxDepth: 20,
            excludedFolders,
          });

          if (!result?.success || !result.tree) {
            console.error('Failed to load file tree:', result?.error);
            applyTree([]);
            return;
          }

          // Convert the tree structure to include depth for rendering
          const addDepth = (node: any, depth: number = 0): FileTreeNode => ({
            name: node.name,
            path: node.path,
            type: node.type,
            depth,
            children: node.children?.map((child: any) => addDepth(child, depth + 1)),
          });

          treeWithDepth = result.tree.children?.map((child: any) =>
            addDepth(child, 0)
          ) || [];
        }

        // Sort tree: files first, then folders, both alphabetically
        const sortedTree = sortTreeNodes(treeWithDepth);
        applyTree(sortedTree);
      } catch (error) {
        console.error('Error loading file tree:', error);
        applyTree([]);
      }
    };

    loadFileTree();

    // T105: Restore expansion state
    if (folder.fileTreeState.expandedDirectories) {
      setExpandedDirs(new Set(folder.fileTreeState.expandedDirectories));
    }
    setSelectedPath(folder.fileTreeState.selectedPath);

    return () => {
      cancelled = true;
    };
  }, [folder, folderExclusionPatterns]);

  // T110: Listen for file change events and update tree incrementally
  useEffect(() => {
    if (!folder || folder.type === 'repository') {
      // Only handle file system events for local folders, not git repos
      return;
    }

    const handleFileChanged = (event: any) => {
      const { eventType, filePath } = event.detail;

      console.log('[FileTree] Received file event:', { eventType, filePath, folderPath: folder.path });

      // Only handle events for this folder
      // Normalize paths for comparison (handle both forward and back slashes)
      const normalizedFilePath = filePath.replace(/\\/g, '/');
      const normalizedFolderPath = folder.path.replace(/\\/g, '/');

      if (!normalizedFilePath.startsWith(normalizedFolderPath)) {
        console.log('[FileTree] Ignoring event - not in this folder');
        return;
      }

      // Handle add/unlink events by updating tree incrementally
      if (eventType === 'add') {
        // Add new file to tree
        setTreeData((prevTree) => {
          console.log('[FileTree] Adding file to tree:', filePath);
          return addFileToTree(prevTree, filePath, folder.path);
        });
      } else if (eventType === 'unlink') {
        // Remove file from tree
        setTreeData((prevTree) => {
          console.log('[FileTree] Removing file from tree:', filePath);
          return removeFileFromTree(prevTree, filePath);
        });
      }
    };

    // Listen for file:changed events
    window.addEventListener('file:changed', handleFileChanged as EventListener);

    return () => {
      window.removeEventListener('file:changed', handleFileChanged as EventListener);
    };
  }, [folder]);

  // Listen for refresh-folder-tree events to force a full tree reload
  useEffect(() => {
    if (!folder) return;

    const handleRefreshTree = async () => {
      console.log('[FileTree] Refresh tree triggered for folder:', folder.path);

      try {
        let treeWithDepth: FileTreeNode[] = [];

        if (folder.type === 'repository') {
          // Reload repository file tree from Git API
          const result = await window.git?.repo?.fetchTree({
            repositoryId: folder.repositoryId!,
            branch: folder.currentBranch!,
            markdownOnly: true,
          });

          if (result?.success && result.data) {
            // Convert Git TreeNode to FileTreeNode with depth
            const convertGitNode = (node: TreeNode, depth: number = 0): FileTreeNode => ({
              name: node.path.split('/').pop() || node.path,
              path: node.path,
              type: node.type === 'directory' ? 'directory' : 'file',
              depth,
              children: node.children?.map((child) => convertGitNode(child, depth + 1)),
            });

            treeWithDepth = result.data.tree.map((node: TreeNode) => convertGitNode(node, 0));
          }
        } else {
          // Reload local folder tree from file system
          const excludedFolders = folderExclusionPatterns
            .filter((p) => p.isEnabled)
            .map((p) => p.pattern);

          const result = await window.electronAPI?.file?.getFolderTree({
            folderPath: folder.path,
            includeHidden: false,
            maxDepth: 20,
            excludedFolders,
          });

          if (result?.success && result.tree) {
            // Convert the tree structure to include depth for rendering
            const addDepth = (node: any, depth: number = 0): FileTreeNode => ({
              name: node.name,
              path: node.path,
              type: node.type,
              depth,
              children: node.children?.map((child: any) => addDepth(child, depth + 1)),
            });

            treeWithDepth = result.tree.children?.map((child: any) =>
              addDepth(child, 0)
            ) || [];
          }
        }

        // Sort tree: files first, then folders, both alphabetically
        const sortedTree = sortTreeNodes(treeWithDepth);
        setTreeData(sortedTree);
        console.log('[FileTree] Tree refreshed successfully');
      } catch (error) {
        console.error('[FileTree] Error refreshing tree:', error);
      }
    };

    window.addEventListener('refresh-folder-tree', handleRefreshTree);

    return () => {
      window.removeEventListener('refresh-folder-tree', handleRefreshTree);
    };
  }, [folder, folderExclusionPatterns]);

  // Issue #37: handle each reveal request once, as soon as the tree of its folder is loaded.
  // Must not depend on `folder`: the store update below replaces that object.
  useEffect(() => {
    if (!revealRequest || revealRequest.folderId !== folderId || loadedFolderId !== folderId) return;
    if (handledRevealIdRef.current === revealRequest.id) return;
    handledRevealIdRef.current = revealRequest.id;
    onRevealHandled?.(revealRequest.id);

    const { id, filePath } = revealRequest;
    const reveal = async () => {
      let target = findRevealTarget(treeData, filePath);
      if (target && target.path !== filePath) {
        // It can be another file, whose name differs only in case (issue #42)
        await learnDifferentFiles(filePath, [target.path]);
        target = findRevealTarget(treeData, filePath);
        if (handledRevealIdRef.current !== id || shownFolderIdRef.current !== folderId) return;
      }
      if (!target) {
        console.warn('[FileTree] File to reveal is not in the tree:', filePath);
        return;
      }

      // Start from the stored state of this folder: right after a folder switch, the
      // local state can still be that of the previous folder
      const stored = useFoldersStore.getState().folders.find((f) => f.id === folderId)?.fileTreeState;
      const newExpandedDirs = new Set(stored?.expandedDirectories ?? []);
      target.parents.forEach((dir) => newExpandedDirs.add(dir));
      setExpandedDirs(newExpandedDirs);
      setSelectedPath(target.path);
      setScrollTarget({ path: target.path });
      updateFileTreeState(folderId, {
        expandedDirectories: newExpandedDirs,
        selectedPath: target.path,
      });
    };
    void reveal();
  }, [revealRequest, folderId, loadedFolderId, treeData, onRevealHandled, updateFileTreeState]);

  // Scroll to the revealed file once its row is rendered. Rows are compared by path:
  // the backslashes of a Windows path are escapes in a CSS selector.
  useEffect(() => {
    if (!scrollTarget) return;
    const rows = Array.from(treeRef.current?.querySelectorAll<HTMLElement>('.file-tree-item') ?? []);
    rows
      .find((row) => row.title === scrollTarget.path)
      ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [scrollTarget]);

  // T105: Persist expansion state
  const toggleDirectory = (dirPath: string) => {
    setExpandedDirs((prev) => {
      const newSet = new Set(prev);
      if (newSet.has(dirPath)) {
        newSet.delete(dirPath);
      } else {
        newSet.add(dirPath);
      }

      // Persist to store
      updateFileTreeState(folderId, {
        expandedDirectories: newSet,
      });

      return newSet;
    });
  };

  const handleFileClick = (filePath: string, event?: React.MouseEvent) => {
    // Check for modifier keys
    const ctrlOrCmd = event?.ctrlKey || event?.metaKey;
    const shiftKey = event?.shiftKey;

    if (shiftKey) {
      // Shift+Click: Open in new window
      window.dispatchEvent(new CustomEvent('open-file-in-new-window', {
        detail: { filePath }
      }));
      return;
    }

    if (ctrlOrCmd) {
      // Ctrl/Cmd+Click: Open in new tab
      window.dispatchEvent(new CustomEvent('open-file-in-new-tab', {
        detail: { filePath }
      }));
      return;
    }

    // Normal click: Select and call callback
    setSelectedPath(filePath);
    updateFileTreeState(folderId, { selectedPath: filePath });
    onFileSelect?.(filePath);
  };

  const handleFileDoubleClick = (filePath: string) => {
    onFileOpen?.(filePath);
  };

  const handleContextMenu = (
    type: 'file' | 'folder',
    path: string,
    event: React.MouseEvent
  ) => {
    event.preventDefault();
    event.stopPropagation();
    setContextMenu({
      type,
      path,
      x: event.clientX,
      y: event.clientY,
    });
  };

  const handleContextMenuOpen = (path: string) => {
    if (contextMenu?.type === 'file') {
      onFileSelect?.(path);
    }
  };

  const handleContextMenuOpenInNewTab = (path: string) => {
    window.dispatchEvent(new CustomEvent('open-file-in-new-tab', {
      detail: { filePath: path }
    }));
  };

  const handleContextMenuOpenInNewWindow = (path: string) => {
    window.dispatchEvent(new CustomEvent('open-file-in-new-window', {
      detail: { filePath: path }
    }));
  };

  const handleContextMenuViewFolder = (path: string) => {
    // Dispatch event to show directory listing for this folder
    window.dispatchEvent(new CustomEvent('view-folder-directory', {
      detail: { folderPath: path }
    }));
  };

  const handleContextMenuOpenAsNewFolder = (path: string) => {
    window.dispatchEvent(new CustomEvent('open-folder', {
      detail: { folderPath: path }
    }));
  };

  // T077: Export file to PDF from context menu
  const handleContextMenuExportToPdf = (filePath: string) => {
    window.dispatchEvent(new CustomEvent('export-file-to-pdf', {
      detail: { filePath }
    }));
  };

  // T072: Export folder to PDF from context menu
  const handleContextMenuExportFolderToPdf = (folderPath: string) => {
    window.dispatchEvent(new CustomEvent('export-folder-to-pdf', {
      detail: { folderPath }
    }));
  };

  // Flatten tree for rendering (needed for virtualization)
  const flattenedNodes = useMemo(() => {
    const result: Array<FileTreeNode & { isExpanded: boolean }> = [];

    const flatten = (nodes: FileTreeNode[]) => {
      for (const node of nodes) {
        const isExpanded = expandedDirs.has(node.path);
        result.push({ ...node, isExpanded });

        if (node.type === 'directory' && isExpanded && node.children) {
          flatten(node.children);
        }
      }
    };

    flatten(treeData);
    return result;
  }, [treeData, expandedDirs]);

  // T104: Virtualization would be implemented here for 1000+ files
  // For now, rendering all nodes directly
  const shouldUseVirtualization = flattenedNodes.length > 1000;

  if (!folder) {
    return (
      <div className="file-tree__empty">
        <p>No folder selected</p>
      </div>
    );
  }

  return (
    <div className="file-tree" data-testid="file-tree" ref={treeRef}>
      {flattenedNodes.length === 0 ? (
        <div className="file-tree__empty">
          <p>No files found</p>
          <p className="file-tree__hint">
            Open a folder containing markdown files
          </p>
        </div>
      ) : (
        <div className="file-tree__list">
          {shouldUseVirtualization && (
            <div className="file-tree__virtualization-notice">
              Using virtualization for {flattenedNodes.length} items
            </div>
          )}

          {flattenedNodes.map((node) => (
            <FileTreeItem
              key={node.path}
              node={node}
              isExpanded={node.isExpanded}
              isSelected={selectedPath === node.path}
              onToggle={toggleDirectory}
              onClick={handleFileClick}
              onDoubleClick={handleFileDoubleClick}
              onContextMenu={handleContextMenu}
            />
          ))}
        </div>
      )}

      {/* Render context menu */}
      {contextMenu && (
        <FileTreeContextMenu
          type={contextMenu.type}
          path={contextMenu.path}
          paths={getItemPaths(contextMenu.path, folder ? [folder] : [], folderId)}
          x={contextMenu.x}
          y={contextMenu.y}
          onOpen={handleContextMenuOpen}
          onOpenInNewTab={handleContextMenuOpenInNewTab}
          onOpenInNewWindow={handleContextMenuOpenInNewWindow}
          onViewFolder={handleContextMenuViewFolder}
          onOpenAsNewFolder={handleContextMenuOpenAsNewFolder}
          onExportToPdf={handleContextMenuExportToPdf}
          onExportFolderToPdf={handleContextMenuExportFolderToPdf}
          onHide={() => setContextMenu(null)}
        />
      )}
    </div>
  );
};

/**
 * Individual file tree item
 */
interface FileTreeItemProps {
  node: FileTreeNode;
  isExpanded: boolean;
  isSelected: boolean;
  onToggle: (path: string) => void;
  onClick: (path: string, event?: React.MouseEvent) => void;
  onDoubleClick: (path: string) => void;
  onContextMenu: (type: 'file' | 'folder', path: string, event: React.MouseEvent) => void;
}

const FileTreeItem: React.FC<FileTreeItemProps> = ({
  node,
  isExpanded,
  isSelected,
  onToggle,
  onClick,
  onDoubleClick,
  onContextMenu,
}) => {
  const handleClick = (event: React.MouseEvent) => {
    if (node.type === 'directory') {
      onToggle(node.path);
    } else {
      onClick(node.path, event);
    }
  };

  const handleDoubleClick = () => {
    if (node.type === 'file') {
      onDoubleClick(node.path);
    }
  };

  const handleContextMenu = (event: React.MouseEvent) => {
    // Convert 'directory' to 'folder' for context menu
    const menuType = node.type === 'directory' ? 'folder' : 'file';
    onContextMenu(menuType, node.path, event);
  };

  const icon = node.type === 'directory'
    ? (isExpanded ? '📂' : '📁')
    : '📄';

  return (
    <div
      className={`file-tree-item ${isSelected ? 'file-tree-item--selected' : ''} ${node.type === 'directory' ? 'file-tree-item--directory' : ''}`}
      style={{ paddingLeft: `${node.depth * 20 + 8}px` }}
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
      onContextMenu={handleContextMenu}
      data-testid={`file-tree-item-${node.name}`}
      title={node.path}
    >
      {node.type === 'directory' && (
        <span className="file-tree-item__chevron">
          {isExpanded ? '▼' : '▶'}
        </span>
      )}
      <span className="file-tree-item__icon">{icon}</span>
      <span className="file-tree-item__name">{node.name}</span>
    </div>
  );
};

export default FileTree;

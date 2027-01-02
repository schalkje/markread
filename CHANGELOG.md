# Changelog

All notable changes to MarkRead will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Planned
- Bookmarks
- Split screen and multiple windows

## [0.11.0] - 2027-01-02

### Added
- A button at the right end of the tab bar shows and hides the outline.

### Changed
- The outline stays away where there is nothing to list, such as the home page and documents with fewer than two headings, and returns by itself.

### Fixed
- MarkRead remembers whether the outline shows, its width and *Follow scroll* when it starts again. They were saved but not read back.
- With the outline on the left and the sidebar hidden, `Ctrl+Alt+O` shows both. It first switched off an outline that could not be seen.
- *Zoom In* and *Zoom Out* of the application go on from the zoom level of the window. After a restart, and in a second window, they counted from 100%, so zooming in could make everything smaller.
- The outline no longer takes the keyboard each time it appears after `Ctrl+G` was used.

## [0.10.3] - 2027-01-02

### Fixed
- Files and folders whose names differ only in upper and lower case, as a WSL share can have, each get their own tab and text. MarkRead treated them as one.
- Saving an image with a very long address proposes a shorter name, and the links in the tab of a drawing always fit the picture that is shown.
- **Retry** reads a file again that could not be read, for example on a network drive that was away for a moment. It did nothing.
- **Copied as PNG** shows only when the picture is on the clipboard. When Windows refuses it, MarkRead says that copying failed.
- In the PDF of a folder, a link leads to the file with exactly that name, also when another name differs only in upper and lower case.

## [0.10.2] - 2027-01-02

### Security
- A malicious document could find out part of what is in a file on your computer while you exported it to PDF, and send that to a website. It had to know where the file is, and guess what is in it. This no longer works.

### Fixed
- A folder that could not be loaded completely, but of which you had opened a document, stays selected in the sidebar. The sidebar could show no folder at all.
- **Failed to Render Markdown** goes away when you open another document, or when the document is corrected on disk. **Retry** draws the document again; it gave an empty page.
- **PDF export** includes local images in the labels of Mermaid diagrams, and local images with a full address in styles and SVG drawings. An image in a style or a drawing that a website does not give is named in the dialog after the export.

## [0.10.1] - 2027-01-01

### Security
- Opening a folder no longer looks up where the links in it go, which could contact another computer in the network. An image behind an unusual link that MarkRead cannot read is not loaded, unless you opened something through that link.
- A document can no longer hide such a link by writing the path of an image in an unusual way, such as a folder name with a colon. Version 0.10.0 still loaded those.

## [0.10.0] - 2027-01-01

### Security
- A document can no longer make MarkRead contact another computer in the network through an image. Windows could send that computer a hash of your password. This also covers symbolic links, and files in a Git repository with a name that Windows reads as a network path. Images on a network share still show when you opened something from that computer by the same name.

### Added
- **Buttons on images**: hold the mouse over an image to copy it as PNG, save it, or open it in its own tab with zoom and dragging. An SVG can also be saved as PNG.
- **Links in SVG images** can be clicked, and show their address, like the links in a Mermaid diagram.
- **Copy Relative Path**, **Copy Absolute Path** and **Open in Windows Explorer** in the context menu of files, folders and tabs. A relative path starts at the open folder.

### Fixed
- **Home** disappears whenever a tab becomes active, also through the folder switcher and the shortcuts for tabs. It could stay in front of the tab.
- **Reveal in Sidebar** no longer crashes the application. It activates the tab, opens the folders above the file, and selects and scrolls to it, also when the file belongs to another open folder.
- **Open Folder** and **Open File** in the File menu, and their shortcuts, work from every page instead of only from Home. An error while opening is shown.
- **PDF export** embeds images whose name or folder contains spaces or other special characters. When an image or a diagram could not be included, the dialog after the export names it and the document it is in.
- **Links in Mermaid diagrams** open the document they point to, at its heading, instead of a web page inside MarkRead. They also work when the diagram is in its own tab.
- A link that opens a document in a new tab goes to its heading, also when the document was not open yet.
- **Reveal in File Explorer** (`Ctrl+Alt+R`) shows the file of the active tab. It did nothing before.
- The context menu of files, folders and tabs stays inside the window.

### Changed
- **A link to an SVG file** shows the drawing in its own tab, instead of its text without colours.
- **External links** open in your browser after a question that shows the address. Choose "Don't ask again" to skip it, or turn it on again under Settings > Behavior.

## [0.9.0] - 2026-09-27

### Added
- **Outline side panel** docked to the right of the content (or stacked under the file tree on the left) showing the heading tree of the current document.
- Outline **scrollspy** that highlights the heading currently in view, with a follow-scroll toggle and collapse/expand all.
- **Go to Heading** filter (Ctrl+G) to quickly jump to any heading in the document; Enter jumps to the first match.
- **Toggle Outline** command (Ctrl+Alt+O) with View menu entries; outline visibility, width and follow-scroll are remembered between sessions.
- Outline settings under Appearance: panel position (left/right) and maximum heading depth.
- Keyboard navigation and ARIA tree semantics for the outline panel.
- **Stable heading ids** (GitHub-style slugs, de-duplicated), so in-document `#anchor` links now work.
- **Cross-file deep links**: links with a `#fragment` open the target page with the heading aligned to the top, in the current tab, a new tab (Ctrl/Cmd+click) or a new window (Shift+click).
- Alt+Left returns to the position you were at before jumping to a heading.
- **Export-only exclusions**: a new "Exclude from Export" section in the Export settings with case-insensitive globs and presets (CLAUDE.md, COPILOT.md, AGENTS.md), applied to folder and repository exports on top of the browsing exclusions.
- **Open Folder** button on the completed export dialog that reveals the exported file in the file manager.

### Changed
- Pages loaded fresh into a tab now open at the top; history navigation and tab switches keep their scroll positions.
- Links that point back to the page being shown are treated as in-document jumps.
- Settings are now loaded at startup so they apply immediately.
- Ctrl+Shift+T remains "Copy as plain text"; the outline uses its own shortcut.
- Removed the unused modal Table of Contents and Split View components.
- Documentation updated for the outline panel and how links open.

### Fixed
- Files and folders with **spaces in their paths** now open correctly from links, directory listings and images.
- Blank page after navigating to a file: a render that completed with empty content no longer blocks the re-render once the file has loaded.
- Outline scrollspy kept measuring stale heading elements after an in-place re-render (for example auto-reload with unchanged headings).
- Showing a left-docked outline also reveals the sidebar when it was hidden.
- Heading ids no longer collide with ids of headings written as raw HTML.
- The orphaned toggle-toc event now has a listener.

### Technical
- Link, path and export-collection logic extracted into testable shared modules (`link-fragments`, `link-paths`, `path-resolver`, `directory-listing`, `markdown-file-collector`, `outline`, `scrollspy`) with unit tests.
- New IPC handlers for revealing exported files, creating windows with a fragment and reading a window's initial state.
- Playwright evidence specs for issues #23, #25 and #29.
- Added dobby and OpenSpec agent skills for issue-driven development.

## [0.8.0] - 2026-05-08

### Added
- End‑to‑end **export and copy functionality** for files, folders, and diagrams.
- **PDF export** with cover page, headers/footers, table of contents, section separators, and styling options.
- **Folder export** with priority files, default file handling, subfolder paths, git repository metadata, and configurable exclusions.
- **Multi-format clipboard support** (plain text, HTML, markdown, images).
- Export of **Mermaid diagrams** as PNG or SVG, with improved interaction (copy/save, hover actions).
- New **Export Settings panels** for styling, default files, folder exclusions, and export behavior.
- Confirmation dialogs for destructive or risky actions.
- Keyboard shortcuts for refresh and improved navigation.
- Fullscreen toggle with menu integration.
- Support for deep links in markdown viewer.
- Developer documentation: feature specs, implementation plan, quality checklist, and quickstart guide.

### Changed
- Significantly improved **export UX** with progress tracking, stage indicators, and detailed status messages.
- Enhanced Mermaid styling for better PDF rendering and improved SVG readability.
- Improved folder export sorting, link handling, path normalization, and document limits.
- Refactored export pipeline and related code for better readability and maintainability.
- Enhanced changelog processing and UI to better support minor version series.

### Fixed
- Single‑file PDF export now reliably renders content, cover page, and headers.
- Inline local images as base64 data URIs to improve PDF export security.
- Improved handling of broken links with footnote generation and styling.
- Path separator issues affecting relative paths in folder export.
- Azure DevOps version descriptor formatting issues.
- Various UI, linting, and documentation issues.

### Technical
- Introduced centralized export state management via Zustand.
- Added dedicated services for export, clipboard, diagram capture, and text selection.
- Improved error handling across export, rendering, and clipboard workflows.

## [0.7.4] - 2026-01-30

### Fixes
- resize installer banner for nsis
- support opening branches on Azure DevOps
- package markread logo for pdf generation

## [0.7.3] - 2026-01-30

### Fixes
- Export branch/repo to pdf
- Disable menu items when context is not applicable

## [0.7.2] - 2026-01-30

### Fixes
- Keyboard shortcuts
- Page Refresh

## [0.7.1] - 2026-01-29

### Added
- Export to pdf for one file or an entire folder of files
- Export mermaid diagram
- Open mermaid in separate tab
- Settings pages
- On open folder or Repo/branch show default file (e.g. README.md)
- Add ignore folders

### Fixes
- Home page fix: remove deprecated folders and repo/branches
- Make full-screen toggle work

## [0.6.1] - 2026-01-22
- improved dark theme
- enable html markup in the md files (purified)
- last version changes in the about box
- improved mermaid  erd diagram coloring
- markdown footnotes
- markdown containers (info, warning, error)

## [0.5.16] - 2026-01-17

### Fixes
- Update packaging to use GitHub action and not Electron publishing
- Fix signing and accept self-signed certificates

## [0.5.11] - 2026-01-16

### Fixes
- Release tests
- Fix type checks
- Fix linting to new standard
- Remoe e2e test from build

### Added
- Home page with recents and favorites
- Search in open file
- Search in folders and repos / cross-file search functionality
- Release workflow

## [0.5.0] - 2026-01-05

### Changed
- **Major rewrite**: Reimplemented application using Electron + React + TypeScript
- Migrated from .NET WPF to Electron 33.4 framework
- Updated UI with React 18.3 components
- Replaced Markdig with markdown-it 14.1 for markdown processing
- Enhanced file tree navigation with improved styling
- Improved tab management and navigation
- Added mouse back/forward button support for navigation
- Enhanced directory handling and folder viewing
- Better support for directory listings and index files
- Git repository integration

### Technical
- TypeScript 5.7 with full type safety
- Zustand 4.5 for state management
- Chokidar 5.0 for file watching
- Mermaid 11.12 for diagram rendering
- Highlight.js 11.11 for syntax highlighting

## [0.4.1] - 2025-12-09

### Fixed
- Fixed release script

## [0.4.0] - 2025-12-09

### Added
- Signed deployment with code signing certificates
- Development certificate support

### Fixed
- GitHub Actions workflow improvements

## [0.3.0] - 2025-11-28

### Added
- Zoom and pan functionality
- Settings for zoom control
- Help page for keyboard shortcuts

### Changed
- New scroll and zoom factor visualization

### Fixed
- Keyboard control improvements

## [0.2.1] - 2025-11-08

### Changed
- Release script no longer requires version number verification

## [0.2.0] - 2025-11-08

### Added
- Release automation

## [0.1.0] - 2025-11-05

### Added
- Initial alpha release
- Markdown rendering with GitHub Flavored Markdown support
- File tree navigation with real-time updates
- Multiple tabs support
- Back/forward navigation history
- Light and dark themes with system theme detection
- Mermaid diagram support
- Syntax highlighting for code blocks (Python, SQL, YAML, and more via Prism.js)
- In-page search functionality (Ctrl+F)
- Auto-reload on file changes
- Keyboard shortcuts for common operations
- MSI installer for easy Windows installation
- Desktop and Start Menu shortcuts
- File associations for .md and .markdown files

### Known Issues
- WiX installer requires testing on clean Windows systems
- File tree performance with very large repositories (>10k files) needs optimization
- Some Mermaid diagram types may not render correctly

### Technical Details
- Built with .NET 8 and WPF
- WebView2 for rendering
- Markdig for markdown processing
- Prism.js for syntax highlighting
- Self-contained deployment (no runtime installation required)

## Release Notes

### Version 0.5.0 - Electron Rewrite

This is a major architectural change, moving from .NET WPF to Electron. The core functionality remains the same while gaining cross-platform capabilities and modern web technologies.

**What's new:**
- Modern Electron + React + TypeScript stack
- Enhanced file navigation with mouse button support
- Improved directory handling and viewing
- Better performance with Zustand state management

**Migration notes:**
- Settings may need to be reconfigured
- File associations will be updated during installation

### Version 0.1.0 - Alpha Release

This is the first alpha release of MarkRead. The core functionality is implemented and working, but we're looking for feedback before moving to beta.

**What works well:**
- Basic markdown viewing and navigation
- File tree with folder browsing
- Theme switching
- Tab management

**What needs testing:**
- MSI installer on various Windows versions
- Large document performance
- Edge cases in markdown rendering

**Feedback welcome at:** https://github.com/schalkje/markread/issues

---

[Unreleased]: https://github.com/schalkje/markread/compare/v0.5.0...HEAD
[0.5.0]: https://github.com/schalkje/markread/releases/tag/v0.5.0
[0.4.1]: https://github.com/schalkje/markread/releases/tag/v0.4.1
[0.4.0]: https://github.com/schalkje/markread/releases/tag/v0.4.0
[0.3.0]: https://github.com/schalkje/markread/releases/tag/v0.3.0
[0.2.1]: https://github.com/schalkje/markread/releases/tag/v0.2.1
[0.2.0]: https://github.com/schalkje/markread/releases/tag/v0.2.0
[0.1.0]: https://github.com/schalkje/markread/releases/tag/v0.1.0

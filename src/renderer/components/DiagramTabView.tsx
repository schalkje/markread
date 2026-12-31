/**
 * DiagramTabView Component
 * Tasks: T039, T040, T041
 * Full-size diagram view with zoom and pan controls
 * Zoom is managed by the tab store (shared with header zoom controls)
 */

import React, { useRef, useState, useCallback, useEffect } from 'react';
import { listenForLinks, openInNewTab, type LinkSource } from '../services/follow-link';
import { pathOfMdFileUrl } from '@shared/utils/images';
import { readImage, readSvgText } from '../services/image-actions';
import { addLinkCopy, createLinkCopy } from '../services/svg-links';
import { useTabsStore } from '../stores/tabs';
import './DiagramTabView.css';

export interface DiagramTabViewProps {
  svgContent: string;
  mermaidCode: string;
  /** The address of an image, which takes the place of the diagram (issue #34) */
  imageSrc?: string;
  /** The document the diagram comes from, for the links in it (issue #36) */
  documentPath?: string;
  /** The folder that document was opened from */
  folderId?: string | null;
  /** Whether the tab was shown before: it keeps its zoom then */
  isFitted?: boolean;
  onFitted?: () => void;
}

const ZOOM_STEP = 10;

export const DiagramTabView: React.FC<DiagramTabViewProps> = ({
  svgContent,
  imageSrc,
  documentPath,
  folderId,
  isFitted = false,
  onFitted,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [isPanning, setIsPanning] = useState(false);
  const [panOffset, setPanOffset] = useState({ x: 0, y: 0 });
  const [panStart, setPanStart] = useState({ x: 0, y: 0 });
  const [panStartOffset, setPanStartOffset] = useState({ x: 0, y: 0 });
  const hasFitOnMount = useRef(isFitted);
  const [hoveredLink, setHoveredLink] = useState<string | null>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const [imageState, setImageState] = useState<'loading' | 'shown' | 'failed'>('loading');
  const [imageSize, setImageSize] = useState<{ width: number; height: number }>();
  // A file is read afresh: under the same address the browser would show an older version
  const isFile = !!imageSrc && pathOfMdFileUrl(imageSrc) !== null;
  const [fileData, setFileData] = useState<string>();
  const shownSrc = isFile ? fileData : imageSrc;

  useEffect(() => {
    if (!imageSrc) return;
    let stopped = false;
    const read = async () => {
      if (!isFile) return setImageState((state) => (state === 'failed' ? 'loading' : state)); // Try again
      try {
        const data = await readImage(imageSrc);
        if (stopped) return;
        setFileData(data);
        setImageState((state) => (state === 'failed' ? 'loading' : state));
      } catch {
        if (!stopped) setImageState('failed');
      }
    };
    read();
    window.addEventListener('image:refresh', read);
    return () => {
      stopped = true;
      window.removeEventListener('image:refresh', read);
    };
  }, [imageSrc, isFile]);

  // Read zoom from the tab store (shared with header controls)
  const activeTabId = useTabsStore((state) => state.activeTabId);
  const zoom = useTabsStore((state) => {
    const id = state.activeTabId;
    const tab = id ? state.tabs.get(id) : null;
    return tab?.zoomLevel || 100;
  });

  // Issue #36: links open in a new tab, so that the diagram stays open
  useEffect(() => {
    if (!contentRef.current) return;
    const container = contentRef.current;
    const source: LinkSource = {
      documentPath,
      documentTitle: () => documentPath?.split(/[/\\]/).pop() ?? 'Previous Page',
      showHeading: (fragment) => documentPath && openInNewTab(documentPath, fragment, folderId),
      folderId,
    };
    if (!imageSrc) return listenForLinks(container, source, setHoveredLink);

    if (imageState !== 'shown' || !imageSize) return;
    let stop: (() => void) | undefined;
    let stopped = false;
    readSvgText(imageSrc).then((text) => {
      const copy = text && !stopped ? createLinkCopy(text, imageSize) : null;
      if (!copy) return;
      stop = addLinkCopy(container, copy, { ...source, linkBase: pathOfMdFileUrl(imageSrc) ?? undefined }, setHoveredLink);
    }).catch((err) => console.error('The links of an image could not be read:', err));
    return () => {
      stopped = true;
      stop?.();
    };
  }, [documentPath, folderId, imageSrc, imageState, imageSize, fileData]);

  // Trim SVG to its actual content bounds (removes Mermaid's internal padding)
  useEffect(() => {
    if (!contentRef.current) return;
    const svgEl = contentRef.current.querySelector('svg');
    if (!svgEl || imageSrc) return;

    try {
      const bbox = svgEl.getBBox();
      if (bbox.width > 0 && bbox.height > 0) {
        const pad = 10; // small padding in SVG coordinates
        const x = bbox.x - pad;
        const y = bbox.y - pad;
        const w = bbox.width + pad * 2;
        const h = bbox.height + pad * 2;
        svgEl.setAttribute('viewBox', `${x} ${y} ${w} ${h}`);
        svgEl.setAttribute('width', `${w}`);
        svgEl.setAttribute('height', `${h}`);
        svgEl.style.removeProperty('max-width');
      }
    } catch {
      // getBBox may fail if SVG not rendered yet; normalize from viewBox
      const viewBox = svgEl.viewBox?.baseVal;
      if (viewBox && viewBox.width > 0 && viewBox.height > 0) {
        svgEl.setAttribute('width', `${viewBox.width}`);
        svgEl.setAttribute('height', `${viewBox.height}`);
        svgEl.style.removeProperty('max-width');
      }
    }
  }, [svgContent, imageSrc]);

  // Calculate fit-screen zoom level
  const calculateFitZoom = useCallback(() => {
    if (!containerRef.current || !contentRef.current) return null;

    const container = containerRef.current.getBoundingClientRect();
    const image = imageRef.current;
    if (image) {
      if (!image.naturalWidth || !image.naturalHeight) return null;
      const fit = Math.min((container.width - 40) / image.naturalWidth, (container.height - 40) / image.naturalHeight);
      // Larger than it is, only a drawing stays sharp
      const isDrawing = image.src.startsWith('data:image/svg+xml');
      return Math.max(10, Math.min(isDrawing ? 2000 : 100, Math.round(fit * 100)));
    }

    const svgEl = contentRef.current.querySelector('svg');
    if (!svgEl) return null;

    // Use the SVG's normalized width/height (set by the trim effect above)
    const svgWidth = parseFloat(svgEl.getAttribute('width') || '0');
    const svgHeight = parseFloat(svgEl.getAttribute('height') || '0');

    if (!svgWidth || !svgHeight) return null;

    const padding = 40;
    const scaleX = (container.width - padding) / svgWidth;
    const scaleY = (container.height - padding) / svgHeight;
    const fitZoom = Math.min(scaleX, scaleY) * 100;

    return Math.max(10, Math.min(2000, Math.round(fitZoom)));
  }, []);

  // Apply fit zoom
  const applyFitZoom = useCallback(() => {
    const fitZoom = calculateFitZoom();
    if (fitZoom != null && activeTabId) {
      const { updateTabZoomLevel } = useTabsStore.getState();
      updateTabZoomLevel(activeTabId, fitZoom);
      setPanOffset({ x: 0, y: 0 });
    }
  }, [calculateFitZoom, activeTabId]);

  // Fit on mount (default to fit-screen instead of 100%)
  useEffect(() => {
    if (hasFitOnMount.current || (imageSrc && imageState !== 'shown')) return;
    // Small delay to allow SVG to render and get dimensions
    const timer = setTimeout(() => {
      applyFitZoom();
      hasFitOnMount.current = true;
      onFitted?.();
    }, 50);
    return () => clearTimeout(timer);
  }, [applyFitZoom, imageSrc, imageState, onFitted]);

  // Listen for zoom:fit events from the header
  useEffect(() => {
    const handleZoomFit = () => {
      applyFitZoom();
    };
    window.addEventListener('zoom:fit', handleZoomFit);
    return () => window.removeEventListener('zoom:fit', handleZoomFit);
  }, [applyFitZoom]);

  // Ctrl+wheel zoom (updates tab store)
  const handleWheel = useCallback((e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      if (!activeTabId) return;
      const delta = e.deltaY > 0 ? -ZOOM_STEP : ZOOM_STEP;
      const newZoom = Math.max(10, Math.min(2000, zoom + delta));
      const { updateTabZoomLevel } = useTabsStore.getState();
      updateTabZoomLevel(activeTabId, newZoom);
    }
  }, [activeTabId, zoom]);

  // Pan controls
  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    if (e.button !== 0) return;
    setIsPanning(true);
    setPanStart({ x: e.clientX, y: e.clientY });
    setPanStartOffset({ ...panOffset });
    e.preventDefault();
  }, [panOffset]);

  const handleMouseMove = useCallback((e: React.MouseEvent) => {
    if (!isPanning) return;
    const dx = e.clientX - panStart.x;
    const dy = e.clientY - panStart.y;
    setPanOffset({
      x: panStartOffset.x + dx,
      y: panStartOffset.y + dy,
    });
  }, [isPanning, panStart, panStartOffset]);

  const handleMouseUp = useCallback(() => {
    setIsPanning(false);
  }, []);

  const position = {
    transform: `translate(${panOffset.x}px, ${panOffset.y}px) scale(${zoom / 100})`,
    transformOrigin: 'center center',
  };

  return (
    <div className="diagram-tab-view" ref={containerRef}>
      {/* Diagram content with pan/zoom */}
      <div
        className={`diagram-tab-view__canvas ${isPanning ? 'diagram-tab-view__canvas--panning' : ''}`}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        onWheel={handleWheel}
      >
        {imageSrc ? (
          <div className="diagram-tab-view__content diagram-tab-view__content--image" ref={contentRef} style={position}>
            {imageState === 'failed' ? <p>This image could not be shown.</p> : shownSrc && (
              <img
                ref={imageRef}
                src={shownSrc}
                alt=""
                style={imageSize} // An SVG without a size of its own would have none here
                draggable={false}
                onLoad={(e) => {
                  const { naturalWidth: width, naturalHeight: height } = e.currentTarget;
                  setImageSize({ width, height });
                  setImageState('shown');
                }}
                onError={() => setImageState('failed')}
              />
            )}
          </div>
        ) : (
          <div
            className="diagram-tab-view__content"
            ref={contentRef}
            style={position}
            dangerouslySetInnerHTML={{ __html: svgContent }}
          />
        )}
      </div>
      {hoveredLink && (
        <div className="markdown-viewer__link-preview">
          <span className="markdown-viewer__link-preview-icon">🔗</span>
          <span className="markdown-viewer__link-preview-url">{hoveredLink}</span>
        </div>
      )}
    </div>
  );
};

export default DiagramTabView;

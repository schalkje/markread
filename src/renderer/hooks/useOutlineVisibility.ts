import { useRef } from 'react';
import { useOutlineStore } from '../stores/outline';
import { useSettingsStore } from '../stores/settings';
import { clampOutlineDepth, countOutlineHeadings, type OutlineHeading } from '@shared/utils/outline';

/** An outline of one heading says nothing about where you are */
const MIN_HEADINGS = 2;

export interface OutlineVisibility {
  /** Why there is no outline here; null when there is one to show */
  unavailableReason: string | null;
  isVisible: boolean;
}

/**
 * Whether the outline shows (issue #81): the reader switched it on, and there is something to list.
 * @param documentPath The document on screen; null on Home and in a diagram tab
 */
export function useOutlineVisibility(documentPath: string | null, isSidebarShown: boolean): OutlineVisibility {
  const isOn = useOutlineStore((state) => state.showOutline);
  const headings = useOutlineStore((state) => state.headings);
  const headingsPath = useOutlineStore((state) => state.filePath);
  const hasError = useOutlineStore((state) => state.hasError);
  const position = useSettingsStore((state) => state.settings.appearance.outlinePosition ?? 'right');
  const maxDepth = useSettingsStore((state) => clampOutlineDepth(state.settings.appearance.outlineMaxDepth));

  // Headings are there only once a document is drawn. Until then, a document that was shown before
  // keeps its own answer, and a new one that of the document before it, so that the text does not
  // change width twice.
  const headingsByPathRef = useRef(new Map<string, OutlineHeading[]>());
  const lastRef = useRef(true);
  if (headingsPath) headingsByPathRef.current.set(headingsPath, headings);
  const own = documentPath ? headingsByPathRef.current.get(documentPath) : undefined;
  const hasEnough = own ? countOutlineHeadings(own, maxDepth) >= MIN_HEADINGS : lastRef.current;
  if (own) lastRef.current = hasEnough;

  let unavailableReason: string | null = null;
  if (!documentPath) unavailableReason = 'Open a document to see its outline';
  else if (hasError) unavailableReason = 'This document could not be shown, so it has no outline';
  else if (!hasEnough) unavailableReason = 'This document has too few headings for an outline';

  return { unavailableReason, isVisible: isOn && !unavailableReason && (position === 'right' || isSidebarShown) };
}

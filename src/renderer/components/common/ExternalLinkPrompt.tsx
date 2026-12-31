/**
 * Asks before a link opens in the browser (issue #36)
 */

import React, { useEffect, useState } from 'react';
import { CONFIRM_EXTERNAL_LINK, openInBrowser } from '../../services/follow-link';
import { useSettingsStore } from '../../stores/settings';
import { ConfirmDialog } from './ConfirmDialog';

export const ExternalLinkPrompt: React.FC = () => {
  const [url, setUrl] = useState<string | null>(null);
  const [dontAskAgain, setDontAskAgain] = useState(false);

  useEffect(() => {
    const handleRequest = (e: Event) => {
      setDontAskAgain(false);
      setUrl((e as CustomEvent<{ url: string }>).detail.url);
    };
    window.addEventListener(CONFIRM_EXTERNAL_LINK, handleRequest);
    return () => window.removeEventListener(CONFIRM_EXTERNAL_LINK, handleRequest);
  }, []);

  if (url === null) return null;

  const handleOpen = () => {
    setUrl(null);
    void openInBrowser(url);
    if (dontAskAgain) {
      const { updateBehavior, saveSettings } = useSettingsStore.getState();
      updateBehavior({ confirmExternalLinks: false });
      void saveSettings();
    }
  };

  return (
    <ConfirmDialog
      title="Open this link in your browser?"
      message={url}
      confirmLabel="Open"
      variant="info"
      focusConfirm
      onConfirm={handleOpen}
      onCancel={() => setUrl(null)}
    >
      <label className="confirm-dialog__option">
        <input type="checkbox" checked={dontAskAgain} onChange={(e) => setDontAskAgain(e.target.checked)} />
        Don&apos;t ask again
      </label>
    </ConfirmDialog>
  );
};

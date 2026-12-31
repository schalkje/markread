/**
 * FolderOpener Component
 *
 * The Open Folder button on Home. Opening itself is shared with the menu and the
 * shortcuts (issue #32), so this only shows that it is busy.
 */

import React, { useState } from 'react';
import './FolderOpener.css';

export interface FolderOpenerProps {
  /** Lets the user choose a folder and opens it */
  onOpen: () => Promise<void>;
}

export const FolderOpener: React.FC<FolderOpenerProps> = ({ onOpen }) => {
  const [isOpening, setIsOpening] = useState(false);

  const handleClick = async () => {
    setIsOpening(true);
    try {
      await onOpen();
    } finally {
      setIsOpening(false);
    }
  };

  return (
    <div className="folder-opener">
      <button className="folder-opener__button" onClick={handleClick} disabled={isOpening}>
        {isOpening ? 'Opening...' : 'Open Folder'}
      </button>
    </div>
  );
};

export default FolderOpener;

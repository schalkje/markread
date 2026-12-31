/**
 * FileOpener Component
 *
 * The Open File button on Home. Opening itself is shared with the menu and the
 * shortcuts (issue #32), so this only shows that it is busy.
 */

import React, { useState } from 'react';
import './FileOpener.css';

export interface FileOpenerProps {
  /** Lets the user choose a file and opens it */
  onOpen: () => Promise<void>;
}

export const FileOpener: React.FC<FileOpenerProps> = ({ onOpen }) => {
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
    <div className="file-opener">
      <button className="file-opener__button" onClick={handleClick} disabled={isOpening}>
        {isOpening ? 'Opening...' : 'Open File'}
      </button>
    </div>
  );
};

export default FileOpener;

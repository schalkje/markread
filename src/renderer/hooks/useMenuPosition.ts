import { useLayoutEffect, useState, type RefObject } from 'react';

/** Where a context menu goes: at the mouse, or as near as it fits in the window (issue #35) */
export function useMenuPosition(menuRef: RefObject<HTMLElement>, x: number, y: number): { left: number; top: number } {
  const [position, setPosition] = useState({ left: 0, top: 0 }); // Measured there: at an edge its text would wrap
  useLayoutEffect(() => {
    const { width = 0, height = 0 } = menuRef.current?.getBoundingClientRect() ?? {};
    setPosition({
      left: Math.max(0, Math.min(x, window.innerWidth - width - 4)),
      top: Math.max(0, Math.min(y, window.innerHeight - height - 4)),
    });
  }, [menuRef, x, y]);
  return position;
}

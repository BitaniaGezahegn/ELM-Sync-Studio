import { useEffect } from 'react';

interface ShortcutHandlers {
  enabled: boolean;
  isEditingText: boolean;
  onTogglePlay: () => void;
  onMoveSelection: (delta: -1 | 1) => void;
  onNudgeTimestamp: (deltaMs: number) => void;
  onStampCurrentTime: () => void;
  onDuplicateLine: () => void;
  onEnterEdit: () => void;
  onDeleteLine: (skipConfirm: boolean) => void;
}

export function useKeyboardShortcuts(handlers: ShortcutHandlers) {
  useEffect(() => {
    if (!handlers.enabled) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInputFocused =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (isInputFocused || handlers.isEditingText) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        handlers.onTogglePlay();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        handlers.onMoveSelection(-1);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        handlers.onMoveSelection(1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handlers.onNudgeTimestamp(e.shiftKey ? -500 : -100);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handlers.onNudgeTimestamp(e.shiftKey ? 500 : 100);
      } else if (e.key === 's' || e.key === 'S') {
        e.preventDefault();
        handlers.onStampCurrentTime();
      } else if (e.key === 'd' || e.key === 'D') {
        e.preventDefault();
        handlers.onDuplicateLine();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        handlers.onEnterEdit();
      } else if (e.key === 'Backspace' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        handlers.onDeleteLine(true);
      } else if (e.key === 'Delete') {
        e.preventDefault();
        handlers.onDeleteLine(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handlers]);
}

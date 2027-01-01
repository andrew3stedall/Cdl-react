import type { ReactNode } from 'react';
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogTitle } from '@ui-sdk/react/dialog';

import './modal.css';

interface ModalProps {
  /** Names the dialog when its content has no ModalTitle. */
  ariaLabel?: string;
  children: ReactNode;
  className?: string;
  /** Where focus goes on close. Defaults to the element that was focused before opening. */
  finalFocus?: () => HTMLElement | null;
  onClose: () => void;
  open?: boolean;
  /** `drawer` docks to the right on wide screens and the bottom on phones; `center` floats on wide screens. */
  placement?: 'center' | 'drawer';
  size?: 'md' | 'lg';
}

/** Modal surface. UI SDK owns focus, Escape, outside presses, scroll lock and ARIA. */
export function Modal({ ariaLabel, children, className = '', finalFocus, onClose, open = true, placement = 'drawer', size = 'md' }: ModalProps) {
  return (
    <Dialog onOpenChange={(next) => { if (!next) onClose(); }} open={open}>
      <DialogBackdrop className="ui-modal-backdrop" />
      <DialogContent
        aria-label={ariaLabel}
        className={`ui-modal ui-modal--${placement} ui-modal--${size} ${className}`.trim()}
        finalFocus={finalFocus}
      >
        {children}
      </DialogContent>
    </Dialog>
  );
}

export const ModalTitle = DialogTitle;
export const ModalClose = DialogClose;

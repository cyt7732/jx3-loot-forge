import { useEffect, useRef } from 'react';

export const MODAL_FOCUSABLE_SELECTOR =
  'a[href], button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])';

export type FocusableElementLike = {
  focus: () => void;
};

export type ModalKeyEventLike = {
  key: string;
  shiftKey: boolean;
  preventDefault: () => void;
};

export type ModalContainerLike<TNode = unknown> = FocusableElementLike & {
  querySelectorAll: (selector: string) => Iterable<FocusableElementLike>;
  contains?: (node: TNode) => boolean;
};

/**
 * 弹窗键盘导航纯处理器：
 * - Escape：阻止默认行为并关闭弹窗
 * - Tab / Shift+Tab：在弹窗内可聚焦元素之间循环，防止焦点逸出背景页
 */
export function handleModalKeyDown<TNode>(
  event: ModalKeyEventLike,
  modal: ModalContainerLike<TNode> | null,
  onClose: () => void,
  activeElement: TNode,
): boolean {
  if (event.key === 'Escape') {
    event.preventDefault();
    onClose();
    return true;
  }

  if (event.key !== 'Tab' || !modal) return false;

  const focusable = [...modal.querySelectorAll(MODAL_FOCUSABLE_SELECTOR)];
  if (focusable.length === 0) {
    event.preventDefault();
    modal.focus();
    return true;
  }

  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  const insideModal = modal.contains ? modal.contains(activeElement) : focusable.includes(activeElement as FocusableElementLike);

  if (event.shiftKey) {
    if (activeElement === first || activeElement === modal || !insideModal) {
      event.preventDefault();
      last.focus();
      return true;
    }
    return false;
  }

  if (activeElement === last || !insideModal) {
    event.preventDefault();
    first.focus();
    return true;
  }

  return false;
}

/**
 * 弹窗焦点陷阱与焦点还原 Hook：
 * - 打开时记录先前焦点元素并将焦点移入弹窗
 * - 监听 Esc 关闭与 Tab 循环焦点陷阱
 * - 关闭时还原先前焦点
 */
export function useModalFocusTrap(
  activeKey: unknown,
  onClose: () => void,
  modalSelector = '.modal-card',
): void {
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!activeKey) return;

    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const frame = window.requestAnimationFrame(() => {
      const modal = document.querySelector<HTMLElement>(modalSelector);
      if (!modal) return;
      if (
        document.activeElement instanceof HTMLElement
        && modal.contains(document.activeElement)
        && document.activeElement !== modal
      ) {
        return;
      }
      const target = modal.querySelector<HTMLElement>('[autofocus]') ?? modal;
      target.focus();
    });

    const onKeyDown = (event: KeyboardEvent) => {
      const modal = document.querySelector<HTMLElement>(modalSelector);
      handleModalKeyDown<Node | null>(event, modal, () => onCloseRef.current(), document.activeElement);
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener('keydown', onKeyDown);
      previous?.focus();
    };
  }, [activeKey, modalSelector]);
}

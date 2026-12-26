export type AccessibleButtonKeyEvent = {
  key: string;
  preventDefault: () => void;
  target?: EventTarget | null;
  currentTarget?: EventTarget | null;
};

/**
 * 为带 role="button" tabIndex={0} 的非原生按钮元素提供无障碍键盘激活：
 * - Enter / Space 触发 onActivate
 * - Space 调用 preventDefault() 防止页面滚屏
 * - 忽略从内部可交互子元素（如复选框按钮）冒泡上来的按键事件
 */
export function handleAccessibleButtonKeyDown(
  event: AccessibleButtonKeyEvent,
  onActivate: () => void,
): boolean {
  if (
    event.target !== undefined
    && event.currentTarget !== undefined
    && event.target !== event.currentTarget
  ) {
    return false;
  }

  if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') {
    event.preventDefault();
    onActivate();
    return true;
  }

  return false;
}

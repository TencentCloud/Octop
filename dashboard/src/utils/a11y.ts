import type { KeyboardEvent, MouseEvent } from "react";

/**
 * Keyboard handler for interactive non-button containers (cards, list rows).
 * Activates only when the event originated on the container itself so nested
 * buttons/links/inputs continue to handle Enter/Space natively.
 */
export function onActivateKeyDown<T extends HTMLElement>(
  onActivate: () => void,
) {
  return (event: KeyboardEvent<T>) => {
    if (event.defaultPrevented || event.target !== event.currentTarget) {
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onActivate();
    }
  };
}

/**
 * Spread onto clickable `<div>`/`<span>` elements to provide keyboard focus
 * and Enter/Space activation alongside `onClick`.
 */
export function interactiveDivProps<T extends HTMLElement = HTMLDivElement>(
  onActivate: (event?: MouseEvent<T>) => void,
) {
  return {
    role: "button" as const,
    tabIndex: 0,
    onClick: (event: MouseEvent<T>) => onActivate(event),
    onKeyDown: onActivateKeyDown<T>(() => onActivate()),
  };
}

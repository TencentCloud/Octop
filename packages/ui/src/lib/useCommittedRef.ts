import { useLayoutEffect, useRef, type RefObject } from "react";

/**
 * Mirror a value into a ref during the layout commit phase instead of render.
 *
 * Unlike writing `ref.current = value` in render, this stays safe under
 * concurrent rendering. Note that child `useLayoutEffect` hooks run before
 * parent `useLayoutEffect` hooks; if a child calls a parent callback during
 * layout, pass the value as a prop or read it from an external store instead.
 *
 * Because lint only recognizes bare `useRef(...)` as stable, include the
 * returned ref object in hook dependency arrays where it is read. Its identity
 * never changes.
 */
export function useCommittedRef<T>(value: T): RefObject<T> {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}

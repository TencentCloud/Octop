import { Modal } from "@octop/ui";

type ModalApi = typeof Modal;

/**
 * Theme-aware dialog API. A host may rebind the implementation; otherwise every
 * call funnels into `Modal.*` so `Modal.confirm` and `modal.confirm` stay one
 * implementation (and stay spy-able in tests).
 */
let bound: ModalApi | null = null;

export function bindModal(api: ModalApi): void {
  bound = api;
}

export function unbindModal(): void {
  bound = null;
}

function resolve(): ModalApi {
  return bound ?? Modal;
}

export const modal: ModalApi = new Proxy({} as ModalApi, {
  get(_target, prop) {
    const api = resolve();
    const value = Reflect.get(api, prop, api);
    return typeof value === "function" ? value.bind(api) : value;
  },
});

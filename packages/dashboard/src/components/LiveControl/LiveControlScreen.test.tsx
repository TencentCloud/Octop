import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import LiveControlScreen from "./LiveControlScreen";

const mocks = vi.hoisted(() => ({ screen: vi.fn() }));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/api/modules/computerUse", () => ({
  computerUseApi: { screen: mocks.screen },
}));

function view(busy: boolean, active = true) {
  return (
    <LiveControlScreen
      agentId="bridge:c1:a1"
      cloudName="Cloud"
      active={active}
      busy={busy}
    />
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  // The request never settles: only abort/retry wiring is under test.
  mocks.screen.mockImplementation(() => new Promise(() => {}));
  URL.createObjectURL = vi.fn(() => "blob:screen");
  URL.revokeObjectURL = vi.fn();
});

describe("LiveControlScreen", () => {
  it("does not abort the picture in flight when busy flips", () => {
    const { rerender } = render(view(false));
    expect(mocks.screen).toHaveBeenCalledTimes(1);
    const signal = mocks.screen.mock.calls[0]?.[1] as AbortSignal;

    rerender(view(true));
    expect(mocks.screen).toHaveBeenCalledTimes(1);
    expect(signal.aborted).toBe(false);

    rerender(view(true, false));
    expect(signal.aborted).toBe(true);
  });
});

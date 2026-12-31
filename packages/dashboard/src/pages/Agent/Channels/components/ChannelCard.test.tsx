import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ChannelCard } from "./ChannelCard";
import {
  replacePluginChannelKinds,
  type ChannelKey,
} from "@/constants/channels";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) => fallback ?? key,
  }),
}));

afterEach(() => {
  cleanup();
  replacePluginChannelKinds([]);
});

it("renders the plugin description and exact icon, then falls back to the label when absent", () => {
  const entry = {
    kind: "acme",
    label: "Acme",
    icon: "data:image/svg+xml;base64,PHN2Zy8+",
    intro_url: "",
    plugin_id: "acme",
    description: "Connect Acme conversations",
  };
  const props = {
    channelKey: "acme" as ChannelKey,
    enabled: false,
    hasChannel: false,
    isHover: false,
    onClick: vi.fn(),
    onMouseEnter: vi.fn(),
    onMouseLeave: vi.fn(),
    onToggleEnabled: vi.fn(),
  };
  replacePluginChannelKinds([entry]);
  const { rerender } = render(<ChannelCard {...props} />);
  expect(screen.getByText(entry.description)).toBeInTheDocument();
  const iconImg = screen.getByRole("img", { name: "Acme" });
  expect(iconImg).toHaveAttribute("src", entry.icon);
  const iconSlot = iconImg.parentElement;
  expect(iconSlot).toHaveClass(
    "bg-transparent",
    "dark:bg-transparent",
    "after:hidden",
  );
  expect(iconSlot).not.toHaveClass("bg-muted/70", "dark:bg-white/[0.10]");
  replacePluginChannelKinds([{ ...entry, description: "" }]);
  rerender(<ChannelCard {...props} />);
  expect(screen.queryByText(entry.description)).not.toBeInTheDocument();
  expect(screen.getAllByText("Acme")).toHaveLength(2);
});

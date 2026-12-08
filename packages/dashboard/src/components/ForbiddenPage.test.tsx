import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";

import ForbiddenPage from "./ForbiddenPage";

describe("ForbiddenPage", () => {
  it("展示无权限文案并在点击返回对话后跳转到 /chat", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/admin/users"]}>
        <Routes>
          <Route path="/admin/users" element={<ForbiddenPage />} />
          <Route
            path="/chat"
            element={<div data-testid="chat-page">Chat</div>}
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText("common.noPermission")).toBeInTheDocument();
    expect(screen.getByText("common.noPermissionHint")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "common.backToChat" }));
    expect(screen.getByTestId("chat-page")).toHaveTextContent("Chat");
  });
});

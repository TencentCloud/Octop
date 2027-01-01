import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { a2a, type Job } from "@/api/modules/a2a";
import { inviteUrl } from "./invite";
import { Connect } from "./Connect";
import { Publish } from "./Publish";
import { Tasks } from "./Tasks";
import { Progress } from "./Progress";

vi.mock("@/api/modules/a2a", () => ({
  a2a: {
    discover: vi.fn(),
    connect: vi.fn(),
    publish: vi.fn(),
    skills: vi.fn(),
    tasks: vi.fn(),
    inspect: vi.fn(),
  },
}));
vi.mock("@/hooks/useCurrentUser", () => ({
  useCurrentUser: () => ({ id: 7 }),
}));
vi.mock("@/hooks/useServerTimezone", () => ({
  useServerTimezone: () => "UTC",
}));

const card = {
  name: "Assistant",
  description: "Peer description",
  skills: [],
  verified: true,
};
const url = "https://peer.example";
const button = (name: string) => screen.getByRole("button", { name });
const fill = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
function RouteProbe() {
  return <output data-testid="route">{useLocation().pathname}</output>;
}
function show(element: React.ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <MemoryRouter>
      <RouteProbe />
      <QueryClientProvider client={client}>{element}</QueryClientProvider>
    </MemoryRouter>,
  );
  return client;
}

describe("A2A collaboration", () => {
  beforeEach(() => vi.clearAllMocks());
  it("clears the key and preview when the destination changes and checks duplicate names", async () => {
    vi.mocked(a2a.discover).mockResolvedValue(card);
    const saved = vi.fn();
    show(
      <Connect saved={saved} close={vi.fn()} existingNames={["Assistant"]} />,
    );
    fill("a2a.address", url);
    fill("a2a.optionalKey", "secret");
    fireEvent.click(button("a2a.probe"));
    await screen.findByText("a2a.duplicate");
    expect(button("a2a.add")).toBeDisabled();
    expect(a2a.connect).not.toHaveBeenCalled();
    fill("a2a.address", "https://other.example");
    expect(screen.getByLabelText("a2a.optionalKey")).toHaveValue("");
    expect(screen.queryByText("a2a.verified")).not.toBeInTheDocument();
    fireEvent.click(button("a2a.probe"));
    await screen.findByText("a2a.verified");
    fill("a2a.nickname", "New name");
    fireEvent.click(button("a2a.add"));
    await waitFor(() => expect(saved).toHaveBeenCalled());
    expect(a2a.connect).toHaveBeenCalledWith({
      url: "https://other.example",
      token: undefined,
      name: "New name",
      agent_id: undefined,
    });
  });

  it("offers to update a recognized invitation without spending it before confirmation", async () => {
    vi.mocked(a2a.discover).mockResolvedValue(card);
    const address = "https://example.org/a2a/agent/" + "a".repeat(32);
    const code = "b".repeat(43);
    const existing = { agent_id: "local", name: "Saved", url: address };
    const saved = vi.fn();
    show(
      <Connect
        initial={inviteUrl(address, code)}
        connections={[existing]}
        saved={saved}
        close={vi.fn()}
        existingNames={["Saved"]}
      />,
    );
    fireEvent.click(button("a2a.probe"));
    await screen.findByText("a2a.updateExisting");
    expect(a2a.connect).not.toHaveBeenCalled();
    expect(screen.queryByText("a2a.add")).not.toBeInTheDocument();
    fireEvent.click(button("a2a.save"));
    await waitFor(() => expect(saved).toHaveBeenCalled());
    expect(a2a.connect).toHaveBeenCalledWith({ ...existing, code });
  });

  it("requires consent and never writes the issued token into the query cache", async () => {
    vi.mocked(a2a.publish).mockResolvedValue({
      token: "one-time-key",
      id: "id",
      label: "Client",
      url,
      skills: [],
    });
    const changed = vi.fn();
    const client = show(
      <Publish
        expert={{
          name: "Expert",
          agent_id: "host",
          kind: "managed",
          links: [],
          enabled: true,
        }}
        close={vi.fn()}
        changed={changed}
      />,
    );
    fill("a2a.label", "Client");
    expect(button("a2a.issue")).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(button("a2a.issue"));
    await screen.findByText("one-time-key");
    expect(changed).toHaveBeenCalledOnce();
    expect(JSON.stringify(client.getQueriesData({}))).not.toContain(
      "one-time-key",
    );
    fireEvent.click(button("a2a.copiedDone"));
    expect(screen.queryByText("one-time-key")).not.toBeInTheDocument();
    expect(button("a2a.issue")).toBeDisabled();
  });

  it("keeps invitation management separate and resets consent on permission changes", async () => {
    vi.mocked(a2a.skills).mockResolvedValue([]);
    show(
      <Publish
        expert={{
          name: "Expert",
          agent_id: "owner",
          kind: "expert",
          enabled: true,
          links: [{ id: "a", label: "Team", skills: [], url }],
        }}
        changed={vi.fn()}
        close={vi.fn()}
      />,
    );
    expect(screen.getByText("Team")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "a2a.newInvite" }));
    fill("a2a.label", "New team");
    fireEvent.click(screen.getByRole("checkbox"));
    expect(button("a2a.issue")).toBeEnabled();
    fireEvent.click(button("a2a.modes.custom"));
    expect(button("a2a.issue")).toBeDisabled();
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    fireEvent.click(screen.getByRole("radio", { name: "a2a.directoryTab" }));
    expect(screen.queryByText("a2a.issue")).not.toBeInTheDocument();
    expect(a2a.publish).not.toHaveBeenCalled();
  });

  it("exposes team progress to assistive technology", () => {
    show(
      <Progress
        task={{
          id: "t",
          status: { state: "TASK_STATE_WORKING" },
          steps: [
            { name: "Research", state: "done" },
            { name: "Review", state: "running", remote: true },
          ],
        }}
      />,
    );
    expect(
      screen.getByRole("progressbar", { name: "a2a.memberProgress" }),
    ).toHaveAttribute("aria-valuenow", "50");
    expect(
      screen.getByText("a2a.remote", { exact: false }),
    ).toBeInTheDocument();
  });

  it("filters pending work without removing other jobs", async () => {
    vi.mocked(a2a.tasks).mockResolvedValue([
      {
        agent_id: "one",
        label: "Review",
        task: { id: "first", status: { state: "TASK_STATE_AUTH_REQUIRED" } },
      },
      {
        agent_id: "two",
        label: "Summary",
        task: { id: "second", status: { state: "TASK_STATE_COMPLETED" } },
      },
    ]);
    show(<Tasks />);
    await screen.findByText("Summary");
    fireEvent.click(
      screen.getByRole("radio", { name: "a2a.taskFilters.attention" }),
    );
    expect(screen.queryByText("Summary")).not.toBeInTheDocument();
    expect(screen.getByText("Review")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "a2a.taskFilters.all" }));
    expect(screen.getByText("Summary")).toBeInTheDocument();
  });

  it("routes inbound approvals to the owner's chat and never offers a remote approval action", async () => {
    const job: Job = {
      agent_id: "host",
      key_id: "caller",
      label: "Client",
      task: { id: "job", status: { state: "TASK_STATE_AUTH_REQUIRED" } },
    };
    vi.mocked(a2a.tasks).mockResolvedValue([job]);
    vi.mocked(a2a.inspect).mockResolvedValue({ ...job.task, thread: "thread" });
    show(<Tasks initial={job} />);
    await screen.findByRole("button", { name: "a2a.approval" });
    expect(screen.queryByText("a2a.resume")).not.toBeInTheDocument();
    expect(a2a.inspect).toHaveBeenCalledWith(job);
    fireEvent.click(button("a2a.approval"));
    await waitFor(() =>
      expect(screen.getByTestId("route")).toHaveTextContent(
        "/chat/host/thread",
      ),
    );
  });
});

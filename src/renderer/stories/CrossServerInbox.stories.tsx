import { type AgentRuntimeSnapshot, CHANNEL_CHATS_CAPABILITY, type SidebarPinsSnapshot } from "@openbot/contracts/ipc";
import { SIDEBAR_PINS_CAPABILITY } from "@openbot/contracts/team-protocol/sidebar-pins-v1";
import type { Meta, StoryObj } from "storybook-solidjs-vite";
import { App } from "../src/App";
import { LEFT_PANEL_COLLAPSED_STORAGE_KEY, SERVER_VIEW_STORAGE_KEY } from "../src/layout-constants";
import { createMockOpenBot } from "../src/preview/mock-openbot";
import { OpenBotPlayground } from "../src/preview/OpenBotPlayground";
import { STORY_AGENT_SUMMARIES, STORY_SERVERS } from "./fixtures";
import { useStoredLayoutValue } from "./stored-layout-value";

const meta = { title: "App/Cross server inbox", component: App, parameters: { layout: "fullscreen" } } satisfies Meta<
  typeof App
>;
export default meta;

function createInboxMock() {
  const [local, team, offline] = STORY_SERVERS;
  const first = STORY_AGENT_SUMMARIES[0];
  if (!team || !offline || !first) throw new Error("Missing server fixtures");
  const mock = createMockOpenBot({
    agents: [
      ...STORY_AGENT_SUMMARIES,
      { ...first, id: "support", name: "Support", avatarSeed: "support", threadId: null },
    ],
    servers: [
      { ...local, name: "MacBook Pro" },
      {
        ...team,
        name: "Mac mini",
        compatibility: {
          localAppVersion: "preview",
          hostAppVersion: "preview",
          localProtocol: { minimum: 10, maximum: 10 },
          hostProtocol: { minimum: 10, maximum: 10 },
          negotiatedProtocol: 10,
          capabilities: [CHANNEL_CHATS_CAPABILITY, SIDEBAR_PINS_CAPABILITY],
        },
      },
      { ...offline, name: "Studio", hostedSleep: undefined },
    ],
    storyForeignAgent: false,
    channels: [
      {
        channel: {
          id: "studio",
          name: "Design team",
          title: "Product design",
          instructions: "Discuss the next release.",
          members: ["chief", "research", "sales", "support"].map((agentId) => ({ agentId })),
          leadAgentId: "chief",
          archived: false,
          revision: 1,
          createdAt: new Date(Date.now() - 37 * 60000).toISOString(),
        },
        messages: [],
      },
    ],
  });
  const { agent } = mock.api;
  const roster = agent.listAgents;
  const host = async (id?: string) => id ?? (await mock.api.servers.list()).find((server) => server.active)?.id;
  const start = Date.now();
  agent.listAgents = async (id) => {
    const remote = (await host(id)) === team.id;
    return (await roster(id)).map((item, index) => ({
      ...item,
      updatedAt: new Date(start - (index * 23 + (remote ? 8 : 2)) * 60000).toISOString(),
      preview: remote
        ? (["The next build is running.", "I found two other sources.", "The campaign is ready."][index] ??
          item.preview)
        : item.preview,
    }));
  };
  const runtime: AgentRuntimeSnapshot = {
    agents: [],
    activeTurns: [{ agentId: "chief", threadId: "thread-chief", turnId: "build" }],
    work: [],
    latestMessages: [],
    attentionComplete: true,
    pendingPrompts: [],
    pendingApprovals: [],
    pendingBrowserTakeovers: [],
    failedTurns: [],
  };
  agent.getRuntimeSnapshot = async (id) => ((await host(id)) === team.id ? runtime : null);
  let unread = true;
  const markRead = agent.markConversationRead;
  agent.markConversationRead = async (input, ...rest) => {
    const remote = (await host()) === team.id;
    const state = await markRead(input, ...rest);
    if (remote && input.agentId === "research") unread = false;
    return state;
  };
  agent.listConversationReads = async (id): ReturnType<typeof agent.listConversationReads> =>
    unread && (await host(id)) === team.id
      ? { research: { unreadCount: 2, throughMessageId: null, firstUnreadMessageId: "note" } }
      : {};
  const pins = new Map<string, SidebarPinsSnapshot>(
    [local, team].map((server) => [
      server.id,
      {
        items: [
          { kind: "channel", id: "studio" },
          { kind: "agent", id: server.id === local.id ? "chief" : "research" },
        ],
        updatedAt: new Date(start).toISOString(),
      },
    ]),
  );
  agent.getSidebarPins = async (id) => pins.get((await host(id)) ?? "") ?? { items: [], updatedAt: null };
  agent.setSidebarPins = async (input, id) => {
    const value = { ...input, updatedAt: new Date().toISOString() };
    pins.set((await host(id)) ?? "", value);
    return value;
  };
  return mock;
}

export const MultipleComputers: StoryObj<typeof meta> = {
  render: () => {
    useStoredLayoutValue(LEFT_PANEL_COLLAPSED_STORAGE_KEY, "false");
    useStoredLayoutValue(SERVER_VIEW_STORAGE_KEY, "rail");
    useStoredLayoutValue("openbot:all-server-chats", "true");
    return <OpenBotPlayground dependencies={{ createMock: createInboxMock, renderApp: () => <App /> }} />;
  },
};

import { withoutStudioProjects } from "@openbot/contracts/game-studio";
import {
  type AgentRuntimeSnapshot,
  CHANNEL_CHATS_CAPABILITY,
  type ServerSummary,
  type SidebarPin,
} from "@openbot/contracts/ipc";
import { AGENT_HIDDEN_CAPABILITY } from "@openbot/contracts/team-protocol/current";
import { SIDEBAR_PINS_CAPABILITY } from "@openbot/contracts/team-protocol/sidebar-pins-v1";
import {
  AGENTS_SYNC_COLLECTION,
  CHANNELS_SYNC_COLLECTION,
  CONVERSATION_READS_SYNC_COLLECTION,
  HIDDEN_AGENTS_SYNC_COLLECTION,
  SIDEBAR_PINS_SYNC_COLLECTION,
} from "@openbot/contracts/team-protocol/sync-collections";
import type { SidebarProps } from "@openbot/ui/features/sidebar/sidebar-types";
import { serverSupportsCapability } from "../servers/server-capabilities";
import type { InboxPort } from "./sidebar-port";

type Profile = Pick<
  SidebarProps["agents"][number],
  | "id"
  | "name"
  | "avatarSeed"
  | "avatarHue"
  | "avatarColor"
  | "avatarUrl"
  | "title"
  | "description"
  | "chatColor"
  | "updatedAt"
  | "preview"
>;
type Channel = Pick<
  NonNullable<SidebarProps["channels"]>[number],
  | "id"
  | "name"
  | "members"
  | "icon"
  | "imageUrl"
  | "archived"
  | "activeTasks"
  | "lastMessage"
  | "createdAt"
  | "unreadCount"
>;
export type ChatList = {
  agents: readonly Profile[];
  channels: readonly Channel[];
  hidden: ReadonlySet<string>;
  pins: readonly { kind: string; id: string }[];
  states: SidebarProps["agentStates"];
  waits?: SidebarProps["channelWaits"];
  reads?: Record<string, number>;
};
export const groups = ["pinned", "waiting", "working", "unread", "recent"] as const;
export type Group = (typeof groups)[number];
export type ChatRow = {
  serverId: string;
  serverName: string;
  id: string;
  kind: "agent" | "channel";
  name: string;
  preview: string;
  updatedAt: string;
  group: Group;
  count: number;
  state: Exclude<Group, "pinned">;
  profile?: Profile;
  channel?: Channel;
  members?: readonly Profile[];
};
export function chatKey(row: Pick<ChatRow, "serverId" | "kind" | "id">): string {
  return JSON.stringify([row.serverId, row.kind, row.id]);
}
export function rowsFor(server: Pick<ServerSummary, "id" | "name">, list: ChatList): ChatRow[] {
  const pins = new Set(list.pins.map((item) => `${item.kind}:${item.id}`));
  const host = { serverId: server.id, serverName: server.name };
  const rows: ChatRow[] = [];
  for (const agent of list.agents) {
    if (list.hidden.has(agent.id)) continue;
    const status = list.states[agent.id];
    const count = status?.kind === "unread" ? status.count : (list.reads?.[agent.id] ?? 0);
    const state =
      status?.kind === "waiting" || status?.kind === "limited"
        ? "waiting"
        : status?.kind === "working"
          ? "working"
          : count
            ? "unread"
            : "recent";
    rows.push({
      ...host,
      kind: "agent",
      id: agent.id,
      profile: agent,
      name: agent.name,
      preview: agent.preview,
      updatedAt: agent.updatedAt ?? "",
      group: pins.has(`agent:${agent.id}`) ? "pinned" : state,
      state,
      count,
    });
  }
  const roster = new Map(list.agents.filter((agent) => !list.hidden.has(agent.id)).map((agent) => [agent.id, agent]));
  for (const channel of list.channels) {
    if (channel.archived) continue;
    const state = list.waits?.[channel.id]
      ? "waiting"
      : channel.activeTasks
        ? "working"
        : channel.unreadCount
          ? "unread"
          : "recent";
    rows.push({
      ...host,
      kind: "channel",
      channel,
      members: channel.members.flatMap(({ agentId }) => roster.get(agentId) ?? []),
      id: channel.id,
      name: channel.name,
      preview: channel.lastMessage?.text ?? "",
      updatedAt: channel.lastMessage?.at ?? channel.createdAt,
      group: pins.has(`channel:${channel.id}`) ? "pinned" : state,
      state,
      count: channel.unreadCount,
    });
  }
  return rows;
}

export function groupChats(rows: ChatRow[], query: string, onlyUnread: boolean) {
  const words = query.trim().toLocaleLowerCase().split(/\s+/u);
  const result = new Map<Group, ChatRow[]>(groups.map((group) => [group, []]));
  for (const row of rows) {
    if (onlyUnread && !row.count) continue;
    const text = [row.name, row.serverName, row.preview].join(" ").toLocaleLowerCase();
    if (!words.every((word) => text.includes(word))) continue;
    result.get(row.group)?.push(row);
  }
  for (const bucket of result.values())
    bucket.sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0));
  return result;
}

function activity(snapshot: AgentRuntimeSnapshot): ChatList["states"] {
  const states: ChatList["states"] = {};
  for (const item of [
    ...snapshot.activeTurns,
    ...(snapshot.workingAgents ?? []),
    ...(snapshot.subagentTurns ?? []),
    ...(snapshot.backgroundWork ?? []),
  ]) {
    states[item.agentId] = { kind: "working" };
  }
  for (const [items, reason] of [
    [snapshot.pendingApprovals, "approval"],
    [snapshot.pendingPrompts, "question"],
    [snapshot.pendingBrowserTakeovers, "takeover"],
  ] as const) {
    for (const item of items) states[item.agentId] = { kind: "waiting", reason, detail: null };
  }
  return states;
}

const collections = new Set([
  AGENTS_SYNC_COLLECTION.name,
  CHANNELS_SYNC_COLLECTION.name,
  CONVERSATION_READS_SYNC_COLLECTION.name,
  HIDDEN_AGENTS_SYNC_COLLECTION.name,
  SIDEBAR_PINS_SYNC_COLLECTION.name,
]);

export type Feed = { list?: ChatList; failed?: boolean; savingPins?: boolean };
const IDLE_HOST_REFRESH_MS = 15_000;

// A remote snapshot arrives on the scoped event stream, sometimes before the request resolves.
// Keep a short, per-server projection. Never load a conversation or switch servers to build this list.
export function watchInbox(port: InboxPort, selected: () => string, publish: (serverId: string, feed: Feed) => void) {
  const feeds = new Map<
    string,
    {
      key: string;
      stop: () => void;
      changePin: (pin: SidebarPin, pinned: boolean) => Promise<void>;
      invalidate: (hide: boolean) => void;
      adopt: (snapshot: AgentRuntimeSnapshot) => void;
    }
  >();
  const stopEvents = port.onScopedEvent(({ serverId, event }) => {
    const feed = feeds.get(serverId);
    if (!feed) return;
    switch (event.type) {
      case "runtime-snapshot":
        feed.adopt(event.snapshot);
        break;
      case "hidden-agents-changed":
        feed.invalidate(true);
        break;
      case "agents-changed":
      case "turn-started":
      case "turn-completed":
      case "thread-turn-completed":
      case "prompt":
      case "approval":
      case "agent-input-resolved":
      case "browser-takeover-requested":
      case "browser-takeover-resolved":
      case "channels-changed":
      case "sidebar-pins-changed":
        feed.invalidate(false);
        break;
    }
  });
  const stopSync = port.onSyncChanged(({ serverId, name }) => {
    if (collections.has(name)) feeds.get(serverId)?.invalidate(name === HIDDEN_AGENTS_SYNC_COLLECTION.name);
  });
  function subscribe(server: ServerSummary, key: string) {
    const id = server.id;
    let closed = false;
    let version = 0;
    let runtimeVersion = 0;
    let states: ChatList["states"] = {};
    let list: ChatList | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let busy = false;
    let dirty = false;
    let savingPins = false;
    const supportsPins = serverSupportsCapability(server, SIDEBAR_PINS_CAPABILITY);
    function emit() {
      if (!closed) publish(id, list ? { list, savingPins } : {});
    }
    function adopt(snapshot: AgentRuntimeSnapshot) {
      if (closed) return;
      runtimeVersion++;
      states = activity(snapshot);
      if (list) {
        list = { ...list, states };
        emit();
      }
    }
    async function refresh() {
      if (busy || savingPins) {
        dirty = true;
        return;
      }
      busy = true;
      const at = version;
      const runtimeAt = runtimeVersion;
      const runtime = port
        .getRuntimeSnapshot(id)
        .then((value) => {
          if (value && runtimeAt === runtimeVersion && at === version) adopt(value);
        })
        .catch(() => undefined);
      try {
        const [agents, hidden, channels, reads, pins] = await Promise.all([
          port.listAgents(id),
          serverSupportsCapability(server, AGENT_HIDDEN_CAPABILITY) ? port.listHiddenAgents(id) : { agents: [] },
          serverSupportsCapability(server, CHANNEL_CHATS_CAPABILITY) ? port.listChannels(id) : [],
          port.listConversationReads(id).catch(() => null),
          supportsPins ? port.getSidebarPins(id).catch(() => null) : { items: [] },
        ]);
        if (closed || at !== version) return;
        list = {
          agents: withoutStudioProjects(agents).filter((agent) => !agent.hiddenAt),
          channels,
          hidden: new Set(hidden.agents.map((agent) => agent.agentId)),
          pins: pins?.items ?? list?.pins ?? [],
          states,
          reads: reads
            ? Object.fromEntries(Object.entries(reads).map(([key, value]) => [key, value.unreadCount]))
            : (list?.reads ?? {}),
        };
        emit();
      } catch {
        if (closed || at !== version) return;
        list = undefined;
        publish(id, { failed: true });
      } finally {
        await runtime;
        busy = false;
        if (dirty && !closed) invalidate(false);
      }
    }
    function invalidate(hide: boolean) {
      if (hide) {
        version++;
        list = undefined;
        emit();
      }
      if (closed || timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        dirty = false;
        void refresh();
      }, 100);
    }
    async function changePin(pin: SidebarPin, pinned: boolean) {
      if (!supportsPins || closed || !list || savingPins) return;
      savingPins = true;
      const at = ++version;
      emit();
      try {
        // The host replaces the whole pin list. Read it first and leave folder pins alone.
        const latest = await port.getSidebarPins(id);
        if (closed || at !== version || !list) return;
        const matches = (item: SidebarPin) => item.kind === pin.kind && item.id === pin.id;
        const saved =
          latest.items.some(matches) === pinned
            ? latest
            : await port.setSidebarPins(
                {
                  items: pinned ? [...latest.items, pin] : latest.items.filter((item) => !matches(item)),
                  ...(latest.folderItems ? { folderItems: latest.folderItems } : {}),
                },
                id,
              );
        if (!closed && at === version && list) list = { ...list, pins: saved.items };
      } finally {
        savingPins = false;
        emit();
        if (!closed) invalidate(false);
      }
    }
    feeds.set(id, {
      key,
      invalidate,
      adopt,
      changePin,
      stop: () => {
        closed = true;
        clearTimeout(timer);
      },
    });
    void refresh();
  }
  function reconcile(servers: readonly ServerSummary[]) {
    const keep = new Set<string>();
    for (const server of servers) {
      if (server.hidden || server.state !== "online" || server.capabilitiesPending) continue;
      keep.add(server.id);
      // Selection and ordering do not invalidate the roster or pictures of another host.
      const key = JSON.stringify([
        server.memberId,
        server.role,
        server.connectionSequence,
        server.compatibility?.capabilities,
      ]);
      const current = feeds.get(server.id);
      if (current?.key === key) continue;
      current?.stop();
      if (current) publish(server.id, {});
      subscribe(server, key);
    }
    for (const [id, feed] of feeds)
      if (!keep.has(id)) {
        feed.stop();
        feeds.delete(id);
        publish(id, {});
      }
  }
  function refreshIdle() {
    if (document.visibilityState !== "visible") return;
    const current = selected();
    for (const [id, feed] of feeds) if (id !== current) feed.invalidate(false);
  }
  const interval = setInterval(refreshIdle, IDLE_HOST_REFRESH_MS);
  document.addEventListener("visibilitychange", refreshIdle);
  return {
    reconcile,
    changePin: (id: string, pin: SidebarPin, pinned: boolean) => feeds.get(id)?.changePin(pin, pinned),
    retry: (id: string) => feeds.get(id)?.invalidate(false),
    close: () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshIdle);
      stopEvents();
      stopSync();
      for (const feed of feeds.values()) feed.stop();
      feeds.clear();
    },
  };
}

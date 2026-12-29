import type { OpenBotDesktopApi } from "@openbot/contracts/ipc";

export interface SidebarPort {
  agent: Pick<
    OpenBotDesktopApi["agent"],
    "getSidebarLayout" | "mutateSidebarLayout" | "getSidebarPins" | "setSidebarPins" | "seedSidebarPins"
  >;
  storage: Pick<OpenBotDesktopApi["storage"], "getDisk" | "getMachineMetrics">;
  hostAdmin: Pick<OpenBotDesktopApi["hostAdmin"], "getMachineAlerts">;
}

export type SidebarCardsPort = Pick<SidebarPort, "storage" | "hostAdmin">;

export function sidebarPort(): SidebarPort {
  return window.openbot;
}

export type InboxPort = Pick<
  OpenBotDesktopApi["agent"],
  | "listAgents"
  | "listChannels"
  | "getSidebarPins"
  | "setSidebarPins"
  | "listHiddenAgents"
  | "listConversationReads"
  | "getRuntimeSnapshot"
  | "onScopedEvent"
  | "onSyncChanged"
>;

export function inboxPort(): InboxPort {
  return window.openbot.agent;
}

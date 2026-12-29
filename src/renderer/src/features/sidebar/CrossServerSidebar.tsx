import { LOCAL_SERVER_ID, type ServerSummary } from "@openbot/contracts/ipc";
import { SIDEBAR_PINS_CAPABILITY } from "@openbot/contracts/team-protocol/sidebar-pins-v1";
import {
  ArrowUpRight,
  Button,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CircleDot,
  Folder,
  IconButton,
  Inbox,
  Input,
  MessageSquare,
  Pin,
  PinOff,
  Search,
} from "@openbot/ui";
import { AgentAvatar } from "@openbot/ui/features/agents/AgentAvatar";
import { ChannelAvatar } from "@openbot/ui/features/channels/ChannelAvatar";
import { ServerMark } from "@openbot/ui/features/servers/ServerRail";
import { sidebarMessageTime } from "@openbot/ui/features/sidebar/sidebar-filtering";
import { useText } from "@openbot/ui/text";
import { createMemo, For, onSettled, Show } from "solid-js";
import { serverSupportsCapability } from "../servers/server-capabilities";
import { type ChatList, type ChatRow, chatKey, groupChats, groups, rowsFor } from "./cross-server";
import type { CrossServerInbox } from "./cross-server-inbox";
import { CROSS_VERSION } from "./cross-version";

export function InboxSearch(props: { inbox: CrossServerInbox }) {
  const { t } = useText();
  return (
    <div class="inbox-search">
      <Search size={15} aria-hidden="true" />
      <Input
        type="search"
        aria-label={t("common.search")}
        placeholder={t("common.search")}
        value={props.inbox.query()}
        onValueChange={props.inbox.search}
        onKeyDown={(event) => {
          if (event.key === "Escape") props.inbox.search("");
        }}
      />
    </div>
  );
}

export function InboxSwitch(props: { inbox: CrossServerInbox; serverName: string }) {
  const { t } = useText();
  return (
    <fieldset class="inbox-scope" aria-label={t("sidebar.tabs.label")}>
      <Button
        variant="ghost"
        size="sm"
        title={t("settings.updates.version", { version: CROSS_VERSION })}
        aria-pressed={props.inbox.active() ? "true" : "false"}
        onClick={() => props.inbox.showAll(true)}
      >
        {t("sidebar.allServers")}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        aria-pressed={!props.inbox.active() ? "true" : "false"}
        title={props.serverName}
        onClick={() => props.inbox.showAll(false)}
      >
        {t("app.rail.creditsCurrent")}
      </Button>
      <Show when={props.inbox.active()}>
        <Button
          variant="ghost"
          size="sm"
          aria-pressed={props.inbox.unread() ? "true" : "false"}
          onClick={props.inbox.toggleUnread}
        >
          {t("sidebar.filter.unread")}
        </Button>
      </Show>
    </fieldset>
  );
}

const labels = {
  pinned: "chat.row.pinned",
  waiting: "sidebar.waiting.title",
  working: "sidebar.filter.working",
  unread: "sidebar.filter.unread",
  recent: "sidebar.order.recent",
} as const;
const icons = { pinned: Pin, waiting: CircleCheck, working: CircleDot, unread: Inbox, recent: MessageSquare } as const;

export function CrossServerSidebar(props: {
  inbox: CrossServerInbox;
  current: ChatList | null;
  serverId: string;
  agentId: string;
  channelId: string | null;
  open: (row: ChatRow) => void;
  changePin: (row: ChatRow) => void;
  popout: (row: ChatRow) => void;
  settings: (serverId: string, trigger: HTMLElement) => void;
}) {
  const { t } = useText();
  const inbox = props.inbox;
  const lists = createMemo(() =>
    inbox.hosts().map((server) => {
      const feed = inbox.feeds().get(server.id);
      const list = server.id === props.serverId && props.current ? props.current : feed?.list;
      return { server, list, failed: !list && feed?.failed };
    }),
  );
  const results = createMemo(() =>
    groupChats(
      lists().flatMap(({ server, list }) => (list && server.state === "online" ? rowsFor(server, list) : [])),
      inbox.query(),
      inbox.unread(),
    ),
  );
  const notices = createMemo(() => lists().filter(({ server, list }) => server.state !== "online" || !list));
  const folderRows = createMemo(() => {
    const byHost = new Map<string, ChatRow[]>();
    for (const group of groups) {
      for (const row of results().get(group) ?? []) {
        const bucket = byHost.get(row.serverId);
        if (bucket) bucket.push(row);
        else byHost.set(row.serverId, [row]);
      }
    }
    return byHost;
  });
  const pinnedHosts = createMemo(() =>
    lists().flatMap(({ server }) => {
      const pins = folderRows()
        .get(server.id)
        ?.filter((row) => row.group === "pinned");
      return pins?.length ? [{ server, pins }] : [];
    }),
  );
  const marks = createMemo(() => new Map(inbox.hosts().map((host) => [host.id, host])));
  const empty = () => folderRows().size === 0 && (!notices().length || !!inbox.query() || inbox.unread());
  const selected = (row: ChatRow) =>
    props.serverId === row.serverId &&
    (row.kind === "channel" ? props.channelId === row.id : !props.channelId && props.agentId === row.id);
  const renderChat = (row: () => ChatRow, inFolder = false) => (
    <InboxRow
      row={row()}
      server={marks().get(row().serverId)}
      inFolder={inFolder}
      selected={selected(row())}
      open={props.open}
      changePin={props.changePin}
      saving={inbox.feeds().get(row().serverId)?.savingPins === true}
      popout={props.popout}
    />
  );
  let nav: HTMLElement | undefined;
  let folders: HTMLElement | undefined;
  onSettled(() => {
    if (nav) nav.scrollTop = inbox.getScroll();
    if (folders) folders.scrollTop = inbox.getFoldersScroll();
  });
  return (
    <>
      <nav
        class="inbox-list"
        aria-label={t("sidebar.nav.label")}
        ref={(element) => {
          nav = element;
        }}
        onScroll={(event) => inbox.saveScroll(event.currentTarget.scrollTop)}
      >
        <For each={groups}>
          {(group) => {
            const Icon = icons[group];
            const rows = () => results().get(group) ?? [];
            const expanded = () => !inbox.collapsed().has(group);
            return (
              <Show when={rows().length > 0}>
                <section class="inbox-section" data-group={group}>
                  <Button
                    variant="ghost"
                    class="inbox-heading"
                    aria-expanded={expanded() ? "true" : "false"}
                    onClick={() => inbox.toggle(group)}
                  >
                    <Icon size={14} aria-hidden="true" />
                    <span>{t(labels[group])}</span>
                    <span class="inbox-total">{rows().length}</span>
                    <Show when={expanded()} fallback={<ChevronRight size={13} aria-hidden="true" />}>
                      <ChevronDown size={13} aria-hidden="true" />
                    </Show>
                  </Button>
                  <Show when={expanded()}>
                    <Show
                      when={group === "pinned"}
                      fallback={
                        <For each={rows()} keyed={chatKey}>
                          {(row) => renderChat(row)}
                        </For>
                      }
                    >
                      <For each={pinnedHosts()} keyed={(host) => host.server.id}>
                        {(host) => (
                          <section class="inbox-pinned-host" aria-label={host().server.name}>
                            <div class="inbox-pinned-heading">
                              <ServerMark server={host().server} class="inbox-mark" />
                              <span dir="auto">{host().server.name}</span>
                            </div>
                            <For each={host().pins} keyed={chatKey}>
                              {(row) => renderChat(row, true)}
                            </For>
                          </section>
                        )}
                      </For>
                    </Show>
                  </Show>
                </section>
              </Show>
            );
          }}
        </For>
        <Show when={empty()}>
          <p class="inbox-empty">
            {t(inbox.query() || inbox.unread() ? "sidebar.filter.noMatch" : "sidebar.empty.noAgents")}
          </p>
        </Show>
      </nav>
      <nav
        class="inbox-list inbox-folders"
        aria-label={t("sidebar.filter.folders")}
        ref={(el) => {
          folders = el;
        }}
        onScroll={(event) => inbox.saveFoldersScroll(event.currentTarget.scrollTop)}
      >
        <Button
          class="inbox-heading inbox-folders-title"
          variant="ghost"
          aria-expanded={inbox.foldersOpen() ? "true" : "false"}
          onClick={inbox.toggleFolders}
        >
          <Folder size={14} aria-hidden="true" />
          <span>{t("sidebar.filter.folders")}</span>
          <Show when={inbox.foldersOpen()} fallback={<ChevronRight size={13} aria-hidden="true" />}>
            <ChevronDown size={13} aria-hidden="true" />
          </Show>
        </Button>
        <Show when={inbox.foldersOpen()}>
          <For each={lists()} keyed={(item) => item.server.id}>
            {(item) => {
              const server = () => item().server;
              const online = () => server().state === "online";
              const ready = () => online() && !!item().list;
              const expanded = () => inbox.openHosts().has(server().id);
              const rows = () => folderRows().get(server().id) ?? [];
              const status = () =>
                online()
                  ? item().failed
                    ? t("server.hosted.tryAgain")
                    : t("common.loading")
                  : t(`server.state.${server().state}`);
              return (
                <section class="inbox-folder">
                  <Button
                    class="inbox-heading inbox-host"
                    variant="ghost"
                    aria-expanded={ready() ? (expanded() ? "true" : "false") : undefined}
                    disabled={!ready() && online() && !item().failed}
                    onClick={(event) => {
                      if (ready()) inbox.toggleHost(server().id);
                      else if (online()) inbox.retry(server().id);
                      else props.settings(server().id, event.currentTarget);
                    }}
                  >
                    <ServerMark server={server()} class="inbox-mark" />
                    <span class="inbox-folder-name" dir="auto">
                      {server().name}
                    </span>
                    <Show when={ready()} fallback={<span class="inbox-host-status">{status()}</span>}>
                      <span class="inbox-total">{rows().length}</span>
                      <Show when={expanded()} fallback={<ChevronRight size={13} aria-hidden="true" />}>
                        <ChevronDown size={13} aria-hidden="true" />
                      </Show>
                    </Show>
                  </Button>
                  <Show when={ready() && expanded()}>
                    <div class="inbox-folder-content">
                      <For
                        each={rows()}
                        keyed={chatKey}
                        fallback={
                          <p class="inbox-empty">
                            {t(inbox.query() || inbox.unread() ? "sidebar.filter.noMatch" : "sidebar.empty.noAgents")}
                          </p>
                        }
                      >
                        {(row) => renderChat(row, true)}
                      </For>
                    </div>
                  </Show>
                </section>
              );
            }}
          </For>
        </Show>
      </nav>
    </>
  );
}

function InboxRow(props: {
  row: ChatRow;
  server: ServerSummary | undefined;
  inFolder: boolean;
  selected: boolean;
  saving: boolean;
  open: (row: ChatRow) => void;
  changePin: (row: ChatRow) => void;
  popout: (row: ChatRow) => void;
}) {
  const { t, format } = useText();
  const row = () => props.row;
  const pinned = () => row().group === "pinned";
  const pinLabel = () => t(pinned() ? "sidebar.unpin" : "sidebar.pin");
  const canPin = () =>
    !!props.server &&
    !props.server.capabilitiesPending &&
    serverSupportsCapability(props.server, SIDEBAR_PINS_CAPABILITY);
  const time = () => (row().updatedAt ? sidebarMessageTime(row().updatedAt, format) : "");
  return (
    <div
      class="inbox-item"
      data-state={row().state}
      data-kind={row().kind}
      data-server={row().serverId}
      data-host={row().serverId === LOCAL_SERVER_ID ? "local" : "remote"}
    >
      <Button
        variant="ghost"
        class="inbox-chat"
        aria-current={props.selected ? "true" : undefined}
        onClick={() => props.open(row())}
      >
        <span class="inbox-avatar">
          <Show when={row().channel}>
            {(channel) => (
              <ChannelAvatar
                members={channel().members}
                agents={row().members ?? []}
                icon={channel().icon}
                imageUrl={channel().imageUrl}
                layout="cluster"
              />
            )}
          </Show>
          <Show when={row().profile}>{(profile) => <AgentAvatar agent={profile()} class="inbox-face" />}</Show>
          <Show when={!props.inFolder && props.server}>
            {(server) => <ServerMark class="inbox-avatar-mark" server={server()} />}
          </Show>
        </span>
        <span class="inbox-body">
          <span class="inbox-line">
            <span class="inbox-name" dir="auto">
              {row().name}
            </span>
            <Show when={!props.inFolder}>
              <span class="inbox-server" title={row().serverName} dir="auto">
                {row().serverName}
              </span>
            </Show>
            <Show when={row().count > 0}>
              <span class="inbox-count">
                <span aria-hidden="true">{row().count}</span>
                <span class="sr-only">{t("sidebar.state.unread", { count: row().count })}</span>
              </span>
            </Show>
            <span class="inbox-time">{time()}</span>
          </span>
          <span class="inbox-line inbox-sub">
            <Show
              when={row().group === "pinned" && row().state !== "recent"}
              fallback={<span class="inbox-preview">{row().preview}</span>}
            >
              <span class="inbox-status">{t(labels[row().state])}</span>
            </Show>
          </span>
        </span>
      </Button>
      <div class="inbox-actions">
        <Show when={canPin()}>
          <IconButton
            variant="ghost"
            size="icon-xs"
            label={pinLabel()}
            class="inbox-pin"
            disabled={props.saving}
            onClick={() => props.changePin(row())}
          >
            <Show when={pinned()} fallback={<Pin size={14} aria-hidden="true" />}>
              <PinOff size={14} aria-hidden="true" />
            </Show>
          </IconButton>
        </Show>
        <Show when={row().kind === "agent"}>
          <IconButton
            variant="ghost"
            size="icon-xs"
            label={t("sidebar.agentMenu.openWindow")}
            class="inbox-popout"
            onClick={() => props.popout(row())}
          >
            <ArrowUpRight size={14} aria-hidden="true" />
          </IconButton>
        </Show>
      </div>
    </div>
  );
}

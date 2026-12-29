import type { SidebarPin } from "@openbot/contracts/ipc";
import { createEffect, createMemo, createSignal, onSettled } from "solid-js";
import { usePlatform } from "../../platform";
import { readStored, writeStored } from "../../stored-value";
import { useAuth } from "../account/account-context";
import { useServers } from "../servers/servers-context";
import { type Feed, type Group, watchInbox } from "./cross-server";
import { inboxPort } from "./sidebar-port";

const key = "openbot:all-server-chats";

// Owned by the window, outside the keyed server scope. Switching conversations keeps
// the filter, scroll position and other servers' lists intact.
export function createCrossServerInbox() {
  const { servers, localServerHidden, activeServerId } = useServers();
  const { centralAuth } = useAuth();
  const platform = usePlatform();
  const [enabled, setEnabled] = createSignal(readStored(key) !== "false");
  const [query, setQuery] = createSignal("");
  const [unread, setUnread] = createSignal(false);
  const [collapsedGroups, setCollapsed] = createSignal<ReadonlySet<Group>>(new Set());
  const [collapsedSearch, setCollapsedSearch] = createSignal<ReadonlySet<Group>>(new Set());
  const searching = () => query().trim() !== "";
  const collapsed = () => (searching() ? collapsedSearch() : collapsedGroups());
  const [foldersOpen, setFoldersOpen] = createSignal(true);
  const [openHosts, setOpenHosts] = createSignal<ReadonlySet<string>>(new Set());
  let foldersScroll = 0;
  const [feeds, setFeeds] = createSignal<ReadonlyMap<string, Feed>>(new Map());
  const hosts = createMemo(() =>
    servers().filter(
      (server) =>
        !server.hidden &&
        !(server.kind === "local" && localServerHidden() && servers().some((other) => other.kind === "remote")),
    ),
  );
  const available = () => !platform.secondaryWindow && !platform.landingPreview && hosts().length > 1;
  const active = () => available() && enabled();
  const account = createMemo(() => {
    const state = centralAuth();
    return state.status === "signed_in" ? state.user.id : state.status;
  });
  let scrollTop = 0;
  let watcher: ReturnType<typeof watchInbox> | undefined;
  createEffect(account, () => {
    setQuery("");
    setUnread(false);
    setOpenHosts(new Set<string>());
    setCollapsed(new Set<Group>());
    setCollapsedSearch(new Set<Group>());
    setFoldersOpen(true);
    foldersScroll = 0;
    scrollTop = 0;
  });
  let watchingAccount: string | undefined;
  createEffect(
    () => ({ user: account(), servers: active() ? hosts() : [] }),
    ({ user, servers }) => {
      if (!servers.length || watchingAccount !== user) {
        watcher?.close();
        watcher = undefined;
        watchingAccount = user;
        setFeeds(new Map());
      }
      if (!servers.length) return;
      watcher ??= watchInbox(inboxPort(), activeServerId, (id, feed) =>
        setFeeds((previous) => {
          const next = new Map(previous);
          if (feed.list || feed.failed) next.set(id, feed);
          else next.delete(id);
          return next;
        }),
      );
      watcher.reconcile(servers);
    },
  );
  onSettled(() => () => watcher?.close());
  createEffect(activeServerId, (id, previous) => {
    // Reads on the outgoing host may have changed without a collection notification.
    if (previous && previous !== id) watcher?.retry(previous);
  });
  return {
    hosts,
    available,
    active,
    query,
    unread,
    collapsed,
    foldersOpen,
    toggleFolders: () => setFoldersOpen((open) => !open),
    openHosts,
    toggleHost: (id: string) =>
      setOpenHosts((previous) => {
        const next = new Set(previous);
        if (!next.delete(id)) next.add(id);
        return next;
      }),
    getFoldersScroll: () => foldersScroll,
    saveFoldersScroll: (top: number) => {
      foldersScroll = top;
    },
    feeds,
    getScroll: () => scrollTop,
    saveScroll: (top: number) => {
      scrollTop = top;
    },
    search: (value: string) => {
      scrollTop = 0;
      if (searching() !== !!value.trim()) setCollapsedSearch(new Set<Group>());
      setQuery(value);
    },
    toggleUnread: () => {
      scrollTop = 0;
      setUnread((value) => !value);
    },
    changePin: (id: string, pin: SidebarPin, pinned: boolean) => watcher?.changePin(id, pin, pinned),
    retry: (id: string) => watcher?.retry(id),
    showAll: (value: boolean) => {
      setEnabled(value);
      writeStored(key, String(value));
    },
    toggle: (group: Group) =>
      (searching() ? setCollapsedSearch : setCollapsed)((previous) => {
        const next = new Set(previous);
        if (next.has(group)) next.delete(group);
        else next.add(group);
        return next;
      }),
  };
}

export type CrossServerInbox = ReturnType<typeof createCrossServerInbox>;

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { runCauseEffect } from "../src/backend/effect-boundary";
import { OpenBotDatabase } from "../src/backend/openbot-database";
import { LATEST_SCHEMA_VERSION, migrateOpenBotDatabase } from "../src/backend/openbot-database-schema";
import { crossVersion } from "../src/renderer/src/features/sidebar/cross-version";

it("uses a fork build number without changing the upstream package", () => {
  expect(crossVersion("0.96.9")).toBe("0.96.10-cross.1");
  expect(crossVersion("0.96.10")).toBe("0.96.11-cross.1");
  expect(crossVersion("1.0.0-rc.1")).toBe("1.0.0-rc.1.cross.1");
});

it.each([...new Set([91, 92, LATEST_SCHEMA_VERSION - 1, LATEST_SCHEMA_VERSION])])(
  "opens desktop schema %i using main's migrations and retains old and new chats",
  async (version) => {
    const root = await mkdtemp(join(tmpdir(), "openbot-cross-upgrade-"));
    try {
      const seed = new DatabaseSync(join(root, "openbot.db"));
      try {
        migrateOpenBotDatabase(seed, { throughVersion: version });
        seed
          .prepare(`INSERT INTO projection_threads
          (thread_id, agent_id, title, active_turn_id, created_at, updated_at, last_event_sequence)
          VALUES ('existing', 'chief', 'Existing chat', NULL, '2026-10-01', '2026-10-01', 1)`)
          .run();
        const insert = seed.prepare(`INSERT INTO projection_thread_messages
          (thread_id, message_id, turn_id, author, status, created_at, ordinal, message_json,
            last_event_sequence, group_start, group_first, group_id, turn_rank)
          VALUES ('existing', ?, ?, ?, 'completed', ?, ?, ?, 2, ?, ?, ?, ?)`);
        const start = "2026-10-01T10:00:00.000Z";
        for (const [i, id] of ["ask", "update", "join", "answer"].entries()) {
          const author = i % 2 === 0 ? "user" : "assistant";
          const turnId = i === 1 ? "other" : "first";
          const createdAt = new Date(Date.parse(start) + i * 1000).toISOString();
          const json = JSON.stringify({
            id,
            author,
            turnId,
            createdAt,
            text: id,
            status: "completed",
            ...(i === 2 ? { steered: true } : {}),
          });
          const part = version >= 92 && i >= 2;
          const first = part ? 2 : i === 1 ? 1 : 0;
          insert.run(
            id,
            turnId,
            author,
            createdAt,
            i,
            json,
            new Date(Date.parse(start) + first * 1000).toISOString(),
            first,
            `turn:${turnId}${part ? "#1" : ""}`,
            i === 1 ? 3 : 4,
          );
        }
        seed.prepare("INSERT INTO projection_thread_reads VALUES ('existing', 'reader', 'answer', ?)").run(start);
      } finally {
        seed.close();
      }
      const agent = {
        id: "new-agent",
        provider: "codex" as const,
        name: "New",
        title: "",
        description: "",
        notifications: true,
        model: "gpt-5.6-luna",
        reasoningEffort: "medium" as const,
        threadId: "new-thread",
        workspacePath: root,
        preview: "",
        updatedAt: "2026-10-02T00:00:00.000Z",
        avatarSeed: "new",
        avatarHue: null,
        avatarUrl: null,
      };
      for (const first of [true, false]) {
        const db = new OpenBotDatabase(root);
        await runCauseEffect(db.initialize());
        try {
          expect(db.connection.prepare("SELECT MAX(version) AS v FROM schema_migrations").get()).toEqual({
            v: LATEST_SCHEMA_VERSION,
          });
          expect(db.readConversationPage("chief", "existing").messages.map((m) => m.text)).toEqual([
            "ask",
            "update",
            "join",
            "answer",
          ]);
          if (version === 91)
            expect(
              db.connection
                .prepare("SELECT through_message_id FROM projection_thread_reads WHERE member_id='reader'")
                .get(),
            ).toEqual({ through_message_id: "ask" });
          if (first) {
            db.replaceAgents("add-new-agent", [agent], "agents.updated");
            db.persistConversation(
              {
                agentId: agent.id,
                threadId: agent.threadId,
                activeTurnId: null,
                revision: 0,
                messages: [
                  { id: "after", author: "user", text: "New chat", createdAt: agent.updatedAt, status: "completed" },
                ],
              },
              "conversation.saved",
            );
          }
          expect(db.readConversation(agent.id, agent.threadId).messages.map((m) => m.text)).toEqual(["New chat"]);
          expect(db.connection.prepare("PRAGMA integrity_check").get()).toEqual({ integrity_check: "ok" });
          expect(db.connection.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
        } finally {
          db.close();
        }
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);

process.env.NODE_ENV = "test";
import { expect, test, describe, beforeEach, afterEach, beforeAll, afterAll } from "bun:test";
import { mkdtempSync, rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";

const tempDir = mkdtempSync(join(tmpdir(), "whatsapp-api-chats-test-"));
process.env.DATA_DIR = tempDir;
process.env.DB_PATH = join(tempDir, "messages.db");

import { getDb} from "../src/db/database.ts";
import chatsApi from "../src/api/chats.ts";
import { apiRateLimits } from "../src/api/utils.ts";

import { Hono } from 'hono';
import { evlog, type EvlogVariables } from "evlog/hono";
import { parseError } from "evlog";

describe("API /chats", () => {
    let db: any;
    let mockClient: any;
    let chats: any;

    beforeAll(async () => {
        
        db = getDb();
        mockClient = {
            myId: "me123@s.whatsapp.net"
        };
        const router = chatsApi(mockClient);
        chats = new Hono<EvlogVariables>();
        chats.use('*', evlog());
        
        chats.onError((err: Error, c: any) => {
            const parsed = parseError(err);
            return c.json({ error: parsed.message }, (parsed.status as any) || 500);
        });

        chats.route('/', router);
    });

    beforeEach(async () => {
        await db.clearAllData();
        apiRateLimits.clear();
    });

    afterAll(() => {
        if (tempDir) {
            rmSync(tempDir, { recursive: true, force: true });
        }
    });

    test("GET / should return list of chats", async () => {
        db.upsertChat("chat1", "User 1", false);
        db.upsertChat("chat2", "Group 1", true);

        const res = await chats.request("/");
        expect(res.status).toBe(200);
        const json = await res.json();
        expect(json.chats).toHaveLength(2);
        expect(json.chats.map((c: any) => c.chat_id)).toContain("chat1");
        expect(json.chats.map((c: any) => c.chat_id)).toContain("chat2");
    });

    test("GET / should correctly identify isMe", async () => {
        db.upsertChat(mockClient.myId, "Me", false);
        db.upsertChat("lid123@lid", "LID Variant", false); // Test LID variant matching my number part
        // mockClient.myId = me123@s.whatsapp.net, number part is me123
        db.upsertChat("me123@lid", "LID of Me", false);

        const res = await chats.request("/");
        const json = await res.json();
        
        const myChat = json.chats.find((c: any) => c.chat_id === mockClient.myId);
        expect(myChat.isMe).toBe(true);

        const lidOfMe = json.chats.find((c: any) => c.chat_id === "me123@lid");
        expect(lidOfMe.isMe).toBe(true);

        const otherLid = json.chats.find((c: any) => c.chat_id === "lid123@lid");
        expect(otherLid.isMe).toBe(false);
    });

    test("GET /search should find messages", async () => {
        db.upsertChat("chat1", "User 1", false);
        db.raw.query("INSERT INTO messages (message_id, chat_id, body, timestamp) VALUES (?, ?, ?, datetime('now'))")
              .run("msg1", "chat1", "Hello world");
        db.raw.query("INSERT INTO messages (message_id, chat_id, body, timestamp) VALUES (?, ?, ?, datetime('now'))")
              .run("msg2", "chat1", "Another message");

        const res = await chats.request("/search?q=world");
        expect(res.status).toBe(200);
        const json = await res.json();
        expect(json.messages).toHaveLength(1);
        expect(json.messages[0].body).toBe("Hello world");
    });

    test("GET /search should return 429 when rate limited", async () => {
        for (let i = 0; i < 30; i++) {
            await chats.request("/search?q=test");
        }
        const res = await chats.request("/search?q=test");
        expect(res.status).toBe(429);
    });

    test("GET /deleted should return deleted messages", async () => {
        db.upsertChat("chat1", "User 1", false);
        db.raw.query("INSERT INTO messages (message_id, chat_id, body, timestamp, is_deleted) VALUES (?, ?, ?, datetime('now'), 1)")
              .run("msg-del", "chat1", "Deleted msg");
        
        const res = await chats.request("/deleted");
        expect(res.status).toBe(200);
        const json = await res.json();
        expect(json.messages).toHaveLength(1);
        expect(json.messages[0].message_id).toBe("msg-del");
    });

    test("GET /:chatId/messages should return messages for a chat", async () => {
        db.upsertChat("chat1", "User 1", false);
        db.raw.query("INSERT INTO messages (message_id, chat_id, body, timestamp) VALUES (?, ?, ?, datetime('now'))")
              .run("msg1", "chat1", "Msg 1");
        
        const res = await chats.request("/chat1/messages");
        expect(res.status).toBe(200);
        const json = await res.json();
        expect(json.messages).toHaveLength(1);
        expect(json.messages[0].body).toBe("Msg 1");
        expect(json.hasMore).toBe(false);
        expect(json.hasNewer).toBe(false);
    });

    test("GET /:chatId/messages should paginate with before/beforeId and after/afterId including duplicate timestamps", async () => {
        db.upsertChat("chat1", "User 1", false);
        db.saveMessage({ message_id: "m1", chat_id: "chat1", body: "One", timestamp: 100 });
        db.saveMessage({ message_id: "m2", chat_id: "chat1", body: "Two-A", timestamp: 200 });
        db.saveMessage({ message_id: "m3", chat_id: "chat1", body: "Two-B", timestamp: 200 });
        db.saveMessage({ message_id: "m4", chat_id: "chat1", body: "Three", timestamp: 300 });
        db.saveMessage({ message_id: "m5", chat_id: "chat1", body: "Four", timestamp: 400 });

        const p1 = await (await chats.request("/chat1/messages?limit=2")).json();
        expect(p1.messages.map((m: any) => m.message_id)).toEqual(["m4", "m5"]);
        expect(p1.hasMore).toBe(true);
        expect(p1.hasNewer).toBe(false);

        const p2 = await (await chats.request(`/chat1/messages?limit=2&before=${p1.messages[0].timestamp}&beforeId=${p1.messages[0].message_id}`)).json();
        expect(p2.messages.map((m: any) => m.message_id)).toEqual(["m2", "m3"]);
        expect(p2.hasMore).toBe(true);

        const p3 = await (await chats.request(`/chat1/messages?limit=2&before=${p2.messages[0].timestamp}&beforeId=${p2.messages[0].message_id}`)).json();
        expect(p3.messages.map((m: any) => m.message_id)).toEqual(["m1"]);
        expect(p3.hasMore).toBe(false);

        // Forward pagination from m2
        const fwd = await (await chats.request(`/chat1/messages?limit=2&after=${p2.messages[0].timestamp}&afterId=${p2.messages[0].message_id}`)).json();
        expect(fwd.messages.map((m: any) => m.message_id)).toEqual(["m3", "m4"]);
        expect(fwd.hasNewer).toBe(true);
    });

    test("GET /:chatId/messages should support filter=deleted and filter=media", async () => {
        db.upsertChat("chat1", "User 1", false);
        db.saveMessage({ message_id: "m1", chat_id: "chat1", body: "Normal", timestamp: 100 });
        db.saveMessage({ message_id: "m2", chat_id: "chat1", body: "Deleted 1", timestamp: 200 });
        db.markDeleted("m2");
        db.saveMessage({ message_id: "m3", chat_id: "chat1", body: "Img", type: "image", has_media: true, media_path: "images/a.jpg", timestamp: 300 });
        db.saveMessage({ message_id: "m4", chat_id: "chat1", body: "Stk", type: "sticker", has_media: true, media_path: "stickers/s.webp", timestamp: 400 });

        const delJson = await (await chats.request("/chat1/messages?filter=deleted")).json();
        expect(delJson.messages.map((m: any) => m.message_id)).toEqual(["m2"]);

        const mediaJson = await (await chats.request("/chat1/messages?filter=media")).json();
        expect(mediaJson.messages.map((m: any) => m.message_id)).toEqual(["m3"]);
    });

    test("GET /:chatId/messages should support around=<messageId> and original_id", async () => {
        db.upsertChat("chat1", "User 1", false);
        for (let i = 1; i <= 7; i++) {
            db.saveMessage({
                message_id: `m${i}`,
                original_id: i === 4 ? "orig-4" : null,
                chat_id: "chat1",
                body: `Msg ${i}`,
                timestamp: i * 100,
            });
        }

        const res = await (await chats.request("/chat1/messages?around=orig-4&limit=3")).json();
        expect(res.targetMessageId).toBe("m4");
        expect(res.messages.map((m: any) => m.message_id)).toEqual(["m3", "m4", "m5"]);
        expect(res.hasMore).toBe(true);
        expect(res.hasNewer).toBe(true);

        const missing = await (await chats.request("/chat1/messages?around=nope&limit=3")).json();
        expect(missing.messages).toEqual([]);
        expect(missing.targetMessageId).toBeNull();
    });

    test("GET /search should scope by chatId and onlyDeleted", async () => {
        db.upsertChat("chat1", "User 1", false);
        db.upsertChat("chat2", "User 2", false);
        db.saveMessage({ message_id: "c1-a", chat_id: "chat1", body: "alpha kept", timestamp: 100 });
        db.saveMessage({ message_id: "c1-b", chat_id: "chat1", body: "alpha gone", timestamp: 200 });
        db.markDeleted("c1-b");
        db.saveMessage({ message_id: "c2-a", chat_id: "chat2", body: "alpha other", timestamp: 300 });
        db.markDeleted("c2-a");

        const scoped = await (await chats.request("/search?q=alpha&chatId=chat1")).json();
        expect(scoped.messages.map((m: any) => m.message_id)).toEqual(["c1-b", "c1-a"]);

        const delOnly = await (await chats.request("/search?q=alpha&chatId=chat1&onlyDeleted=true")).json();
        expect(delOnly.messages.map((m: any) => m.message_id)).toEqual(["c1-b"]);
    });

    test("POST /:chatId/read should mark chat as seen", async () => {
        db.upsertChat("chat1", "User 1", false);
        
        const res = await chats.request("/chat1/read", { method: "POST" });
        expect(res.status).toBe(200);
        
        const chat = db.raw.query("SELECT last_seen_deleted_at FROM chats WHERE chat_id = 'chat1'").get() as any;
        expect(chat.last_seen_deleted_at).toBeDefined();
        expect(chat.last_seen_deleted_at).not.toBeNull();
    });
});

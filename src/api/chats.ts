import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { getDb } from '../db/database.ts';
import { getClientIp, checkApiRateLimit } from './utils.ts';
import { WhatsAppConnection } from '../whatsapp/connection.ts';

import { type EvlogVariables } from 'evlog/hono';
import { createError } from 'evlog';
import { mutationBodyLimit } from './mutation-helpers.ts';

function clampQueryLimit(raw: string | undefined, fallback: number, max: number): number {
  let n = parseInt(raw || String(fallback), 10);
  if (Number.isNaN(n) || n <= 0) n = fallback;
  if (n > max) n = max;
  return n;
}

const chatsRouter = (client: WhatsAppConnection) => {
  const chats = new Hono<EvlogVariables>();

  chats.get('/', async (c) => {
    const db = getDb();
    const query = c.req.query('q');
    if (query && query.length > 100) {
      throw createError({
        message: 'Query too long',
        status: 400,
        why: 'The search query exceeds the maximum allowed length of 100 characters',
        fix: 'Use a shorter search query'
      });
    }
    const chatList = db.getChats(query);
    const myId = client.myId;

    // ⚡ Bolt Optimization: Hoist the expensive string split operation out of the loop
    // to reduce calculation from O(N) string splits to O(1).
    const myIdPrefix = myId ? myId.split('@')[0] : null;

    const enriched = chatList.map((chat: any) => ({
      ...chat,
      isMe: myId && (chat.chat_id === myId || (chat.chat_id.includes('@lid') && chat.chat_id.includes(myIdPrefix!)))
    }));

    return c.json({ chats: enriched });
  });

  chats.get('/search', async (c) => {
    const db = getDb();
    const ip = getClientIp(c);
    if (!checkApiRateLimit(ip, 'search', 30, 60_000)) {
      const logger = c.get('log');
      logger.set({ outcome: { error: 'rate_limited' } });
      logger.warn(`Search rate-limited for ${ip}`);
      throw createError({
        message: 'Too many search requests',
        status: 429,
        why: 'Maximum search requests exceeded for this IP',
        fix: 'Please wait a minute before trying again'
      });
    }
    const query = c.req.query('q') || '';
    if (query.length > 100) {
      throw createError({
        message: 'Query too long',
        status: 400,
        why: 'The search query exceeds the maximum allowed length of 100 characters',
        fix: 'Use a shorter search query'
      });
    }
    if (query.length < 2) return c.json({ messages: [] });
    const chatId = c.req.query('chatId') || undefined;
    const onlyDeleted = c.req.query('onlyDeleted') === 'true';
    const limit = clampQueryLimit(c.req.query('limit'), 50, 200);
    const messages = db.searchMessages(query, limit, chatId, onlyDeleted);
    return c.json({ messages });
  });

  chats.get('/deleted', async (c) => {
    const db = getDb();
    const limit = clampQueryLimit(c.req.query('limit'), 50, 1000);

    const messages = db.getDeletedMessages(limit);
    return c.json({ messages });
  });

  chats.get('/:chatId/messages', async (c) => {
    const db = getDb();
    const chatId = c.req.param('chatId') as string;

    const limit = clampQueryLimit(c.req.query('limit'), 200, 1000);
    const rawFilter = c.req.query('filter');
    const filter = rawFilter === 'deleted' || rawFilter === 'media' ? rawFilter : 'all';

    const around = c.req.query('around');
    if (around && around.length > 0 && around.length <= 256) {
      const result = db.getMessagesAround(chatId, around, limit, filter);
      if (!result) {
        return c.json({ messages: [], hasMore: false, hasNewer: false, targetMessageId: null });
      }
      return c.json(result);
    }

    const parseTs = (raw: string | undefined): number | null => {
      if (!raw) return null;
      const n = parseInt(raw, 10);
      return Number.isNaN(n) || n < 0 ? null : n;
    };
    const parseCursorId = (raw: string | undefined): string | null =>
      raw && raw.length > 0 && raw.length <= 256 ? raw : null;

    const before = parseTs(c.req.query('before'));
    const beforeId = parseCursorId(c.req.query('beforeId'));
    const after = parseTs(c.req.query('after'));
    const afterId = parseCursorId(c.req.query('afterId'));

    return c.json(db.getMessagesPage(chatId, { limit, before, beforeId, after, afterId, filter }));
  });

  chats.post('/:chatId/read', bodyLimit(mutationBodyLimit), async (c) => {
    const db = getDb();
    const chatId = c.req.param('chatId');
    db.markChatDeletedAsSeen(chatId);
    return c.json({ success: true });
  });

  return chats;
};

export default chatsRouter;

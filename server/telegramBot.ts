/**
 * Telegram Bot integration for SpyReels.
 * Users connect their Telegram account, then share Instagram / TikTok / YouTube
 * video links to the bot from mobile. The bot fetches metadata and saves them as
 * "collected reels" in the user's SpyReels dashboard.
 */

import { ENV } from "./_core/env";
import type { User } from "../drizzle/schema";
import {
  getTelegramConnectionByChatId,
  getTelegramConnectionByLinkCode,
  updateTelegramConnection,
} from "./db";
import { ingestCollectedReelByShortcode } from "./collectedReelIngest";
import {
  extractAllCollectedVideoUrlsAsync,
  type ParsedCollectedVideoUrl,
} from "./socialVideoUrl";
import { appAbsoluteUrl, siteOrigin } from "@shared/spyreelsOrigins";

const TELEGRAM_API = "https://api.telegram.org/bot";

// ── Telegram API helpers ──

async function sendMessage(chatId: string, text: string, parseMode: string = "HTML"): Promise<void> {
  const token = ENV.telegramBotToken;
  if (!token) return;
  try {
    const res = await fetch(`${TELEGRAM_API}${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: parseMode,
        disable_web_page_preview: false,
      }),
    });
    if (!res.ok) {
      console.error("[Telegram] sendMessage failed:", await res.text());
    }
  } catch (err) {
    console.error("[Telegram] sendMessage error:", err);
  }
}

/** Like sendMessage, but throws when Telegram does not accept the message (alerts must know). */
async function sendMessageOrThrow(chatId: string, text: string): Promise<void> {
  const token = ENV.telegramBotToken;
  if (!token) throw new Error("TELEGRAM_BOT_TOKEN is not configured");
  const res = await fetch(`${TELEGRAM_API}${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: true }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Telegram sendMessage ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

// ── Combine message text for URL parsing ──

type TelegramLinkEntity = {
  type: string;
  offset: number;
  length: number;
  url?: string;
};

export type TelegramVideoMessage = {
  text?: string;
  caption?: string;
  entities?: TelegramLinkEntity[];
  caption_entities?: TelegramLinkEntity[];
};

/** Combine message text, caption, and link entities (share-to-Telegram). */
export function messageTextForUrlParsing(message: TelegramVideoMessage): string {
  const parts: string[] = [];
  if (message.text?.trim()) parts.push(message.text.trim());
  if (message.caption?.trim()) parts.push(message.caption.trim());

  const addEntities = (
    entities: TelegramLinkEntity[] | undefined,
    source: string | undefined
  ) => {
    if (!entities?.length || !source) return;
    for (const entity of entities) {
      if (entity.type === "text_link" && entity.url) {
        parts.push(entity.url);
      } else if (entity.type === "url") {
        parts.push(source.substring(entity.offset, entity.offset + entity.length));
      }
    }
  };

  addEntities(message.entities, message.text);
  addEntities(message.caption_entities, message.caption);
  return parts.join("\n");
}

/**
 * One canonical extraction path for Telegram shares. This intentionally uses
 * the async social parser so TikTok vm/vt links are expanded even in messages
 * that also contain immediately parseable Instagram or YouTube URLs.
 */
export async function extractTelegramCollectedVideos(
  message: TelegramVideoMessage
): Promise<ParsedCollectedVideoUrl[]> {
  return extractAllCollectedVideoUrlsAsync(messageTextForUrlParsing(message));
}

// ── Handle incoming Telegram messages ──

export async function handleTelegramUpdate(update: any): Promise<void> {
  const message = update?.message;
  if (!message) return;

  const chatId = String(message.chat.id);
  const text = messageTextForUrlParsing(message);
  const username = message.from?.username || "";

  // Handle /start command
  if (text === "/start") {
    await sendMessage(chatId,
      `🔍 <b>Welcome to SpyReels Bot!</b>\n\n` +
      `I help you collect Instagram Reels, TikToks, and YouTube videos for transcription and AI script generation.\n\n` +
      `<b>How to connect:</b>\n` +
      `1. Go to <a href="https://spyreels.ai/settings">spyreels.ai/settings</a>\n` +
      `2. Click "Connect Telegram"\n` +
      `3. Copy your 6-digit link code\n` +
      `4. Send it here\n\n` +
      `Once connected, share an Instagram, TikTok, or YouTube link here and it will appear in your SpyReels dashboard! 🚀`
    );
    return;
  }

  // Handle /help command
  if (text === "/help") {
    await sendMessage(chatId,
      `📖 <b>SpyReels Bot Commands</b>\n\n` +
      `/start - Welcome message\n` +
      `/help - Show this help\n` +
      `/status - Check connection status\n` +
      `/disconnect - Disconnect your account\n\n` +
      `<b>How to use:</b>\n` +
      `Share an Instagram Reel, TikTok, or YouTube link and I'll save it to your SpyReels dashboard.\n\n` +
      `<b>From a mobile app:</b>\n` +
      `Tap Share → Share to Telegram → Select SpyReels Bot → Send\n\n` +
      `You can also paste multiple URLs in one message!`
    );
    return;
  }

  // Handle /status command
  if (text === "/status") {
    const connection = await getTelegramConnectionByChatId(chatId);
    if (connection) {
      await sendMessage(chatId,
        `✅ <b>Connected!</b>\n\nYour Telegram is linked to your SpyReels account. Share an Instagram, TikTok, or YouTube link and I'll save it for you.`
      );
    } else {
      await sendMessage(chatId,
        `❌ <b>Not connected</b>\n\nGo to <a href="${siteOrigin()}/settings">spyreels.ai/settings</a> to get your link code, then send it here.`
      );
    }
    return;
  }

  // Handle /disconnect command
  if (text === "/disconnect") {
    const connection = await getTelegramConnectionByChatId(chatId);
    if (connection) {
      await updateTelegramConnection(connection.id, { isConnected: 0, telegramChatId: null });
      await sendMessage(chatId,
        `🔓 <b>Disconnected!</b>\n\nYour Telegram is no longer linked to SpyReels. You can reconnect anytime from Settings.`
      );
    } else {
      await sendMessage(chatId, `You're not currently connected to any SpyReels account.`);
    }
    return;
  }

  // Check if message is a link code (6 alphanumeric characters)
  if (/^[A-Z0-9]{6}$/.test(text.toUpperCase())) {
    const code = text.toUpperCase();
    const connection = await getTelegramConnectionByLinkCode(code);

    if (!connection) {
      await sendMessage(chatId, `❌ Invalid or expired link code. Please generate a new one from <a href="${siteOrigin()}/settings">spyreels.ai/settings</a>.`);
      return;
    }

    if (connection.linkCodeExpiresAt < new Date()) {
      await sendMessage(chatId, `⏰ This link code has expired. Please generate a new one from <a href="${siteOrigin()}/settings">spyreels.ai/settings</a>.`);
      return;
    }

    // Link the account
    await updateTelegramConnection(connection.id, {
      telegramChatId: chatId,
      telegramUsername: username || null,
      isConnected: 1,
    });

    await sendMessage(chatId,
      `✅ <b>Connected successfully!</b>\n\n` +
      `Your Telegram is now linked to SpyReels. 🎉\n\n` +
      `Share Instagram Reel, TikTok, or YouTube links here and they will appear in your <b>Collected Reels</b> tab.\n\n` +
      `<b>Quick tip:</b> On mobile, tap Share → Telegram → Select this chat → Send!`
    );
    return;
  }

  // Check if user is connected
  const connection = await getTelegramConnectionByChatId(chatId);
  if (!connection) {
    const looksLikeVideo =
      /instagram\.com|instagr\.am|tiktok\.com|youtube\.com|youtu\.be/i.test(text);
    if (looksLikeVideo) {
      await sendMessage(chatId,
        `🔗 I see a video link, but you need to connect your SpyReels account first!\n\n` +
        `1. Go to <a href="${siteOrigin()}/settings">spyreels.ai/settings</a>\n` +
        `2. Click "Connect Telegram"\n` +
        `3. Send me the 6-digit code`
      );
    } else {
      await sendMessage(chatId,
        `Please connect your SpyReels account first. Go to <a href="${siteOrigin()}/settings">spyreels.ai/settings</a> and send me your link code.`
      );
    }
    return;
  }

  const parsedVideos = await extractTelegramCollectedVideos(message);

  if (parsedVideos.length === 0) {
    await sendMessage(chatId,
      `I didn't find any video links in your message. 🤔\n\n` +
      `Share an Instagram Reel, TikTok, or YouTube link.\n\n` +
      `Or share directly from the app!`
    );
    return;
  }

  // Process each video through the existing shared Collected Reels ingest path.
  const userId = connection.userId;
  let saved = 0;
  let retried = 0;
  let duplicates = 0;
  let errors = 0;

  for (const video of parsedVideos) {
    try {
      const result = await ingestCollectedReelByShortcode({
        userId,
        shortcode: video.externalId,
        reelUrl: video.canonicalUrl,
        source: "telegram",
        platform: video.platform,
      });

      if (result.action === "duplicate") {
        duplicates++;
      } else if (result.action === "retried") {
        retried++;
      } else {
        saved++;
      }
    } catch (err) {
      console.error(
        `[Telegram] Error saving ${video.platform} ${video.externalId}:`,
        err
      );
      errors++;
    }
  }

  // Send confirmation
  const parts: string[] = [];
  if (saved > 0) parts.push(`✅ ${saved} video${saved > 1 ? "s" : ""} saved to your dashboard!`);
  if (retried > 0) {
    parts.push(
      `🔄 ${retried} video${retried > 1 ? "s" : ""} re-queued (previous fetch failed or was still loading).`
    );
  }
  if (duplicates > 0) parts.push(`⚠️ ${duplicates} already in your collection.`);
  if (errors > 0) parts.push(`❌ ${errors} failed to save.`);

  let reply = parts.join("\n");
  if (saved > 0) {
    reply += `\n\n📊 View in <a href="${appAbsoluteUrl("/collected")}">Collected Reels</a> to remake into your voice!`;
  }

  await sendMessage(chatId, reply);
}

// ── Set up Telegram webhook ──

export async function setupTelegramWebhook(baseUrl: string): Promise<boolean> {
  const token = ENV.telegramBotToken;
  if (!token) {
    console.log("[Telegram] No bot token configured, skipping webhook setup");
    return false;
  }

  const webhookUrl = `${baseUrl}/api/telegram/webhook`;

  try {
    const res = await fetch(`${TELEGRAM_API}${token}/setWebhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: webhookUrl,
        allowed_updates: ["message"],
        drop_pending_updates: true,
      }),
    });

    const result = await res.json();
    if (result.ok) {
      console.log(`[Telegram] Webhook set to ${webhookUrl}`);
      return true;
    } else {
      console.error("[Telegram] Failed to set webhook:", result);
      return false;
    }
  } catch (err) {
    console.error("[Telegram] Error setting webhook:", err);
    return false;
  }
}

// ── Notify owner via Telegram ──

/**
 * Resolve the owner's user record: prefer `OWNER_OPEN_ID`, fall back to the
 * `ADMIN_EMAIL` identity that owns the admin panel. Returns null when neither
 * matches an existing user.
 */
async function getOwnerUser(): Promise<User | null> {
  const { getUserByOpenId, getUserByEmail } = await import("./db");
  if (ENV.ownerOpenId.trim()) {
    const byOpenId = await getUserByOpenId(ENV.ownerOpenId);
    if (byOpenId) return byOpenId;
  }
  const adminEmail = (process.env.ADMIN_EMAIL ?? "").trim().toLowerCase();
  if (adminEmail) {
    const byEmail = await getUserByEmail(adminEmail);
    if (byEmail) return byEmail;
  }
  return null;
}

/**
 * Send a notification message to the owner's Telegram account.
 * Looks up the owner's Telegram chat ID from their connected account.
 * Falls back silently if owner hasn't connected Telegram.
 */
/**
 * Operations chat for alerts (TELEGRAM_OPS_CHAT_ID). When set, alerts go
 * straight to that chat and do not depend on a customer account existing in
 * this database. Pure; exported for tests.
 */
export function opsTelegramChatId(env: Record<string, string | undefined> = process.env): string | null {
  const id = (env.TELEGRAM_OPS_CHAT_ID ?? "").trim();
  return /^-?\d{3,20}$/.test(id) ? id : null;
}

/** Outcome of one owner notification, for delivery monitoring. */
export type TelegramDelivery = "sent" | "not_configured" | "no_recipient" | "failed";

export async function notifyOwnerViaTelegram(message: string): Promise<TelegramDelivery> {
  const token = ENV.telegramBotToken;
  if (!token) return "not_configured";

  const opsChat = opsTelegramChatId();
  if (opsChat) {
    try {
      await sendMessageOrThrow(opsChat, message);
      return "sent";
    } catch (err) {
      console.warn("[Telegram] Ops chat notification failed:", err instanceof Error ? err.message : err);
      return "failed";
    }
  }

  try {
    const { getTelegramConnectionByUserId } = await import("./db");
    const ownerUser = await getOwnerUser();
    if (!ownerUser) {
      console.warn("[Telegram] Owner user not found, cannot send notification");
      return "no_recipient";
    }

    const connection = await getTelegramConnectionByUserId(ownerUser.id);
    if (!connection || !connection.telegramChatId) {
      console.warn("[Telegram] Owner has no Telegram connection, skipping notification");
      return "no_recipient";
    }

    await sendMessageOrThrow(connection.telegramChatId, message);
    console.log("[Telegram] Owner notification sent successfully");
    return "sent";
  } catch (err) {
    console.warn("[Telegram] Failed to send owner notification:", err);
    return "failed";
  }
}

// ── Get bot info for display ──

export async function getTelegramBotInfo(): Promise<{ username: string; name: string } | null> {
  const token = ENV.telegramBotToken;
  if (!token) return null;

  try {
    const res = await fetch(`${TELEGRAM_API}${token}/getMe`);
    const result = await res.json();
    if (result.ok && result.result) {
      return {
        username: result.result.username || "",
        name: result.result.first_name || "SpyReels Bot",
      };
    }
  } catch (err) {
    console.error("[Telegram] getMe error:", err);
  }
  return null;
}

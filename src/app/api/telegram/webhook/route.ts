import { connection, type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { timingSafeCompare } from "@/lib/auth/api-guard";
import {
  answerTelegramCallback,
  sendTelegramMessage,
} from "@/lib/telegram/client";
import {
  handleTelegramCallback,
  handleTelegramMessage,
} from "@/lib/telegram/handlers";

const telegramChatSchema = z.object({
  id: z.union([z.number(), z.string()]).transform((v) => String(v)),
});

const telegramUpdateSchema = z.object({
  update_id: z.number(),
  message: z
    .object({
      message_id: z.number(),
      chat: telegramChatSchema,
      text: z.string().optional(),
      voice: z
        .object({
          file_id: z.string(),
          duration: z.number().optional(),
          mime_type: z.string().optional(),
        })
        .optional(),
      audio: z
        .object({
          file_id: z.string(),
          duration: z.number().optional(),
          mime_type: z.string().optional(),
        })
        .optional(),
    })
    .optional(),
  callback_query: z
    .object({
      id: z.string(),
      data: z.string().optional(),
      message: z
        .object({
          message_id: z.number(),
          chat: telegramChatSchema,
        })
        .optional(),
    })
    .optional(),
});

function parseAllowedChatIds(raw: string | undefined): Set<string> {
  if (!raw) return new Set();
  return new Set(
    raw
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean),
  );
}

export async function POST(request: NextRequest) {
  await connection();

  const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim() ?? "";
  const providedSecret =
    request.headers.get("x-telegram-bot-api-secret-token") ?? "";

  if (
    !expectedSecret ||
    !providedSecret ||
    !timingSafeCompare(providedSecret, expectedSecret)
  ) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const allowedChatIds = parseAllowedChatIds(process.env.TELEGRAM_CHAT_ID);
  if (allowedChatIds.size === 0) {
    console.error("[telegram/webhook] TELEGRAM_CHAT_ID belum diisi.");
    return NextResponse.json({ ok: true });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: true });
  }

  const parsed = telegramUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ ok: true });
  }

  const update = parsed.data;

  try {
    if (update.callback_query) {
      const cq = update.callback_query;
      const chatId = cq.message?.chat.id;
      const messageId = cq.message?.message_id;

      if (!chatId || !messageId || !cq.data) {
        return NextResponse.json({ ok: true });
      }

      if (!allowedChatIds.has(chatId)) {
        await answerTelegramCallback(cq.id, "Akses ditolak.", true);
        return NextResponse.json({ ok: true });
      }

      await handleTelegramCallback({
        callbackQueryId: cq.id,
        chatId,
        messageId,
        data: cq.data,
      });
      return NextResponse.json({ ok: true });
    }

    if (update.message && (update.message.text || update.message.voice || update.message.audio)) {
      const chatId = update.message.chat.id;
      if (!allowedChatIds.has(chatId)) {
        await sendTelegramMessage(
          chatId,
          "Maaf, bot ini khusus untuk pemilik akun Monev MagangHub.",
        ).catch(() => {});
        return NextResponse.json({ ok: true });
      }

      const audioObj = update.message.voice ?? update.message.audio;
      await handleTelegramMessage({
        messageId: update.message.message_id,
        chatId,
        text: update.message.text ?? "",
        voice: audioObj
          ? {
              fileId: audioObj.file_id,
              mimeType: audioObj.mime_type || "audio/ogg",
              duration: audioObj.duration,
            }
          : undefined,
      });
      return NextResponse.json({ ok: true });
    }
  } catch (err) {
    console.error("[telegram/webhook] handler error:", err);
    const chatId =
      update.callback_query?.message?.chat.id ?? update.message?.chat.id;
    if (chatId && allowedChatIds.has(chatId)) {
      await sendTelegramMessage(
        chatId,
        "Terjadi kendala saat memproses permintaan. Silakan coba lagi.",
      ).catch(() => {});
    }
  }

  return NextResponse.json({ ok: true });
}

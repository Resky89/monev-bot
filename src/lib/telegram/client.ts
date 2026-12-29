export interface TelegramInlineButton {
  text: string;
  callback_data?: string;
  url?: string;
}

export interface TelegramInlineKeyboardMarkup {
  inline_keyboard: TelegramInlineButton[][];
}

export interface TelegramBotCommand {
  command: string;
  description: string;
}

export interface TelegramApiTransport {
  callApi<T = unknown>(
    method: string,
    body: Record<string, unknown>,
  ): Promise<T>;
}

function getBotToken(): string {
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token) {
    throw new Error("TELEGRAM_BOT_TOKEN belum diisi.");
  }
  return token;
}

export const defaultTelegramTransport: TelegramApiTransport = {
  async callApi<T = unknown>(
    method: string,
    body: Record<string, unknown>,
  ): Promise<T> {
    const token = getBotToken();
    const response = await fetch(
      `https://api.telegram.org/bot${token}/${method}`,
      {
        method: "POST",
        signal: AbortSignal.timeout(15_000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
    );

    const data = (await response.json()) as {
      ok: boolean;
      result?: T;
      description?: string;
    };

    if (!response.ok || !data.ok) {
      throw new Error(
        `Telegram API ${method} gagal: ${data.description ?? response.statusText}`,
      );
    }

    return data.result as T;
  },
};

export function escapeTelegramHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export async function sendTelegramMessage(
  chatId: string | number,
  text: string,
  replyMarkup?: TelegramInlineKeyboardMarkup,
  transport: TelegramApiTransport = defaultTelegramTransport,
): Promise<{ message_id: number }> {
  return transport.callApi<{ message_id: number }>("sendMessage", {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
  });
}

export async function editTelegramMessage(
  chatId: string | number,
  messageId: number,
  text: string,
  replyMarkup?: TelegramInlineKeyboardMarkup,
  transport: TelegramApiTransport = defaultTelegramTransport,
): Promise<void> {
  try {
    await transport.callApi("editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text,
      parse_mode: "HTML",
      disable_web_page_preview: true,
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    });
  } catch (err) {
    if (
      err instanceof Error &&
      err.message.toLowerCase().includes("message is not modified")
    ) {
      return;
    }
    throw err;
  }
}

export async function deleteTelegramMessage(
  chatId: string | number,
  messageId: number,
  transport: TelegramApiTransport = defaultTelegramTransport,
): Promise<void> {
  try {
    await transport.callApi("deleteMessage", {
      chat_id: chatId,
      message_id: messageId,
    });
  } catch {
    // Abaikan jika pesan sudah terhapus atau > 48 jam
  }
}

export async function sendTelegramTyping(
  chatId: string | number,
  transport: TelegramApiTransport = defaultTelegramTransport,
): Promise<void> {
  try {
    await transport.callApi("sendChatAction", {
      chat_id: chatId,
      action: "typing",
    });
  } catch {
    // Non-critical
  }
}

export async function answerTelegramCallback(
  callbackQueryId: string,
  text?: string,
  showAlert = false,
  transport: TelegramApiTransport = defaultTelegramTransport,
): Promise<void> {
  try {
    await transport.callApi("answerCallbackQuery", {
      callback_query_id: callbackQueryId,
      ...(text ? { text } : {}),
      ...(showAlert ? { show_alert: true } : {}),
    });
  } catch {
    // Callback mungkin kedaluwarsa
  }
}

export async function setTelegramCommands(
  commands: TelegramBotCommand[],
  transport: TelegramApiTransport = defaultTelegramTransport,
): Promise<void> {
  await transport.callApi("setMyCommands", { commands });
}

const MAX_VOICE_BYTES = 5 * 1024 * 1024; // 5 MB

export async function downloadTelegramFileAsBase64(
  fileId: string,
  transport: TelegramApiTransport = defaultTelegramTransport,
): Promise<{ base64: string; filePath: string }> {
  const fileInfo = await transport.callApi<{
    file_path?: string;
    file_size?: number;
  }>("getFile", { file_id: fileId });

  if (!fileInfo.file_path) {
    throw new Error("Path file audio Telegram tidak ditemukan.");
  }
  if (fileInfo.file_size && fileInfo.file_size > MAX_VOICE_BYTES) {
    throw new Error("Ukuran Voice Note terlalu besar (maksimal 5 MB).");
  }

  const token = getBotToken();
  const res = await fetch(
    `https://api.telegram.org/file/bot${token}/${fileInfo.file_path}`,
    { signal: AbortSignal.timeout(20_000) },
  );
  if (!res.ok) {
    throw new Error(`Gagal mengunduh Voice Note Telegram (HTTP ${res.status}).`);
  }

  const arrBuf = await res.arrayBuffer();
  if (arrBuf.byteLength > MAX_VOICE_BYTES) {
    throw new Error("Ukuran Voice Note melebihi batas 5 MB.");
  }

  return {
    base64: Buffer.from(arrBuf).toString("base64"),
    filePath: fileInfo.file_path,
  };
}

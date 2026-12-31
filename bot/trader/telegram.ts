// Optional Telegram notices. Missing token or chat id skips silently.

import { envString } from "../vest/env.js";
import type { HttpClient } from "../vest/types.js";

export async function notifyTelegram(text: string, http: HttpClient = fetch): Promise<void> {
  const token = envString("TELEGRAM_BOT_TOKEN");
  const chat = envString("TELEGRAM_CHAT_ID");
  if (!token || !chat) return;
  try {
    await http(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chat, text }),
    });
  } catch {
    // notices must never stop the trader
  }
}

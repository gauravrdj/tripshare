// Finds your Telegram chat ID for TELEGRAM_CHAT_ID.
//   1. Put TELEGRAM_BOT_TOKEN in .env (from @BotFather)
//   2. Open your bot in Telegram and tap Start
//   3. npm run telegram
import 'dotenv/config';

const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token) {
  console.log('Add TELEGRAM_BOT_TOKEN=... to your .env first (you get it from @BotFather in Telegram).');
  process.exit(1);
}

const call = (method) => fetch(`https://api.telegram.org/bot${token}/${method}`).then((r) => r.json());

const me = await call('getMe');
if (!me.ok) {
  console.log(`That bot token didn't work: ${me.description}`);
  process.exit(1);
}
console.log(`Bot found: @${me.result.username}\n`);

const updates = await call('getUpdates');
if (!updates.ok) {
  console.log(updates.description);
  if (updates.error_code === 409) {
    console.log('Your deployed app is already connected to this bot: send /start to the bot and it replies with your chat ID.');
  }
  process.exit(1);
}

const chats = new Map();
for (const u of updates.result) {
  const chat = u.message?.chat;
  if (chat?.type === 'private') chats.set(chat.id, [chat.first_name, chat.last_name].filter(Boolean).join(' '));
}

if (chats.size === 0) {
  console.log(`No messages yet. In Telegram, open @${me.result.username}, tap Start, then run this again.`);
} else {
  console.log('Put this line in your .env (and in Render):\n');
  for (const [id, name] of chats) console.log(`TELEGRAM_CHAT_ID=${id}    (${name})`);
}

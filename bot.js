// bot.js
// Flow:
//  1. Approved user sends a product name as plain text.
//  2. Bot shows an inline checklist of features (CPU, RAM, etc.) to pick.
//  3. User taps features (toggles), then taps "Search".
//  4. For each selected feature, bot Google-searches "<product name> <feature>",
//     feeds the snippets to a free LLM (Groq) to extract a clean value,
//     and replies with the results. No approval step - just informational.
//
// Access control: only approved users (or the admin) can use the bot.
// New users who send /start get added to a pending list and the admin
// gets an Approve/Deny prompt.

require('dotenv').config();
const { Telegraf, Markup } = require('telegraf');
const userStore = require('./lib/userStore');
const FEATURES = require('./lib/features');
const { searchSnippets } = require('./lib/tavilySearch');
const { extractFeatureValue } = require('./lib/groqExtract');

const BOT_TOKEN = process.env.BOT_TOKEN;
const ADMIN_CHAT_ID = process.env.ADMIN_CHAT_ID;

if (!BOT_TOKEN) {
  console.error('Missing BOT_TOKEN in .env file.');
  process.exit(1);
}
if (!ADMIN_CHAT_ID) {
  console.error('Missing ADMIN_CHAT_ID in .env file.');
  process.exit(1);
}

const bot = new Telegraf(BOT_TOKEN);

// In-memory session per chat: { productName, selected: Set<featureKey> }
const sessions = new Map();

function getSession(chatId) {
  if (!sessions.has(chatId)) {
    sessions.set(chatId, { productName: null, selected: new Set() });
  }
  return sessions.get(chatId);
}

function buildFeatureKeyboard(session) {
  const rows = [];
  for (let i = 0; i < FEATURES.length; i += 2) {
    const row = FEATURES.slice(i, i + 2).map((f) => {
      const checked = session.selected.has(f.key) ? '✅ ' : '';
      return Markup.button.callback(`${checked}${f.label}`, `toggle:${f.key}`);
    });
    rows.push(row);
  }
  rows.push([
    Markup.button.callback('🔍 Search', 'do_search'),
    Markup.button.callback('❌ Cancel', 'cancel')
  ]);
  return Markup.inlineKeyboard(rows);
}

// ---- Access control middleware ----

bot.use(async (ctx, next) => {
  const chatId = ctx.chat?.id;
  if (!chatId) return next();

  // Always allow /start (handled separately below) and admin actions.
  if (String(chatId) === String(ADMIN_CHAT_ID)) return next();

  const text = ctx.message?.text;
  const isStartCommand = text === '/start';

  if (userStore.isApproved(chatId, ADMIN_CHAT_ID)) {
    return next();
  }

  if (isStartCommand) {
    return next(); // handled in bot.start()
  }

  // Callback queries (button taps) from unapproved users - just ignore politely.
  if (ctx.callbackQuery) {
    return ctx.answerCbQuery('You are not approved to use this bot yet.');
  }

  if (userStore.isPending(chatId)) {
    return ctx.reply('Your access request is still waiting for admin approval.');
  }

  return ctx.reply('Please send /start to request access to this bot.');
});

// ---- /start & access requests ----

bot.start(async (ctx) => {
  const chatId = ctx.chat.id;

  if (userStore.isApproved(chatId, ADMIN_CHAT_ID)) {
    await ctx.reply(
      'Hi! Send me a product name (e.g. "Dell Wyse 5470") and I will help you find its specs.'
    );
    return;
  }

  if (userStore.isPending(chatId)) {
    await ctx.reply('Your access request is still waiting for admin approval.');
    return;
  }

  userStore.addPending(chatId);

  const requester =
    ctx.from.username ? `@${ctx.from.username}` : `${ctx.from.first_name || 'User'} (id: ${chatId})`;

  await ctx.reply('Your access request has been sent to the admin. Please wait for approval.');

  await bot.telegram.sendMessage(
    ADMIN_CHAT_ID,
    `New access request from ${requester}.`,
    Markup.inlineKeyboard([
      Markup.button.callback('✅ Approve', `approve:${chatId}`),
      Markup.button.callback('🚫 Deny', `deny:${chatId}`)
    ])
  );
});

// ---- Admin approve/deny handlers ----

bot.action(/^approve:(\d+)$/, async (ctx) => {
  if (String(ctx.chat.id) !== String(ADMIN_CHAT_ID)) return ctx.answerCbQuery();
  const chatId = Number(ctx.match[1]);
  userStore.approve(chatId);
  await ctx.answerCbQuery('Approved');
  await ctx.editMessageText(`Approved user (id: ${chatId}).`);
  await bot.telegram.sendMessage(
    chatId,
    'You have been approved! Send me a product name to get started.'
  );
});

bot.action(/^deny:(\d+)$/, async (ctx) => {
  if (String(ctx.chat.id) !== String(ADMIN_CHAT_ID)) return ctx.answerCbQuery();
  const chatId = Number(ctx.match[1]);
  userStore.deny(chatId);
  await ctx.answerCbQuery('Denied');
  await ctx.editMessageText(`Denied user (id: ${chatId}).`);
  await bot.telegram.sendMessage(chatId, 'Your access request was denied.');
});

// ---- Feature selection flow ----

bot.on('text', async (ctx) => {
  const text = ctx.message.text.trim();
  if (text.startsWith('/')) return; // commands handled elsewhere

  const chatId = ctx.chat.id;
  const session = getSession(chatId);
  session.productName = text;
  session.selected = new Set();

  await ctx.reply(
    `Product: "${text}"\nSelect the features you need, then tap Search:`,
    buildFeatureKeyboard(session)
  );
});

bot.action(/^toggle:(.+)$/, async (ctx) => {
  const chatId = ctx.chat.id;
  const session = getSession(chatId);
  const key = ctx.match[1];

  if (session.selected.has(key)) {
    session.selected.delete(key);
  } else {
    session.selected.add(key);
  }

  await ctx.answerCbQuery();
  await ctx.editMessageReplyMarkup(buildFeatureKeyboard(session).reply_markup);
});

bot.action('cancel', async (ctx) => {
  const chatId = ctx.chat.id;
  sessions.delete(chatId);
  await ctx.answerCbQuery('Cancelled');
  await ctx.editMessageText('Cancelled. Send a product name to start again.');
});

bot.action('do_search', async (ctx) => {
  const chatId = ctx.chat.id;
  const session = getSession(chatId);

  if (!session.productName) {
    await ctx.answerCbQuery('No product selected.');
    return;
  }

  if (session.selected.size === 0) {
    await ctx.answerCbQuery('Select at least one feature first.');
    return;
  }

  await ctx.answerCbQuery('Searching...');
  await ctx.editMessageText(`Searching for "${session.productName}"... this may take a moment.`);

  const results = [];

  for (const key of session.selected) {
    const feature = FEATURES.find((f) => f.key === key);
    try {
      const query = `${session.productName} ${feature.label}`;
      const snippets = await searchSnippets(query, 3);
      const value = await extractFeatureValue(session.productName, feature.label, snippets);
      results.push(`• ${feature.label}: ${value}`);
    } catch (err) {
      console.error(`Error fetching ${feature.label}:`, err.message);
      results.push(`• ${feature.label}: Error while searching`);
    }
    // Small delay between features to stay under Groq's free-tier
    // requests-per-minute / tokens-per-minute limits.
    await new Promise((resolve) => setTimeout(resolve, 1200));
  }

  const message = `*${escapeMarkdown(session.productName)}*\n\n${escapeMarkdown(results.join('\n'))}`;
  await ctx.reply(message, { parse_mode: 'MarkdownV2' });

  sessions.delete(chatId);
});

function escapeMarkdown(text) {
  if (text === null || text === undefined) return '';
  return String(text).replace(/([_*\[\]()~`>#+\-=|{}.!\\])/g, '\\$1');
}

bot.launch();
console.log('Bot started.');

process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));
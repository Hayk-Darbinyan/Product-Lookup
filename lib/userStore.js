// lib/userStore.js
// Very simple JSON-file-backed store for access control.

const fs = require('fs');
const path = require('path');

const DATA_FILE = path.join(__dirname, '..', 'data', 'users.json');

function load() {
  if (!fs.existsSync(DATA_FILE)) {
    return { approved: [], pending: [] };
  }
  return JSON.parse(fs.readFileSync(DATA_FILE, 'utf-8'));
}

function save(data) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2), 'utf-8');
}

function isApproved(chatId, adminChatId) {
  if (String(chatId) === String(adminChatId)) return true;
  const data = load();
  return data.approved.includes(chatId);
}

function isPending(chatId) {
  const data = load();
  return data.pending.includes(chatId);
}

function addPending(chatId) {
  const data = load();
  if (!data.pending.includes(chatId) && !data.approved.includes(chatId)) {
    data.pending.push(chatId);
    save(data);
  }
}

function approve(chatId) {
  const data = load();
  data.pending = data.pending.filter((id) => id !== chatId);
  if (!data.approved.includes(chatId)) {
    data.approved.push(chatId);
  }
  save(data);
}

function deny(chatId) {
  const data = load();
  data.pending = data.pending.filter((id) => id !== chatId);
  save(data);
}

module.exports = { isApproved, isPending, addPending, approve, deny };

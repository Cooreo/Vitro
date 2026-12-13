'use strict';
const { shell } = require('electron');
const entries = new Map();
let sequence = 0;
function listen(session, publish) {
  session.on('will-download', (_, item) => {
    const id = ++sequence;
    const row = { id, name: item.getFilename(), state: 'starting', item };
    entries.set(id, row);
    item.on('updated', (_, state) => {
      row.state = state;
      row.bytes = item.getReceivedBytes();
      row.total = item.getTotalBytes();
      publish();
    });
    item.once('done', (_, state) => {
      row.state = state;
      if (state === 'completed') row.path = item.getSavePath();
      delete row.item;
      publish();
    });
    publish();
  });
}
function list() {
  return Array.from(entries.values(), ({ id, name, bytes, total, state }) => ({
    id,
    name,
    bytes,
    total,
    state,
  })).reverse();
}
function action(id) {
  const row = entries.get(id);
  if (row?.item) row.item.cancel();
  else if (row?.path) shell.showItemInFolder(row.path);
}
module.exports = { listen, list, action };

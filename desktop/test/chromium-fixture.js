'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
function fixture(folder) {
  fs.mkdirSync(folder, { recursive: true });
  const link = { type: 'url', name: 'Night sky atlas', url: 'https://atlas.example/' };
  fs.writeFileSync(
    path.join(folder, 'Bookmarks'),
    JSON.stringify({
      version: 1,
      roots: {
        bookmark_bar: {
          name: 'Bookmarks bar',
          type: 'folder',
          children: [{ name: 'Astronomy', type: 'folder', children: [link] }],
        },
        other: { name: 'Other bookmarks', type: 'folder', children: [link] },
        synced: {
          name: 'Mobile',
          type: 'folder',
          children: [{ ...link, name: 'Moon phases', url: 'https://moon.example/' }],
        },
      },
    }),
  );
  function database(name, sql) {
    const db = new DatabaseSync(path.join(folder, name));
    try {
      db.exec(sql);
    } finally {
      db.close();
    }
  }
  database(
    'History',
    `CREATE TABLE urls(url TEXT,title TEXT,last_visit_time INTEGER,visit_count INTEGER);
    INSERT INTO urls VALUES ('https://stars.example/', 'Star chart',13348540800123999,7);`,
  );
  database(
    'Web Data',
    `CREATE TABLE keywords(keyword TEXT,short_name TEXT,url TEXT,prepopulate_id INTEGER);
    INSERT INTO keywords VALUES ('!sky','Sky index','https://sky.example/search?q={searchTerms}&lang=en',0),
    ('gh','GitHub','https://github.com/search?q={searchTerms}',0),('google.com','Google','https://www.google.com/search?q={searchTerms}',1);`,
  );
  return folder;
}
module.exports = { fixture };

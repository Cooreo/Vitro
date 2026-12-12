'use strict';
const { FiltersEngine, Request } = require('@ghostery/adblocker');
const { DEFAULT_BLOCK_PATTERNS } = require('../assets/shared/js/vitro-core');

// Keep navigation and first-party site functionality intact. Match network
// requests locally, without sending browsing history to a filtering service.
const rules = DEFAULT_BLOCK_PATTERNS.filter((host) => host.includes('.') && !host.includes('/')).map(
  (host) => `||${host}^$third-party`,
);
const engine = FiltersEngine.parse(rules.join('\n'));
function blocked({ url, referrer, resourceType }) {
  if (resourceType === 'mainFrame' || !/^https?:/.test(url)) return false;
  return engine.match(Request.fromRawDetails({ url, sourceUrl: referrer || '', type: resourceType }))
    .match;
}
module.exports = { blocked };

'use strict';

const { RAIL_WIDTH } = require('./constants');

/**
 * Geometry for the whole shell. Pure function so it can be unit tested and so
 * the renderer never has to guess where the page view sits.
 *
 *   { width, height }  ->  { rail, page, bar }
 *
 * - rail: the left strip owned by the window HTML (tabs, nav, window buttons).
 * - page: the area the active tab's WebContentsView must exactly cover.
 * - bar:  the command/address bar overlay, or null when it is closed. It is
 *         only as large as the visible bar so the page underneath stays
 *         clickable everywhere else.
 */
const BAR_HEIGHT = 56;
const BAR_MARGIN_X = 14;
const BAR_MARGIN_TOP = 12;

function computeLayout({ width, height, barOpen = false, barHeight = BAR_HEIGHT }) {
  const w = Math.max(0, Math.round(width));
  const h = Math.max(0, Math.round(height));

  const rail = { x: 0, y: 0, width: RAIL_WIDTH, height: h };
  const page = {
    x: RAIL_WIDTH,
    y: 0,
    width: Math.max(0, w - RAIL_WIDTH),
    height: h,
  };

  let bar = null;
  if (barOpen) {
    const barWidth = Math.max(0, page.width - BAR_MARGIN_X * 2);
    const heightOfBar = Math.max(0, Math.min(barHeight, page.height));
    bar = {
      x: RAIL_WIDTH + BAR_MARGIN_X,
      y: Math.min(BAR_MARGIN_TOP, Math.max(0, page.height - heightOfBar)),
      width: barWidth,
      height: heightOfBar,
    };
  }

  return { rail, page, bar };
}

function sameBounds(a, b) {
  if (!a || !b) return false;
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

module.exports = { computeLayout, sameBounds, BAR_HEIGHT, BAR_MARGIN_X, BAR_MARGIN_TOP };

'use strict';

/**
 * Vitro desktop constants.
 * Colours are solid hex values on purpose: the shell is opaque, nothing here
 * is allowed to be semi-transparent all the way down to the desktop.
 */
const COLORS = {
  window: '#08090b',   // BrowserWindow backdrop (never transparent)
  rail: '#0d0f13',     // left rail backing
  page: '#101317',     // behind the WebContentsView, visible while loading
  surface: '#151a20',  // bars, menus
  text: '#e8eef5',
  dim: '#8d98a6',
  accent: '#5ee6ff',
  danger: '#ff6b6b',
};

const RAIL_WIDTH = 64;          // left rail reserved for tabs / navigation
const MIN_WIDTH = 720;
const MIN_HEIGHT = 480;
const DEFAULT_WIDTH = 1280;
const DEFAULT_HEIGHT = 820;

const ZOOM_FACTORS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];
const DEFAULT_ZOOM = 1;

module.exports = {
  COLORS,
  RAIL_WIDTH,
  MIN_WIDTH,
  MIN_HEIGHT,
  DEFAULT_WIDTH,
  DEFAULT_HEIGHT,
  ZOOM_FACTORS,
  DEFAULT_ZOOM,
};

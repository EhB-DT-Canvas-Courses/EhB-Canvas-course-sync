'use strict';
// The class prefix: config.classPrefix, "cs_" when a config has none.
// css/*.css, theme/*.css and template.html are written with the placeholder "px_" instead, so the
// same files serve every prefix, and the theme can be built for two at once (build-theme.js).

const DEFAULT_PREFIX = 'cs_';

const classPrefix = (config) => config.classPrefix ?? DEFAULT_PREFIX;

/** The anchor at the top of every page. */
const topId = (config) => config.topId || `${classPrefix(config)}top`;

/** A source file with the real prefix filled in. */
const fillPrefix = (text, prefix) => text.replace(/\bpx_/g, () => prefix);

module.exports = { DEFAULT_PREFIX, classPrefix, topId, fillPrefix };

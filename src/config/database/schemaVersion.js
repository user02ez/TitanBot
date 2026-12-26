// Raise both whenever schema.js changes, so that `npm run migrate:check` and startup
// notice a database that has not been upgraded. Not configurable on purpose: a value
// from the environment could hide exactly that.
export const EXPECTED_SCHEMA_VERSION = 2;
export const EXPECTED_SCHEMA_LABEL = 'phase-1-2-launch-blockers';

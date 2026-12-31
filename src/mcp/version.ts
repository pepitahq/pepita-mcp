/**
 * The version the HOSTED MCP server announces about itself (serverInfo.version).
 *
 * One constant, read by the worker at runtime, so the version can't drift
 * between copies. The only other copy is `server.json`, which the MCP registry
 * reads and cannot import: keep the two in step.
 */
export const SERVER_VERSION = '0.33.1';

// Dumps the MCP surface (instructions, tools, resources + their contents) as JSON.
// Usage: tsx dump-surface.ts <entry module exporting registerTools, registerResources,
//        SERVER_INSTRUCTIONS, SERVER_VERSION> <out.json>
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

const [entry, out] = process.argv.slice(2);
const m = await import(pathToFileURL(entry).href);
const server = new McpServer({ name: 'pepita', version: 'x' }, { instructions: m.SERVER_INSTRUCTIONS });
m.registerTools(server, new Proxy({}, { get: () => () => { throw new Error('no client in dump'); } }));
m.registerResources(server, { appOrigin: 'https://app.pepita.dev' });
const [a, b] = InMemoryTransport.createLinkedPair();
await server.connect(b);
const client = new Client({ name: 'dump', version: '1' });
await client.connect(a);
const tools = (await client.listTools()).tools.sort((x, y) => x.name.localeCompare(y.name));
const resources = (await client.listResources()).resources;
const contents = await Promise.all(resources.map((r) => client.readResource({ uri: r.uri })));
writeFileSync(out, JSON.stringify({ instructions: client.getInstructions(), tools, resources, contents }, null, 2));
console.log(`${tools.length} tools, ${resources.length} resources → ${out}`);
process.exit(0);

// The tool core: the worker builds a client per request and passes it to registerTools.
export {
  makePepitaApi as makeClient,
  type PepitaApi as PepitaClient,
  type PepitaApiOptions as ClientOptions,
  type Encoding,
  type TreeFile,
  type TreeResponse,
  type SiteRef
} from '../platform';
export { registerTools, SERVER_INSTRUCTIONS } from './tools.js';
export { registerResources, UPLOAD_UI_URI } from './apps/upload-embed.js';
export { GUIDE_TOPICS, type GuideTopic } from './guide.js';
export { SERVER_VERSION } from './version.js';

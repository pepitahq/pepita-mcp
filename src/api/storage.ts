import type { UploadTarget } from '../platform/wire';

/** The pepita API client: Storage and upload requests, on the wire. */

/** One Storage file as `GET /api/v1/sites/[slug]/storage` lists it. */
export interface StorageFileWire {
  id: string;
  /** The safe name, which is also the address's last segment. */
  name: string;
  size: number;
  contentType: string;
  /** The public address on the CDN: what a page links to. */
  url: string;
  /** Unix SECONDS. */
  createdAt: number;
  /** The uploader's display name, or null. */
  uploadedBy: string | null;
}

export interface StorageUsage {
  usedBytes: number;
  /** null = unlimited. */
  limitBytes: number | null;
}

export interface StorageListing {
  files: StorageFileWire[];
  usage: StorageUsage;
}

/** What `create_upload_link` asks for. Validated by the app with
 *  `parseUploadRequestInput`, whose message comes back on a 400. */
export interface UploadRequestBody {
  target?: UploadTarget;
  ask?: string;
  slots?: Array<{ label: string; accept?: string[] }>;
}

export interface UploadRequestTicket {
  id: string;
  /** The page for the person: `app.pepita.dev/upload/{id}`. */
  url: string;
  /** Unix ms. */
  expiresAt: number;
  target: UploadTarget;
  /** `{origin}/api/v1/upload-requests/{id}`: the session-less routes the page, the
   *  embed and a shell all upload through. */
  apiBase: string;
}

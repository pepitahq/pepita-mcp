import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { PepitaApi } from '../../platform';
import { runDeleteEmailTemplate, runSaveEmailTemplate, runListEmailTemplates, runReadEmailTemplate, runWriteEmailTemplate, runListEmailTemplateImages, runDeleteEmailTemplateImage } from '../template-tools.js';
import { ok, failed } from './result.js';

export function registerEmailTools(server: McpServer, client: PepitaApi): void {
  server.registerTool(
    'list_email_templates',
    {
      title: 'List email templates',
      description:
        "List a pepita site's confirmation-email templates — one per form, matched by the form's " +
        '_form name. Docs: https://pepita.dev/developers/#list_email_templates',
      inputSchema: { slug: z.string() },
      annotations: { title: 'List email templates', readOnlyHint: true, destructiveHint: false, openWorldHint: false }
    },
    async ({ slug }) => {
      try {
        return ok(await runListEmailTemplates(client, slug));
      } catch (e) {
        return failed('list_email_templates', e);
      }
    }
  );

  server.registerTool(
    'read_email_template',
    {
      title: 'Read email template',
      description:
        'Read one confirmation-email template (envelope + HTML body + the sha needed to update it), ' +
        'addressed by its form name. {{field}} placeholders in the returned content fill from a ' +
        'submission in BOTH the subject and the body — HTML-escaped in the body, as-is in the ' +
        'plain-text subject. Docs: https://pepita.dev/developers/#read_email_template',
      inputSchema: { slug: z.string(), form_name: z.string() },
      annotations: { title: 'Read email template', readOnlyHint: true, destructiveHint: false, openWorldHint: false }
    },
    async ({ slug, form_name }) => {
      try {
        return ok(await runReadEmailTemplate(client, slug, form_name));
      } catch (e) {
        return failed('read_email_template', e);
      }
    }
  );

  server.registerTool(
    'write_email_template',
    {
      title: 'Write email template',
      description:
        'Create or update the confirmation email pepita sends when a form is submitted — UPSERT by ' +
        "form name (the form's _form value). Creating: html optional (pepita seeds a starter), and a " +
        'brand-new template is saved as it is created. UPDATING an existing template changes the ' +
        'WORKING COPY only — it does not change the emails people receive until it is saved, either ' +
        'with save_email_template or by the site owner in the editor (FORMS, the ' +
        "Save button on that form's block). Envelope " +
        'fields (subject, from, from_name, reply_to) are optional on both paths. reply_to is where a ' +
        'REPLY goes and is the one envelope field you must never invent: only the owner knows which ' +
        'of their mailboxes receives mail. Omit it to leave the current value untouched. The recipient is ALWAYS the ' +
        'form field named "email" — the form must contain an input named email (see ' +
        'get_building_guide topic "confirmation-emails"). {{field}} ' +
        'placeholders work in BOTH the subject and the html body — not body-only. They fill from ' +
        'the matching submission (HTML-escaped in the body; inserted as-is in the subject, which ' +
        'is plain text), and EVERY placeholder must name a field the form actually submits — a ' +
        'missing field aborts the send silently. ' +
        'Docs: https://pepita.dev/developers/#write_email_template',
      inputSchema: {
        slug: z.string(),
        form_name: z.string(),
        html: z.string().optional(),
        subject: z.string().optional(),
        from: z.string().optional().describe('sender address local part only, e.g. "info"'),
        from_name: z.string().optional().describe('sender display name shown in the inbox'),
        reply_to: z
          .string()
          .optional()
          .describe(
            'where a reply goes — ONE full address ("info@acme.com"), on any domain, needing no DNS setup. With none set a reply to the email is LOST: pepita sends from a subdomain, so the address a reply reaches is a mailbox nobody reads. Only ever a mailbox the owner named; omit to leave the current value alone, or pass "" to clear it'
          ),
        expected_sha: z.string().optional()
      },
      annotations: { title: 'Write email template', readOnlyHint: false, destructiveHint: true, openWorldHint: true }
    },
    async (args) => {
      try {
        return ok(await runWriteEmailTemplate(client, args));
      } catch (e) {
        return failed('write_email_template', e);
      }
    }
  );

  server.registerTool(
    'save_email_template',
    {
      title: 'Save email template',
      description:
        "Promote a template's working copy to the version people receive. Editing a template — with " +
        'write_email_template or in the editor — changes the working copy only; this ' +
        'is what makes those edits the email a visitor actually gets. Safe to call when nothing is ' +
        'pending: it reports that instead of failing. Docs: https://pepita.dev/developers/#save_email_template',
      inputSchema: { slug: z.string(), form_name: z.string() },
      annotations: { title: 'Save email template', readOnlyHint: false, destructiveHint: false, openWorldHint: true }
    },
    async ({ slug, form_name }) => {
      try {
        return ok(await runSaveEmailTemplate(client, slug, form_name));
      } catch (e) {
        return failed('save_email_template', e);
      }
    }
  );

  server.registerTool(
    'delete_email_template',
    {
      title: 'Delete email template',
      description:
        "Delete a form's confirmation-email template — confirmation emails for that form STOP going " +
        'out immediately. Docs: https://pepita.dev/developers/#delete_email_template',
      inputSchema: { slug: z.string(), form_name: z.string() },
      annotations: { title: 'Delete email template', readOnlyHint: false, destructiveHint: true, openWorldHint: true }
    },
    async ({ slug, form_name }) => {
      try {
        return ok(await runDeleteEmailTemplate(client, slug, form_name));
      } catch (e) {
        return failed('delete_email_template', e);
      }
    }
  );

  server.registerTool(
    'list_email_template_images',
    {
      title: 'List email template images',
      description:
        "List the images stored beside one confirmation-email template's body. In the body you write " +
        'with write_email_template, reference one by its BARE FILENAME — `<img src="hero.jpg">`, never ' +
        'the URL below — because pepita rewrites that filename to an absolute URL at SEND time, picking ' +
        "whichever site host matches the confirmation email's actual sending domain; a value that " +
        'already carries a host is left untouched forever, which would pin the image to a host that may ' +
        "not match where the email sends from. The URL below is only for confirming the image exists or " +
        'handing it to the site owner. There is no upload tool here: the site owner adds images in the ' +
        'editor, under Forms, since a model has no practical way to hand over image bytes. ' +
        'Docs: https://pepita.dev/developers/#list_email_template_images',
      inputSchema: { slug: z.string(), form_name: z.string() },
      annotations: { title: 'List email template images', readOnlyHint: true, destructiveHint: false, openWorldHint: false }
    },
    async ({ slug, form_name }) => {
      try {
        return ok(await runListEmailTemplateImages(client, slug, form_name));
      } catch (e) {
        return failed('list_email_template_images', e);
      }
    }
  );

  server.registerTool(
    'delete_email_template_image',
    {
      title: 'Delete email template image',
      description:
        "Permanently delete one image beside a confirmation-email template's body, by its name from " +
        'list_email_template_images. If the body still references it, that <img> breaks — check first ' +
        'with read_email_template. Docs: https://pepita.dev/developers/#delete_email_template_image',
      inputSchema: {
        slug: z.string(),
        form_name: z.string(),
        name: z.string().describe('the image name from list_email_template_images, e.g. "hero.jpg"')
      },
      annotations: { title: 'Delete email template image', readOnlyHint: false, destructiveHint: true, openWorldHint: true }
    },
    async ({ slug, form_name, name }) => {
      try {
        return ok(await runDeleteEmailTemplateImage(client, slug, form_name, name));
      } catch (e) {
        return failed('delete_email_template_image', e);
      }
    }
  );
}

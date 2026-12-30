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
        "List a pepita site's confirmation-email templates, one per form, by form name (its _form " +
        'value). ' +
        'Docs: https://pepita.dev/developers/#list_email_templates',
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
        'Read one confirmation-email template: subject, sender, HTML body, and the sha to pass when ' +
        'updating it. ' +
        'Docs: https://pepita.dev/developers/#read_email_template',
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
        'Create or update the confirmation email sent when a form is submitted, by form name (its _form ' +
        'value). A NEW template is saved at once (html optional; a starter is used). UPDATING one ' +
        "changes the working copy only, until save_email_template. It goes to the form's field named " +
        '"email", which must exist. {{field}} works in the subject and the body, and must name a field ' +
        'the form submits: a missing one silently stops the email. Omitted fields keep their value. ' +
        'Call get_building_guide with topic "confirmation-emails" first. ' +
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
            'ONE full address that receives replies, on any domain. Without it, replies are LOST. Never invent it: use only a mailbox the owner named. Omit to keep the current value, "" to clear it'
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
        "Make a template's working copy the email people receive. Safe to call when nothing is pending. " +
        'Docs: https://pepita.dev/developers/#save_email_template',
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
        "Delete a form's confirmation-email template. Its confirmation emails STOP at once. " +
        'Docs: https://pepita.dev/developers/#delete_email_template',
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
        'List the images stored with one confirmation-email template. In the email body, use the BARE ' +
        'FILENAME (`<img src="hero.jpg">`), never the URL listed here. Only the site owner can add ' +
        'images, in the editor under Forms. ' +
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
        'Permanently delete one image from a confirmation-email template. Check with ' +
        "read_email_template that the body doesn't use it. " +
        'Docs: https://pepita.dev/developers/#delete_email_template_image',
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

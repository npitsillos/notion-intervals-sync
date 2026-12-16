// Reading a Notion webhook request, shared by the hosted and self-hosted Workers.

import { verifyNotionSignature } from "./crypto.ts";
import type { NotionEvent } from "./sync.ts";

export type WebhookResult = { event: NotionEvent } | { response: Response };

/**
 * Returns the event to process, or the response to send right away:
 * 200 for the one-time verification POST, 400 for a non-JSON body, 401 for a bad signature.
 */
export async function readNotionWebhook(req: Request, webhookToken: string): Promise<WebhookResult> {
  const raw = await req.text();

  let body: any;
  try {
    body = JSON.parse(raw);
  } catch {
    return { response: new Response("bad json", { status: 400 }) };
  }

  // One-time subscription verification. It arrives unsigned, before the token is set:
  // copy it from `wrangler tail`, paste it into Notion's Verify dialog, save it as NOTION_WEBHOOK_TOKEN.
  // Only logged, never stored, so a forged one can't change anything.
  if (typeof body?.verification_token === "string") {
    console.log("NOTION VERIFICATION TOKEN:", body.verification_token);
    return { response: new Response("ok") };
  }

  if (!(await verifyNotionSignature(raw, req.headers.get("X-Notion-Signature"), webhookToken))) {
    return { response: new Response("bad signature", { status: 401 }) };
  }

  return { event: body as NotionEvent };
}

import { verify } from "@octokit/webhooks-methods";
import { WebhookPayloadSchema, type PRMetadata } from "../src/lib/types/webhook.js";
import { ALLOWED_EVENT_TYPES, ALLOWED_ACTIONS } from "../src/lib/config/constants.js";

export const maxDuration = 300;

async function processWebhookBackground(metadata: PRMetadata): Promise<void> {
  console.log("Background task stub — GitHub App auth and review logic come in Plan 2:", {
    prNumber: metadata.prNumber,
    owner: metadata.owner,
    repo: metadata.repo,
    headSha: metadata.headSha,
    installationId: metadata.installationId,
  });
}

export async function POST(request: Request): Promise<Response> {
  try {
    const rawBody = await request.text();

    const signatureHeader = request.headers.get("x-hub-signature-256");

    if (!signatureHeader) {
      return new Response("Invalid signature", { status: 401 });
    }

    const secret = process.env.GITHUB_WEBHOOK_SECRET;
    if (!secret) {
      console.error("GITHUB_WEBHOOK_SECRET environment variable is not set");
      return new Response("OK", { status: 200 });
    }

    const signatureValid = await verify(secret, rawBody, signatureHeader);

    if (!signatureValid) {
      return new Response("Invalid signature", { status: 401 });
    }

    const eventType = request.headers.get("x-github-event") ?? "";

    if (!ALLOWED_EVENT_TYPES.includes(eventType as (typeof ALLOWED_EVENT_TYPES)[number])) {
      return new Response("OK", { status: 200 });
    }

    const payload = JSON.parse(rawBody);

    const parsed = WebhookPayloadSchema.safeParse(payload);
    if (!parsed.success) {
      console.error("Invalid webhook payload:", parsed.error.format());
      return new Response("OK", { status: 200 });
    }

    const { action, pull_request, repository, installation } = parsed.data;

    if (!ALLOWED_ACTIONS.includes(action as (typeof ALLOWED_ACTIONS)[number])) {
      return new Response("OK", { status: 200 });
    }

    const metadata: PRMetadata = {
      prNumber: pull_request.number,
      owner: repository.owner.login,
      repo: repository.name,
      headSha: pull_request.head.sha,
      installationId: installation.id,
    };

    void processWebhookBackground(metadata);

    return new Response("OK", { status: 200 });
  } catch (error) {
    console.error("Webhook handler error:", error);
    return new Response("OK", { status: 200 });
  }
}

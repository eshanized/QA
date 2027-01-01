import { z } from "zod";

export const PullRequestPayloadSchema = z.object({
  number: z.number(),
  head: z.object({
    sha: z.string(),
  }),
  title: z.string(),
  body: z.string().nullable().optional(),
  draft: z.boolean().optional(),
  html_url: z.string(),
});

export const RepositoryPayloadSchema = z.object({
  owner: z.object({
    login: z.string(),
  }),
  name: z.string(),
});

export const WebhookPayloadSchema = z.object({
  action: z.string(),
  pull_request: PullRequestPayloadSchema,
  repository: RepositoryPayloadSchema,
  installation: z.object({
    id: z.number(),
  }),
  sender: z.object({
    login: z.string(),
  }),
});

export type PullRequestPayload = z.infer<typeof PullRequestPayloadSchema>;
export type RepositoryPayload = z.infer<typeof RepositoryPayloadSchema>;
export type WebhookPayload = z.infer<typeof WebhookPayloadSchema>;

export interface PRMetadata {
  prNumber: number;
  owner: string;
  repo: string;
  headSha: string;
  installationId: number;
  title?: string;
  body?: string | null;
  draft?: boolean;
}

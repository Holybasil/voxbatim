declare module "web-push" {
  export interface PushSubscription {
    endpoint: string
    keys: { p256dh: string; auth: string }
  }

  export interface SendOptions {
    TTL?: number
    urgency?: "very-low" | "low" | "normal" | "high"
    topic?: string
    timeout?: number
    vapidDetails?: { subject: string; publicKey: string; privateKey: string }
  }

  export interface SendResult {
    statusCode: number
    body: string
    headers: Record<string, string>
  }

  export class WebPushError extends Error {
    statusCode: number
    headers: Record<string, string>
    body: string
    endpoint: string
  }

  export function sendNotification(
    subscription: PushSubscription,
    payload: string | null,
    options?: SendOptions,
  ): Promise<SendResult>

  export function generateVAPIDKeys(): { publicKey: string; privateKey: string }
}

type PlatformAnnouncementQueue = {
  sendBatch: (messages: Array<{ body: { notificationId: string } }>) => Promise<void>;
};

type OmdaaWebhookQueue = {
  send: (body: { eventId: string }) => Promise<void>;
};

type WorkerEnvironment = {
  PLATFORM_ANNOUNCEMENT_PUSH_QUEUE?: PlatformAnnouncementQueue;
  OMDAA_WEBHOOK_EVENTS_QUEUE?: OmdaaWebhookQueue;
};

let workerEnvironment: WorkerEnvironment | undefined;

/** Set by the Cloudflare Worker entrypoint for the current isolate. */
export function setPushWorkerEnvironment(environment: unknown) {
  workerEnvironment = environment && typeof environment === "object"
    ? environment as WorkerEnvironment
    : undefined;
}

/** Read the existing announcement Push binding. */
export function getPlatformAnnouncementPushQueue() {
  return workerEnvironment?.PLATFORM_ANNOUNCEMENT_PUSH_QUEUE;
}

/** Read the isolated Omdaa inbound-message queue binding. */
export function getOmdaaWebhookEventsQueue() {
  return workerEnvironment?.OMDAA_WEBHOOK_EVENTS_QUEUE;
}

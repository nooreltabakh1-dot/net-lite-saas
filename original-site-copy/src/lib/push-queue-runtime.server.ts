type PlatformAnnouncementQueue = {
  sendBatch: (messages: Array<{ body: { notificationId: string } }>) => Promise<void>;
};

type WorkerEnvironment = {
  PLATFORM_ANNOUNCEMENT_PUSH_QUEUE?: PlatformAnnouncementQueue;
};

let workerEnvironment: WorkerEnvironment | undefined;

/** Set by the Cloudflare Worker entrypoint for the current isolate. */
export function setPushWorkerEnvironment(environment: unknown) {
  workerEnvironment = environment && typeof environment === "object"
    ? environment as WorkerEnvironment
    : undefined;
}

/** Read the Queue binding without importing Cloudflare-only modules into app code. */
export function getPlatformAnnouncementPushQueue() {
  return workerEnvironment?.PLATFORM_ANNOUNCEMENT_PUSH_QUEUE;
}

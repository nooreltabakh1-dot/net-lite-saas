type PlatformAnnouncementQueue = {
  sendBatch: (messages: Array<{ body: { notificationId: string } }>) => Promise<void>;
};

type WorkerEnvironment = {
  PLATFORM_ANNOUNCEMENT_PUSH_QUEUE?: PlatformAnnouncementQueue;
};

let workerEnvironment: WorkerEnvironment | undefined;

type WorkerExecutionContext = { waitUntil?: (promise: Promise<unknown>) => void };
let workerExecutionContext: WorkerExecutionContext | undefined;

/**
 * Cloudflare's execution context, kept so a webhook can answer the provider
 * immediately and finish its work after the response is sent. Without it a
 * slow reply holds the response open until the provider gives up and retries.
 */
export function setWorkerExecutionContext(context: unknown) {
  workerExecutionContext = context && typeof context === "object"
    ? context as WorkerExecutionContext
    : undefined;
}

export function getWorkerExecutionContext() {
  return workerExecutionContext;
}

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


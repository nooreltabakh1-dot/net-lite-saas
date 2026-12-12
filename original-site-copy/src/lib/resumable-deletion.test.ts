import { describe, expect, it } from "vitest";
import {
  DELETION_STORAGE_BATCH_SIZE,
  DELETION_STORAGE_MAX_BATCHES_PER_REQUEST,
  groupDeletionStorageItems,
} from "./resumable-deletion";

describe("resumable tenant deletion helpers", () => {
  it("groups storage items by bucket and deduplicates identical paths", () => {
    const grouped = groupDeletionStorageItems([
      { id: "1", bucket_id: "invoice-images", object_path: "tenant/a.jpg" },
      { id: "2", bucket_id: "invoice-images", object_path: "tenant/a.jpg" },
      { id: "3", bucket_id: "platform-subscription-proofs", object_path: "tenant/proof.pdf" },
      { id: "4", bucket_id: "invoice-images", object_path: "tenant/b.jpg" },
    ]);
    expect(grouped["invoice-images"].map((item) => item.id)).toEqual(["1", "4"]);
    expect(grouped["platform-subscription-proofs"].map((item) => item.id)).toEqual(["3"]);
  });

  it("ignores malformed empty paths and identifiers", () => {
    const grouped = groupDeletionStorageItems([
      { id: "", bucket_id: "invoice-images", object_path: "tenant/a.jpg" },
      { id: "2", bucket_id: "invoice-images", object_path: "   " },
    ]);
    expect(grouped["invoice-images"]).toEqual([]);
  });

  it("keeps each invocation bounded to 1,000 objects at most", () => {
    expect(DELETION_STORAGE_BATCH_SIZE * DELETION_STORAGE_MAX_BATCHES_PER_REQUEST).toBe(1000);
  });
});

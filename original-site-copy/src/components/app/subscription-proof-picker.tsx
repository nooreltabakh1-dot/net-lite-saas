import { useEffect, useRef, useState } from "react";

type SavedProof = {
  blob: Blob;
  name: string;
  type: string;
  lastModified: number;
  expiresAt: number;
};

type Props = {
  tenantId: string;
  file: File | null;
  onFileChange: (file: File | null) => void;
};

const DB_NAME = "net-lite-local-uploads";
const STORE_NAME = "subscription-proofs";
const MAX_AGE_MS = 30 * 60 * 1000;

function openProofDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("التخزين المحلي غير متاح في المتصفح."));
      return;
    }
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("تعذر فتح التخزين المحلي."));
  });
}

export async function saveSubscriptionProof(tenantId: string, file: File) {
  const db = await openProofDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put({
        blob: file,
        name: file.name,
        type: file.type,
        lastModified: file.lastModified,
        expiresAt: Date.now() + MAX_AGE_MS,
      } satisfies SavedProof, tenantId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("تعذر حفظ الصورة مؤقتًا على الجهاز."));
      tx.onabort = () => reject(tx.error ?? new Error("تم إلغاء حفظ الصورة المؤقت."));
    });
  } finally {
    db.close();
  }
}

export async function restoreSubscriptionProof(tenantId: string): Promise<File | null> {
  const db = await openProofDb();
  try {
    const saved = await new Promise<SavedProof | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const request = tx.objectStore(STORE_NAME).get(tenantId);
      request.onsuccess = () => resolve(request.result as SavedProof | undefined);
      request.onerror = () => reject(request.error ?? new Error("تعذر استعادة الصورة المحفوظة."));
    });
    if (!saved) return null;
    if (!saved.expiresAt || saved.expiresAt <= Date.now()) {
      await deleteSavedProof(tenantId);
      return null;
    }
    return new File([saved.blob], saved.name, {
      type: saved.type || saved.blob.type,
      lastModified: saved.lastModified || Date.now(),
    });
  } finally {
    db.close();
  }
}

export async function clearSavedSubscriptionProof(tenantId: string) {
  if (typeof indexedDB === "undefined") return;
  const db = await openProofDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(tenantId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("تعذر مسح نسخة الصورة المحلية."));
    });
  } finally {
    db.close();
  }
}

async function deleteSavedProof(tenantId: string) {
  await clearSavedSubscriptionProof(tenantId);
}

export function SubscriptionProofPicker({ tenantId, file, onFileChange }: Props) {
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [restoreMessage, setRestoreMessage] = useState("");
  const [localSaveWarning, setLocalSaveWarning] = useState("");
  const skipNextRestore = useRef(false);

  useEffect(() => {
    let active = true;
    if (file || !tenantId) return;
    if (skipNextRestore.current) {
      skipNextRestore.current = false;
      return;
    }
    void restoreSubscriptionProof(tenantId).then((restored) => {
      if (!active || !restored) return;
      onFileChange(restored);
      setRestoreMessage("تم استعادة الصورة المختارة بعد إعادة تحميل الصفحة.");
    }).catch((error) => {
      console.warn("Could not restore pending subscription proof from this device", error);
    });
    return () => { active = false; };
  }, [tenantId, file, onFileChange]);

  useEffect(() => {
    if (!file || !file.type.startsWith("image/")) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const chooseFile = (next: File | null) => {
    setRestoreMessage("");
    setLocalSaveWarning("");
    onFileChange(next);
    if (!next) {
      skipNextRestore.current = true;
      void clearSavedSubscriptionProof(tenantId).catch((error) => {
        console.warn("Could not clear local subscription proof", error);
      });
      return;
    }
    void saveSubscriptionProof(tenantId, next).catch((error) => {
      console.warn("Could not persist subscription proof across reloads", error);
      setLocalSaveWarning("الصورة مختارة، لكن تعذر حفظ نسخة مؤقتة لاستعادتها لو الصفحة أعادت التحميل.");
    });
  };

  return (
    <div className="space-y-3 rounded-xl border-2 border-dashed border-emerald-500/50 bg-background p-4">
      <div className="text-center">
        <div className="mx-auto mb-2 flex size-12 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-700">
          <span aria-hidden="true" className="text-2xl">↑</span>
        </div>
        <p className="font-bold">ارفع صورة إثبات التحويل</p>
        <p className="mt-1 text-xs text-muted-foreground">اختار صورة من المعرض أو الملفات (JPG أو PNG أو WEBP أو PDF) بحد أقصى 5 ميجابايت.</p>
      </div>

      <div className="space-y-2">
        <label htmlFor="subscription-proof-file" className="block text-sm font-semibold">
          {file ? "اختيار صورة مختلفة" : "اختيار صورة الإثبات"}
        </label>
        <input
          id="subscription-proof-file"
          type="file"
          accept="image/jpeg,image/png,image/webp,application/pdf,.jpg,.jpeg,.png,.webp,.pdf"
          className="block min-h-12 w-full cursor-pointer rounded-xl border border-input bg-background px-3 py-2 text-sm file:me-3 file:cursor-pointer file:rounded-lg file:border-0 file:bg-primary file:px-3 file:py-2 file:font-semibold file:text-primary-foreground"
          onChange={(event) => {
            const input = event.currentTarget;
            const selectedFile = input.files?.item(0) ?? null;
            if (selectedFile) chooseFile(selectedFile);
            // Allow selecting the same file again after removing it.
            input.value = "";
          }}
        />
        <p className="text-xs text-muted-foreground">بعد الاختيار المفروض يظهر اسم الملف ومعاينته تحت الحقل مباشرة.</p>
      </div>

      {file && (
        <div className="space-y-2 rounded-lg border bg-muted/40 p-3">
          {previewUrl ? (
            <img src={previewUrl} alt="معاينة إثبات التحويل" className="mx-auto max-h-56 max-w-full rounded-lg object-contain" />
          ) : (
            <div className="py-4 text-center text-3xl" aria-hidden="true">📄</div>
          )}
          <p className="break-all text-center text-sm font-semibold">{file.name}</p>
          <p className="text-center text-xs text-muted-foreground">{(file.size / 1024 / 1024).toFixed(2)} ميجابايت</p>
          <button type="button" onClick={() => chooseFile(null)} className="w-full rounded-lg border border-destructive/30 px-3 py-2 text-sm font-medium text-destructive">
            إزالة الصورة المختارة
          </button>
        </div>
      )}

      {restoreMessage && <p role="status" className="text-center text-xs font-medium text-emerald-700">{restoreMessage}</p>}
      {localSaveWarning && <p role="status" className="text-center text-xs text-amber-700">{localSaveWarning}</p>}
    </div>
  );
}

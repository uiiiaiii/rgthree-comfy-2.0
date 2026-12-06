/**
 * Thin wrapper over ComfyUI's Toast API.
 *
 * The Toast API is the platform's own way to report non-blocking problems, and unlike
 * `alert()` it does not stop the page, steal focus from the canvas, or draw an OS-styled
 * dialog on top of the dark UI.
 * See https://docs.comfy.org/custom-nodes/js/javascript_toast
 */

type Severity = "success" | "info" | "warn" | "error" | "secondary" | "contrast";

interface ToastOptions {
  severity?: Severity;
  summary?: string;
  detail?: unknown;
  life?: number;
}

function getToast(): {add: (o: ToastOptions) => void} | undefined {
  // The manager arrives with the Vue app; extensions may run before it exists.
  return (globalThis as any).app?.extensionManager?.toast;
}

/**
 * Shows a toast. Falls back to a console warning when the API is unavailable, so a missing
 * manager never turns into an exception inside a link handler.
 */
export function showToast(options: ToastOptions) {
  const toast = getToast();
  if (toast?.add) {
    toast.add(options);
    return;
  }
  console.warn(`[rgthree] ${options.summary ?? ""} ${String(options.detail ?? "")}`.trim());
}

/** Convenience for a rejected action that the user needs to correct. */
export function showWarning(summary: string, detail?: unknown, life = 6000) {
  showToast({severity: "warn", summary, detail, life});
}

/** Convenience for a genuine failure. */
export function showError(summary: string, detail?: unknown, life = 8000) {
  showToast({severity: "error", summary, detail, life});
}

// File > Open URL: asks for an address and opens it, reporting problems
// inside the dialog so the address can be fixed and retried.

const LAST_URL_KEY = "mdthing.lastUrl";

/**
 * The address of the raw file behind a link to a file's page on a code
 * hosting site (GitHub, GitLab, Bitbucket, Gist); other links are kept.
 * Adds https:// when no scheme is given.
 */
export function toRawUrl(input: string): string {
  let text = input.trim();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = "https://" + text;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return text;
  }
  const host = url.hostname.toLowerCase();
  const parts = url.pathname.split("/").filter(Boolean);

  // github.com/owner/repo/blob/ref/path → raw.githubusercontent.com/owner/repo/ref/path
  if ((host === "github.com" || host === "www.github.com") && parts[2] === "blob" && parts.length > 4) {
    return `https://raw.githubusercontent.com/${[parts[0], parts[1], ...parts.slice(3)].join("/")}`;
  }
  // gist.github.com/user/id → …/raw (the gist's first file)
  if (host === "gist.github.com" && parts.length === 2) {
    return `https://gist.github.com/${parts[0]}/${parts[1]}/raw`;
  }
  // gitlab.com/group/project/-/blob/ref/path → …/-/raw/ref/path
  if (host.includes("gitlab") && url.pathname.includes("/-/blob/")) {
    url.pathname = url.pathname.replace("/-/blob/", "/-/raw/");
    return url.toString();
  }
  // bitbucket.org/owner/repo/src/ref/path → …/raw/ref/path
  if (host === "bitbucket.org" && parts[2] === "src") {
    parts[2] = "raw";
    url.pathname = "/" + parts.join("/");
    return url.toString();
  }
  return url.toString();
}

/**
 * Show the dialog. `open` downloads and displays the document; if it
 * throws, the message is shown in the dialog. Resolves true once a document
 * was opened, false if the user cancelled.
 */
export function askForUrl(
  open: (url: string, signal: AbortSignal) => Promise<void>,
): Promise<boolean> {
  const dialog = document.getElementById("urlDialog") as HTMLDialogElement;
  const form = dialog.querySelector("form")!;
  const input = document.getElementById("urlInput") as HTMLInputElement;
  const error = document.getElementById("urlError")!;
  const openBtn = document.getElementById("urlOpen") as HTMLButtonElement;
  const cancelBtn = document.getElementById("urlCancel") as HTMLButtonElement;

  input.value = localStorage.getItem(LAST_URL_KEY) ?? "";
  error.textContent = "";
  setBusy(false);
  dialog.showModal();
  input.select();

  function setBusy(busy: boolean) {
    input.disabled = busy;
    openBtn.disabled = busy;
    openBtn.textContent = busy ? "Opening…" : "Open";
    dialog.classList.toggle("busy", busy);
  }

  return new Promise((resolve) => {
    let busy = false;
    let download: AbortController | null = null;

    const finish = (opened: boolean) => {
      download?.abort();
      form.removeEventListener("submit", onSubmit);
      cancelBtn.removeEventListener("click", onCancel);
      dialog.removeEventListener("cancel", onEsc);
      dialog.close();
      resolve(opened);
    };

    async function onSubmit(e: Event) {
      e.preventDefault();
      if (busy) return;
      const typed = input.value.trim();
      if (!typed) {
        error.textContent = "Enter the address of a Markdown file.";
        return;
      }
      const url = toRawUrl(typed);
      busy = true;
      setBusy(true);
      error.textContent = "";
      download = new AbortController();
      try {
        await open(url, download.signal);
        if (download.signal.aborted) return;
        download = null;
        localStorage.setItem(LAST_URL_KEY, typed);
        finish(true);
      } catch (err) {
        if (download?.signal.aborted) return;
        download = null;
        error.textContent = String(err instanceof Error ? err.message : err);
        busy = false;
        setBusy(false);
        input.focus();
      }
    }
    // Cancelling during a download closes the dialog and aborts the signal,
    // so the caller drops the result.
    const onCancel = () => finish(false);
    const onEsc = (e: Event) => {
      e.preventDefault();
      finish(false);
    };

    form.addEventListener("submit", onSubmit);
    cancelBtn.addEventListener("click", onCancel);
    dialog.addEventListener("cancel", onEsc);
  });
}

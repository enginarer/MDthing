import { getVersion } from "@tauri-apps/api/app";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { openUrl } from "@tauri-apps/plugin-opener";
import { AUTHOR, REPO_URL } from "./appInfo";

const $ = (id: string) => document.getElementById(id)!;

$("author").textContent = AUTHOR;

if (REPO_URL) {
  const link = document.createElement("a");
  link.href = REPO_URL;
  link.textContent = REPO_URL.replace(/^https?:\/\/(www\.)?/, "");
  link.title = REPO_URL;
  // Open in the user's browser, not inside this window.
  link.addEventListener("click", (e) => {
    e.preventDefault();
    if (isTauri()) openUrl(REPO_URL);
    else window.open(REPO_URL, "_blank", "noopener");
  });
  $("repo").appendChild(link);
} else {
  $("repo").textContent = "GitHub link coming soon";
  $("repo").classList.add("muted");
}

const close = () => (isTauri() ? getCurrentWindow().close() : window.close());
$("close").addEventListener("click", close);
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" || e.key === "Enter") close();
});

(isTauri() ? getVersion() : Promise.resolve("dev (browser preview)"))
  .then((v) => ($("version").textContent = v));

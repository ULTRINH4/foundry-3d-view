/**
 * Files on the user's own computer: save a text as one, ask for one to read. Plain DOM, so it works
 * in a browser, in Foundry's desktop app and on the dev page.
 */

/** Download `text` as a file. */
export function saveTextFile(name, text, type = "application/json") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

let input = null; // kept here: one that nothing holds may be thrown away while its window is open

/**
 * Open the computer's window to choose a file. Browsers allow it only from a click or a key press.
 * @param {string} accept   what the window lists, e.g. ".json,application/json"
 * @returns {Promise<File|null>}  null when it was closed without choosing
 */
export function pickFile(accept) {
  return new Promise((resolve) => {
    input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.addEventListener("change", (ev) => resolve(ev.target.files[0] ?? null));
    input.addEventListener("cancel", () => resolve(null));
    input.click();
  });
}

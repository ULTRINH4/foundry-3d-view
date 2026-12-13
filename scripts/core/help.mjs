/**
 * Where "Guide and shortcuts" (Configure 3D View > Help) leads. Pure.
 */

/**
 * The short guide in Portuguese (LEIAME.md in the repository) for a Portuguese interface, the
 * README otherwise.
 * @param {{url?:string, readme?:string}|null} mod   the module's links, from module.json
 * @param {string} [lang]                            the interface language, e.g. "pt-BR"
 * @returns {string} "" when the module gives no link
 */
export function guideUrl(mod, lang) {
  const repo = String(mod?.url ?? "").replace(/\/+$/, "");
  if (repo && /^pt\b/i.test(String(lang ?? ""))) return `${repo}/blob/main/LEIAME.md`;
  return mod?.readme || repo;
}

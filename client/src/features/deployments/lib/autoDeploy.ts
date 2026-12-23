import { isPrivateOrTailscaleIp } from './requirements';

/** The dashboard's own address when GitHub can call it, else empty: then the user has to enter one. The server checks it again. */
export function suggestedOrigin(origin: string): string {
  const host = new URL(origin).hostname;
  const local = isPrivateOrTailscaleIp(host) || host.startsWith('[') || !host.includes('.') || /\.(localhost|local|internal|lan)$/i.test(host);
  return local ? '' : origin;
}

/** One path per line, or separated by commas. */
export const splitPaths = (text: string) => [...new Set(text.split(/[\n,]/).map((p) => p.trim()).filter(Boolean))];

/** What an app in this folder should watch: its folder, or everything when it is the repository root. */
export const suggestedPaths = (rootDir: string) => {
  const dir = rootDir.trim().replace(/^(\.?\/)+|\/+$/g, '');
  return dir && dir !== '.' ? [dir] : [];
};

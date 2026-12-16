// Saving a file from the page. Inside the Claude viewer the page runs in a
// sandboxed frame that refuses downloads the page starts itself, so the file
// goes through the viewer's `downloads` capability (the viewer confirms it).
// Outside the viewer (local dev, a plain host) a normal link download is used.
import { CareerState, exportSave } from '../engine';

interface Downloads {
  save(req: { filename: string; data: string | Blob }): Promise<{ status: 'saved' | 'delivered' }>;
}
type ClaudeHost = { use?: (name: string) => Promise<unknown> };

let cap: Promise<Downloads | null> | null = null;
function downloadsCap(): Promise<Downloads | null> {
  const host = (window as unknown as { claude?: ClaudeHost }).claude;
  if (!host?.use) return Promise.resolve(null);
  cap ??= host.use('downloads').then((d) => (d as Downloads | null) ?? null, () => null);
  return cap;
}
// Ask early, so the answer is ready by the time someone clicks.
if (typeof window !== 'undefined') setTimeout(() => void downloadsCap(), 0);

export type DownloadResult = 'saved' | 'declined' | 'failed';

function linkDownload(filename: string, text: string): boolean {
  try {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    return true;
  } catch {
    return false;
  }
}

export async function downloadText(filename: string, text: string): Promise<DownloadResult> {
  const inViewer = !!(window as unknown as { claude?: ClaudeHost }).claude?.use;
  const d = await downloadsCap();
  if (d) {
    try {
      await d.save({ filename, data: text });
      return 'saved';
    } catch (e) {
      const code = (e as { code?: string })?.code;
      if (code === 'declined') return 'declined';
      if (code === 'rate_limited') return 'failed';
    }
  }
  // Outside the viewer a link download works; inside it, it is refused.
  if (!inViewer) return linkDownload(filename, text) ? 'saved' : 'failed';
  return 'failed';
}

export function saveFileName(s: CareerState): string {
  const base = s.name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'career';
  const when = s.phase === 'season' ? `${s.year}-wk${s.week}` : `${s.year}-offseason`;
  return `${base}-${when}.json`;
}

/** Download the career as a .json save file; returns a message for the toast. */
export async function downloadSave(s: CareerState): Promise<string> {
  const r = await downloadText(saveFileName(s), exportSave(s));
  if (r === 'saved') return `Save file downloaded (${saveFileName(s)}).`;
  if (r === 'declined') return 'Download cancelled.';
  return 'This view could not download the file. Use Saves → Copy save JSON instead.';
}

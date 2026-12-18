/**
 * Optional recorded demo track. To use one, put the audio file in public/demo/
 * and set `file` to its name; Vite copies public/ into the build as-is. While
 * this is null the app uses the demo song it synthesises itself
 * (src/audio/demo-song.ts), so the test always works with one click.
 */
export const DEMO_TRACK: { title: string; file: string } | null = null;

/** Where the demo file is served from. BASE_URL keeps it working under the
 *  GitHub Pages /masked/ path as well as on the local dev server. */
export function demoTrackUrl(file: string): string {
  return `${import.meta.env.BASE_URL}demo/${encodeURIComponent(file)}`;
}

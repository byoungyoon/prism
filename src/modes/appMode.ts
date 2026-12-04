// Which work mode an app runs in. PPTX now lives in the separate Prism Slides app, so the Prism app
// has no mode tabs and always runs in the default mode — a "pptx" remembered from older versions is
// ignored, so nobody gets stuck on a PPTX screen with no tab to leave it. Prism Slides is always PPTX.
export const SLIDES_MODE = "pptx";
export const APP_MODE = "default";

/** the fixed mode for this app: Prism Slides → "pptx", Prism → "default" */
export function fixedMode(slides: boolean): string {
  return slides ? SLIDES_MODE : APP_MODE;
}

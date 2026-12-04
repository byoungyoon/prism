// Which app this page belongs to. The same code builds two apps: Prism (index.html → dist/) and Prism
// Slides (slides.html → dist-slides/, the PPTX-only one). vite.config.ts `define` puts a plain true/false
// here in a build, so code behind `SLIDES ? … : …` for the other app is left out of its bundle. On the
// dev server it reads slides.html's inline `window.__PRISM_SLIDES__`, set before any module runs.
// A dynamic import() behind the flag uses `__PRISM_SLIDES__` itself (App.tsx, modes/registry.ts…): the
// bundler only skips that file when the literal is in the same module, not through this export.
export const SLIDES: boolean = __PRISM_SLIDES__;

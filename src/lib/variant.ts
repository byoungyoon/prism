// Which app this page belongs to. The same code builds two apps: Prism (index.html) and Prism Slides
// (slides.html, the PPTX-only one). slides.html sets `__PRISM_SLIDES__` in an inline script before any
// module runs, so the flag is known from the first import on.
export const SLIDES: boolean = (globalThis as { __PRISM_SLIDES__?: boolean }).__PRISM_SLIDES__ === true;

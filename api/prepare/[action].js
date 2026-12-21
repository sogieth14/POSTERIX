export { GET, PUT, POST, OPTIONS } from '../_lib/handler.js';

// One run writes several drafts, a few seconds apart to stay inside the free AI limits.
export const maxDuration = 300;

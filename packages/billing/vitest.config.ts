import { defineConfig } from 'vitest/config';

// PDF tests embed and subset Noto fonts (CPU-heavy): allow 60 s under a loaded full run.
export default defineConfig({ test: { name: 'billing', environment: 'node', passWithNoTests: true, testTimeout: 60_000 } });

CREATE TABLE flights (
  number text PRIMARY KEY,
  manifest jsonb NOT NULL -- @type Manifest check isManifest from './src/manifest.ts'
);

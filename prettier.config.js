import sharedConfig from '@maxpatiiuk/prettier-config';

export default {
  ...sharedConfig,
  // The XML plugin also recognizes .ts/.tsx as translation/XML file extensions.
  overrides: [
    { files: '*.{ts,tsx,mts,cts}', options: { parser: 'typescript' } },
  ],
};

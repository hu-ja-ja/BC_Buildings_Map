import { defineConfig } from 'astro/config';
import solid from '@astrojs/solid-js';

export default defineConfig({
  site: 'https://hu-ja-ja.github.io',
  base: '/BC_Buildings_Map',
  output: 'static',
  integrations: [solid()],
});

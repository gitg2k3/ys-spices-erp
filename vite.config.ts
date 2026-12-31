import vue from '@vitejs/plugin-vue';
import vueJsx from '@vitejs/plugin-vue-jsx';
import frappeui from 'frappe-ui/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  // The Frappe server features (proxy, boot data, build output) are off: this prototype has no backend.
  // resolveType turns a component's TypeScript props into Vue's runtime props.
  plugins: [frappeui({ frappeProxy: false, jinjaBootData: false, buildConfig: false }), vue(), vueJsx({ resolveType: true })],
});

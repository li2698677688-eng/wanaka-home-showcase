import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const studioRoot = process.argv[2];
if (!studioRoot) throw new Error('Usage: node scripts/export-studio-logo.mjs <Wanaka Studio checkout>');
const studioApp = resolve(studioRoot, 'apps/studio');
const repo = fileURLToPath(new URL('..', import.meta.url));
const { build } = createRequire(resolve(studioApp, 'package.json'))('esbuild');
const dashboard = './src/studio/components/dashboard/';
const source = await readFile(resolve(studioApp, dashboard, 'home-logo-preview.tsx'), 'utf8');
const assets = resolve(repo, 'assets/video/studio-logo');

for (const [, id] of source.matchAll(/\bid: '([\w-]+)'/g)) {
  await copyFile(
    resolve(studioRoot, 'data/media/homepage-template-videos/studio-logo-preview', id + '.mp4'),
    resolve(assets, id + '.mp4'),
  );
}

const firstPoster = source.match(/home-logo-preview\/([\w-]+\.webp)\?inline/)?.[1];
if (!firstPoster) throw new Error('The Studio Logo now has no inline first poster.');
const posterDirectory = resolve(studioApp, 'src/studio/assets/home-logo-preview');
const firstBytes = await readFile(resolve(posterDirectory, firstPoster));
const htmlFile = resolve(repo, 'videos/index.html');
const html = await readFile(htmlFile, 'utf8');
const posterMarker = /(<img data-logo-poster src=")[^"]*(")/;
if (!posterMarker.test(html)) throw new Error('The demo first-poster placeholder is missing.');
await writeFile(htmlFile, html.replace(posterMarker, `$1data:image/webp;base64,${firstBytes.toString('base64')}$2`));

const shims = {
  '/Utils/public-media': "export const publicMediaUrl = (path) => new URL('../assets/video/studio-logo/' + path.split('/').pop(), import.meta.url).href",
  '/Utils/runtimeEnv': "export const getRuntimeEnv = () => ({deployEnv: 'local'})",
  '/i18n/translate': "export const useStudioTranslator = () => ({locale: 'en', t: (key, values = {}) => key.replace(/\\{(\\w+)\\}/g, (_, name) => values[name] ?? '')})",
  '@wanaka/i18n/format': "export const formatNumber = (number, locale) => new Intl.NumberFormat(locale).format(number)",
};

await build({
  absWorkingDir: studioApp,
  stdin: {
    sourcefile: 'showcase-logo-entry.tsx',
    resolveDir: studioApp,
    loader: 'tsx',
    contents: `
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { HomeLogoPreview, homeLogoPreviewIndex } from '${dashboard}home-logo-preview';
import { HomeHeroRipple } from '${dashboard}home-hero-ripple';

const mediaPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
const pauseButton = document.querySelector('.video-control');
function LogoShowcase() {
  const [index] = useState(homeLogoPreviewIndex);
  const [paused, setPaused] = useState(mediaPreference.matches);
  const [reduced, setReduced] = useState(mediaPreference.matches);
  const ripple = useRef(null);
  useEffect(() => {
    const toggle = () => setPaused((value) => !value);
    const updatePreference = () => {
      setReduced(mediaPreference.matches);
      setPaused(mediaPreference.matches);
    };
    pauseButton.addEventListener('click', toggle);
    mediaPreference.addEventListener('change', updatePreference);
    return () => {
      pauseButton.removeEventListener('click', toggle);
      mediaPreference.removeEventListener('change', updatePreference);
    };
  }, []);
  useEffect(() => {
    pauseButton.textContent = paused ? 'Play animation' : 'Pause animation';
    pauseButton.disabled = reduced;
  }, [paused, reduced]);
  return (
    <>
      <HomeLogoPreview initialIndex={index ?? 0} reducedMotion={paused} rippleRef={ripple} />
      <HomeHeroRipple reducedMotion={reduced} emitterRef={ripple} />
    </>
  );
}
createRoot(document.getElementById('logo-demo')).render(<LogoShowcase />);
`,
  },
  outfile: resolve(repo, 'videos/logo.js'),
  bundle: true,
  minify: true,
  legalComments: 'eof',
  jsx: 'automatic',
  format: 'esm',
  target: 'es2022',
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [{
    name: 'static-studio-logo',
    setup(plugin) {
      plugin.onResolve({ filter: /.*/ }, ({ path }) => {
        const key = Object.keys(shims).find((name) => path === name || path.endsWith(name));
        if (key) return { path: key, namespace: 'demo-shim' };
        if (/\.webp(?:\?inline)?$/.test(path)) {
          return { path: path.split('/').pop().replace('?inline', ''), namespace: 'demo-poster' };
        }
      });
      plugin.onLoad({ filter: /.*/, namespace: 'demo-shim' }, ({ path }) => ({ contents: shims[path] }));
      plugin.onLoad({ filter: /.*/, namespace: 'demo-poster' }, async ({ path }) => {
        if (path === firstPoster) return { contents: "export default document.querySelector('[data-logo-poster]').src" };
        await copyFile(resolve(posterDirectory, path), resolve(assets, path));
        return { contents: `export default new URL('../assets/video/studio-logo/${path}', import.meta.url).href` };
      });
    },
  }],
});

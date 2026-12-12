import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

let cached;
export function appDocument() {
  if (!cached) cached = (async () => {
    const files = ['web/index.html', 'web/style.css', 'assets/icon.svg', 'web/icons.js', 'web/chart.js', 'web/views.js', 'web/app.js'];
    const [template, css, logo, ...chunks] = await Promise.all(files.map(file => readFile(new URL('../' + file, import.meta.url), 'utf8')));
    const script = ('const mark = ' + JSON.stringify(logo.trim()) + ';\n' + chunks.join('\n')).replace(/<\/script/gi, '<\\/script');
    const html = template.replace('/* APP_STYLES */', () => css).replace('/* APP_SCRIPT */', () => script);
    const hash = createHash('sha256').update(script).digest('base64');
    return { html, csp: `default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` };
  })();
  return cached;
}

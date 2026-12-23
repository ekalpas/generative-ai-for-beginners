// Run npm run convert with Chrome installed, or set CHROME_PATH to a Chromium executable.
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright-core');
const config = require('./docsifytopdf.js');

async function localFile(name) {
  const file = await fs.realpath(path.resolve(__dirname, name));
  if (!file.startsWith(__dirname + path.sep)) throw new Error('File outside curriculum');
  return file;
}

async function convert() {
  const { marked } = await import('marked');
  const chapters = [];
  for (const sidebar of config.contents) {
    const contents = await fs.readFile(await localFile(sidebar), 'utf8');
    marked.walkTokens(marked.lexer(contents), token => {
      if (token.type !== 'link' || !/\.md(?:[?#]|$)/i.test(token.href)) return;
      const relative = decodeURIComponent(token.href.split(/[?#]/)[0]);
      chapters.push(path.join(path.dirname(sidebar), relative));
    });
  }
  if (!chapters.length) throw new Error('No local Markdown chapters in sidebar');

  const sections = [];
  for (const chapter of chapters) {
    const source = await fs.readFile(await localFile(chapter), 'utf8');
    const html = await marked.parse(source, {
      async: true,
      async walkTokens(token) {
        if (token.type !== 'image') return;
        const src = decodeURIComponent(token.href.split(/[?#]/)[0]);
        const type = { '.png': 'png', '.jpg': 'jpeg', '.jpeg': 'jpeg', '.webp': 'webp' }[path.extname(src).toLowerCase()];
        if (!type || /^[a-z]+:/i.test(src)) return;
        const file = await localFile(path.join(path.dirname(chapter), src));
        token.href = 'data:image/' + type + ';base64,' + (await fs.readFile(file)).toString('base64');
      }
    });
    sections.push('<section>' + html + '</section>');
  }

  const browser = await chromium.launch(process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
  try {
    const page = await browser.newPage({ javaScriptEnabled: false });
    await page.route('**/*', route => route.abort());
    await page.emulateMedia({ media: config.emulateMedia });
    await page.setContent(`<!doctype html><meta charset="utf-8">
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
      <style>body{font:12pt/1.5 sans-serif;margin:0 3em}img{max-width:100%}pre{white-space:pre-wrap}
      section+section{break-before:page}body{overflow-wrap:anywhere}</style>` + sections.join(''));
    const output = path.resolve(__dirname, config.pathToPublic);
    await fs.mkdir(path.dirname(output), { recursive: true });
    await page.pdf({ ...config.pdfOptions, path: output });
  } finally {
    await browser.close();
  }
}

convert().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

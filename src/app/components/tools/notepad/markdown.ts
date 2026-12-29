/** Saving a note as a web page that stands on its own. */
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** `body` is the editor's own clean HTML, so nothing in it can run. */
export const webPage = (title: string, body: string) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
  body { max-width: 720px; margin: 40px auto; padding: 0 16px; font: 16px/1.6 system-ui, sans-serif; color: #1b1d21; }
  h1, h2, h3 { line-height: 1.25; } a { color: #3b5bdb; } img { max-width: 100%; }
  code { padding: 1px 4px; border-radius: 4px; font-size: 14px; background: #f1f3f5; }
  pre { padding: 16px; border-radius: 8px; overflow: auto; background: #f1f3f5; } pre code { padding: 0; background: none; }
  blockquote { margin-left: 0; padding-left: 16px; border-left: 3px solid #ced4da; color: #5c6068; }
  table { border-collapse: collapse; } th, td { padding: 6px 12px; border: 1px solid #ced4da; text-align: left; vertical-align: top; } th { background: #f1f3f5; } td p, th p { margin: 0; }
  ul[data-type=taskList] { padding-left: 0; list-style: none; } ul[data-type=taskList] li { display: flex; gap: 8px; } ul[data-type=taskList] p { margin: 0; }
</style>
</head>
<body>
${title ? `<h1>${esc(title)}</h1>\n` : ''}${body}
</body>
</html>
`;
/** A name every system accepts. */
export const fileName = (title: string) => title.trim().replace(/[\\/:*?"<>|\s]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 80) || 'note';

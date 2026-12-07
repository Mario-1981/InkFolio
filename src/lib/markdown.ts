function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isSafeLinkUrl(url: string): boolean {
  const trimmed = url.trim().toLowerCase();
  return (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('mailto:')
  );
}

function renderInlineMarkdown(escapedLine: string): string {
  // Protect inline code spans first so markers inside backticks aren't parsed
  const codeSlots: string[] = [];
  let text = escapedLine.replace(/`([^`]+)`/g, (_m, code: string) => {
    const idx = codeSlots.length;
    codeSlots.push(`<code>${code}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });

  // Safe Markdown links: [label](url)
  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label: string, url: string) => {
    const unescapedUrl = url.replace(/&amp;/g, '&');
    if (!isSafeLinkUrl(unescapedUrl)) {
      return label;
    }
    return `<a href="${escapeHtml(unescapedUrl)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });

  // Bold + Italic
  text = text.replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>');
  // Bold
  text = text.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/__(.+?)__/g, '<strong>$1</strong>');
  // Strikethrough
  text = text.replace(/~~(.+?)~~/g, '<del>$1</del>');
  // Italic
  text = text.replace(/(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)/g, '<em>$1</em>');
  text = text.replace(/(?<!\w)_(?!_)(.+?)(?<!_)_(?!\w)/g, '<em>$1</em>');

  // Restore inline code spans
  text = text.replace(/\u0000CODE(\d+)\u0000/g, (_m, idxStr: string) => codeSlots[Number(idxStr)] || '');
  return text;
}

function isTableSeparator(line: string): boolean {
  return /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/.test(line);
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

/**
 * Renders Markdown into strictly escaped, XSS-safe HTML.
 * All raw HTML is escaped before Markdown formatting is applied, and link URLs
 * are allowlisted to http(s) and mailto only.
 */
export function renderSafeMarkdown(markdown: string): string {
  if (!markdown.trim()) return '';
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    // Blank line
    if (trimmed === '') {
      i++;
      continue;
    }

    // Fenced code block ```
    if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(escapeHtml(lines[i]));
        i++;
      }
      if (i < lines.length) i++;
      out.push(`<pre><code>${codeLines.join('\n')}</code></pre>`);
      continue;
    }

    // Horizontal rule
    if (/^(?:---+|\*\*\*+|___+)$/.test(trimmed)) {
      out.push('<hr />');
      i++;
      continue;
    }

    // Headings (# to ####)
    const headingMatch = rawLine.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      out.push(`<h${level}>${renderInlineMarkdown(escapeHtml(headingMatch[2].trim()))}</h${level}>`);
      i++;
      continue;
    }

    // Tables
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(rawLine);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        bodyRows.push(splitTableRow(lines[i]));
        i++;
      }
      const thead = `<thead><tr>${headers
        .map((h) => `<th>${renderInlineMarkdown(escapeHtml(h))}</th>`)
        .join('')}</tr></thead>`;
      const tbody =
        bodyRows.length > 0
          ? `<tbody>${bodyRows
              .map(
                (r) =>
                  `<tr>${headers
                    .map((_h, colIdx) => `<td>${renderInlineMarkdown(escapeHtml(r[colIdx] || ''))}</td>`)
                    .join('')}</tr>`
              )
              .join('')}</tbody>`
          : '';
      out.push(`<table>${thead}${tbody}</table>`);
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(renderInlineMarkdown(escapeHtml(lines[i].trim().replace(/^>\s?/, ''))));
        i++;
      }
      out.push(`<blockquote>${quoteLines.join('<br />')}</blockquote>`);
      continue;
    }

    // Unordered or Task List (- or *)
    if (/^\s*[-*+]\s+/.test(rawLine)) {
      const items: string[] = [];
      let isTaskList = false;
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        const lineIdx = i;
        const itemBody = lines[i].replace(/^\s*[-*+]\s+/, '');
        const taskMatch = itemBody.match(/^\[([ xX])\]\s*(.*)$/);
        if (taskMatch) {
          isTaskList = true;
          const checked = taskMatch[1].toLowerCase() === 'x';
          const textHtml = renderInlineMarkdown(escapeHtml(taskMatch[2]));
          items.push(
            `<li class="md-task-item" data-md-line="${lineIdx}"><span class="md-checkbox ${
              checked ? 'md-checked' : ''
            }" data-md-toggle="${lineIdx}" role="checkbox" aria-checked="${checked}">${
              checked ? '✓' : ''
            }</span><span class="${checked ? 'md-task-done' : ''}">${textHtml}</span></li>`
          );
        } else {
          items.push(`<li>${renderInlineMarkdown(escapeHtml(itemBody))}</li>`);
        }
        i++;
      }
      out.push(`<ul class="${isTaskList ? 'md-task-list' : ''}">${items.join('')}</ul>`);
      continue;
    }

    // Ordered list (1. item)
    if (/^\s*\d+\.\s+/.test(rawLine)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const itemBody = lines[i].replace(/^\s*\d+\.\s+/, '');
        items.push(`<li>${renderInlineMarkdown(escapeHtml(itemBody))}</li>`);
        i++;
      }
      out.push(`<ol>${items.join('')}</ol>`);
      continue;
    }

    // Paragraph (consecutive non-special lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !lines[i].trim().startsWith('```') &&
      !lines[i].trim().startsWith('>') &&
      !/^(#{1,4})\s+/.test(lines[i]) &&
      !/^(?:---+|\*\*\*+|___+)$/.test(lines[i].trim()) &&
      !/^\s*[-*+]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      paraLines.push(renderInlineMarkdown(escapeHtml(lines[i])));
      i++;
    }
    if (paraLines.length > 0) {
      out.push(`<p>${paraLines.join('<br />')}</p>`);
    }
  }

  return out.join('\n');
}

/**
 * Converts basic rich-text HTML from a note block into clean Markdown when the
 * user switches a text container to Markdown mode.
 */
export function htmlToBasicMarkdown(html: string): string {
  if (!html) return '';
  if (typeof DOMParser === 'undefined') {
    return html.replace(/<[^>]+>/g, '');
  }
  const parser = new DOMParser();
  const doc = parser.parseFromString(`<div>${html}</div>`, 'text/html');
  const root = doc.body.firstElementChild;
  if (!root) return '';

  const walk = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) {
      return (node.textContent || '').replace(/\u200B/g, '');
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();
    const inner = Array.from(el.childNodes).map(walk).join('');

    if (tag === 'br') return '\n';
    if (tag === 'b' || tag === 'strong') return inner ? `**${inner}**` : '';
    if (tag === 'i' || tag === 'em') return inner ? `*${inner}*` : '';
    if (tag === 's' || tag === 'strike' || tag === 'del') return inner ? `~~${inner}~~` : '';
    if (tag === 'li') return `- ${inner.trim()}\n`;
    if (tag === 'ul' || tag === 'ol') return `\n${inner}`;
    if (tag === 'div' || tag === 'p') return `${inner}\n`;
    return inner;
  };

  return walk(root)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

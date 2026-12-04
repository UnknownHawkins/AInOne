import { escapeHtml } from './ui-logic.js';

const KEYWORDS = new Set([
  'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'switch',
  'case', 'break', 'continue', 'import', 'export', 'from', 'default', 'async', 'await',
  'try', 'catch', 'finally', 'throw', 'new', 'class', 'extends', 'true', 'false', 'null',
  'undefined', 'def', 'elif', 'pass', 'with', 'as', 'in', 'not', 'and', 'or', 'SELECT',
  'FROM', 'WHERE', 'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE', 'CREATE', 'TABLE'
]);

function highlightCode(rawCode) {
  const escaped = escapeHtml(rawCode);
  return escaped.replace(
    /(\/\/.*$|#.*$|&quot;[^&]*?&quot;|&#39;[^&]*?&#39;|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/gm,
    token => {
      if (token.startsWith('//') || token.startsWith('#')) {
        return `<span class="tok-comment">${token}</span>`;
      }
      if (token.startsWith('&quot;') || token.startsWith('&#39;')) {
        return `<span class="tok-string">${token}</span>`;
      }
      if (/^\d/.test(token)) {
        return `<span class="tok-number">${token}</span>`;
      }
      if (KEYWORDS.has(token)) {
        return `<span class="tok-keyword">${token}</span>`;
      }
      return token;
    }
  );
}

function renderInline(escaped) {
  let out = escaped;
  // Inline code
  out = out.replace(/`([^`\n]+)`/g, '<code class="inline-code">$1</code>');
  // Bold
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  // Italic
  out = out.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
  // Links (http/https only)
  out = out.replace(
    /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
    '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>'
  );
  return out;
}

/**
 * Renders untrusted Markdown into safe HTML with syntax-highlighted code blocks.
 */
export function renderMarkdown(source) {
  const text = String(source ?? '');
  if (!text) return '';

  const blocks = [];
  const codeFenceRegex = /```([a-zA-Z0-9_+-]*)\r?\n([\s\S]*?)```/g;
  let lastIndex = 0;
  let match;

  while ((match = codeFenceRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      blocks.push({ type: 'text', content: text.slice(lastIndex, match.index) });
    }
    blocks.push({ type: 'code', lang: match[1] || 'text', content: match[2].replace(/\r?\n$/, '') });
    lastIndex = codeFenceRegex.lastIndex;
  }
  if (lastIndex < text.length) {
    blocks.push({ type: 'text', content: text.slice(lastIndex) });
  }

  return blocks.map(block => {
    if (block.type === 'code') {
      const lang = escapeHtml(block.lang);
      const rawEncoded = encodeURIComponent(block.content);
      return `
        <div class="code-block">
          <div class="code-header">
            <span class="code-lang">${lang}</span>
            <button type="button" class="code-copy-btn" data-copy-code="${rawEncoded}" title="Copy code">Copy</button>
          </div>
          <pre><code>${highlightCode(block.content)}</code></pre>
        </div>`;
    }

    const lines = block.content.split(/\r?\n/);
    const html = [];
    let inUl = false;
    let inOl = false;

    const closeLists = () => {
      if (inUl) { html.push('</ul>'); inUl = false; }
      if (inOl) { html.push('</ol>'); inOl = false; }
    };

    for (const rawLine of lines) {
      const line = rawLine.trimEnd();
      if (!line.trim()) {
        closeLists();
        continue;
      }
      const hMatch = line.match(/^(#{1,4})\s+(.*)$/);
      if (hMatch) {
        closeLists();
        const level = hMatch[1].length;
        html.push(`<h${level} class="md-h">${renderInline(escapeHtml(hMatch[2]))}</h${level}>`);
        continue;
      }
      if (/^>\s+/.test(line)) {
        closeLists();
        html.push(`<blockquote class="md-quote">${renderInline(escapeHtml(line.replace(/^>\s+/, '')))}</blockquote>`);
        continue;
      }
      if (/^[-*]\s+/.test(line)) {
        if (inOl) { html.push('</ol>'); inOl = false; }
        if (!inUl) { html.push('<ul class="md-list">'); inUl = true; }
        html.push(`<li>${renderInline(escapeHtml(line.replace(/^[-*]\s+/, '')))}</li>`);
        continue;
      }
      if (/^\d+\.\s+/.test(line)) {
        if (inUl) { html.push('</ul>'); inUl = false; }
        if (!inOl) { html.push('<ol class="md-list">'); inOl = true; }
        html.push(`<li>${renderInline(escapeHtml(line.replace(/^\d+\.\s+/, '')))}</li>`);
        continue;
      }
      if (/^---+$/.test(line.trim())) {
        closeLists();
        html.push('<hr class="md-hr">');
        continue;
      }
      closeLists();
      html.push(`<p class="md-p">${renderInline(escapeHtml(line))}</p>`);
    }
    closeLists();
    return html.join('');
  }).join('');
}

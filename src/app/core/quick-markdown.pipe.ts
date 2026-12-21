import { Pipe, PipeTransform, inject } from '@angular/core';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';

const MAX_CACHE_ENTRIES = 600;
const htmlCache = new Map<string, string>();

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isSafeHttpUrl(url: string): boolean {
  return /^https?:\/\/[^\s<>"']+$/i.test(url);
}

/**
 * Lightweight, XSS-safe inline Markdown renderer for chat messages & quotes.
 * Supports: `inline code`, **bold**, *italic*, [label](https://...), bare https:// URLs.
 */
export function renderQuickMarkdownHtml(raw: string | null | undefined): string {
  const input = raw ?? '';
  if (!input) return '';
  const cached = htmlCache.get(input);
  if (cached !== undefined) return cached;

  const placeholders: string[] = [];
  const stash = (html: string): string => {
    const idx = placeholders.length;
    placeholders.push(html);
    return `\u0000MD${idx}\u0000`;
  };

  // 1. Escape all raw HTML first
  let out = escapeHtml(input);

  // 2. Stash inline `code` spans so formatting inside code is untouched
  out = out.replace(/`([^`\n]+)`/g, (_m, code: string) =>
    stash(`<code class="quick-md-code">${code}</code>`),
  );

  // 3. Stash markdown links [label](https://...)
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, label: string, url: string) => {
    const decodedUrl = url.replace(/&amp;/g, '&');
    if (!isSafeHttpUrl(decodedUrl)) return _m;
    return stash(
      `<a class="quick-md-link" href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`,
    );
  });

  // 4. Stash bare http(s):// URLs
  out = out.replace(/(https?:\/\/[^\s<>"')\]]+)/g, (url: string) => {
    const trimmed = url.replace(/[.,!?;:]+$/, '');
    const trailing = url.slice(trimmed.length);
    const decodedUrl = trimmed.replace(/&amp;/g, '&');
    if (!isSafeHttpUrl(decodedUrl)) return url;
    const display = trimmed.length > 56 ? `${trimmed.slice(0, 52)}…` : trimmed;
    return `${stash(
      `<a class="quick-md-link" href="${trimmed}" target="_blank" rel="noopener noreferrer">${display}</a>`,
    )}${trailing}`;
  });

  // 5. Markdown headings (# .. ###### at line start) + bold **text** and italic *text*
  out = out.replace(/^#{1,6}\s+(.+)$/gm, '<strong>$1</strong>');
  out = out.replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/(^|[\s([—-])\*([^*\n]+?)\*(?=$|[\s.,!?;:)\]])/g, '$1<em>$2</em>');

  // 6. Restore stashed inline code & links
  out = out.replace(/\u0000MD(\d+)\u0000/g, (_m, idxStr: string) => placeholders[Number(idxStr)] ?? '');

  if (htmlCache.size >= MAX_CACHE_ENTRIES) {
    const firstKey = htmlCache.keys().next().value;
    if (firstKey !== undefined) htmlCache.delete(firstKey);
  }
  htmlCache.set(input, out);
  return out;
}

export function stripMarkdownForPreview(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\*\*([^*\n]+?)\*\*/g, '$1')
    .replace(/(^|[\s([—-])\*([^*\n]+?)\*(?=$|[\s.,!?;:)\]])/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim();
}

@Pipe({
  name: 'quickMarkdown',
  standalone: true,
  pure: true,
})
export class QuickMarkdownPipe implements PipeTransform {
  private readonly sanitizer = inject(DomSanitizer);

  transform(value: string | null | undefined): SafeHtml {
    return this.sanitizer.bypassSecurityTrustHtml(renderQuickMarkdownHtml(value));
  }
}

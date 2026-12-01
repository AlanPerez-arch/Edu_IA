import { Fragment, type ReactNode } from 'react';

/** Renderizador Markdown mínimo y seguro: construye elementos React (nunca inyecta HTML). */
function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*\s][^*]*\*|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g;
  let last = 0, m: RegExpExecArray | null, i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    if (t.startsWith('`')) out.push(<code key={key + i}>{t.slice(1, -1)}</code>);
    else if (t.startsWith('**')) out.push(<strong key={key + i}>{t.slice(2, -2)}</strong>);
    else if (t.startsWith('[')) { const mm = t.match(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/)!; out.push(<a key={key + i} href={mm[2]} target="_blank" rel="noopener noreferrer nofollow">{mm[1]}</a>); }
    else out.push(<em key={key + i}>{t.slice(1, -1)}</em>);
    last = m.index + t.length; i++;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r/g, '').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0, k = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (l.startsWith('```')) {
      const code: string[] = []; i++;
      while (i < lines.length && !lines[i].startsWith('```')) code.push(lines[i++]);
      i++; blocks.push(<pre key={k++}><code>{code.join('\n')}</code></pre>); continue;
    }
    const h = l.match(/^(#{1,4})\s+(.*)$/);
    if (h) { const Tag = (`h${Math.min(6, h[1].length + 2)}`) as 'h3'; blocks.push(<Tag key={k++}>{inline(h[2], 'h' + k)}</Tag>); i++; continue; }
    if (/^\s*[-*•]\s+/.test(l)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*[-*•]\s+/, ''));
      blocks.push(<ul key={k++}>{items.map((t, j) => <li key={j}>{inline(t, `u${k}${j}`)}</li>)}</ul>); continue;
    }
    if (/^\s*\d+[.)]\s+/.test(l)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*\d+[.)]\s+/, ''));
      blocks.push(<ol key={k++}>{items.map((t, j) => <li key={j}>{inline(t, `o${k}${j}`)}</li>)}</ol>); continue;
    }
    if (/^\s*\|.*\|\s*$/.test(l) && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1] ?? '')) {
      const rows: string[][] = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) { if (!/^\s*\|[\s:|-]+\|\s*$/.test(lines[i])) rows.push(lines[i].trim().slice(1, -1).split('|').map((c) => c.trim())); i++; }
      blocks.push(<div className="tbl-wrap" key={k++}><table><thead><tr>{rows[0].map((c, j) => <th key={j}>{inline(c, 'th' + j)}</th>)}</tr></thead><tbody>{rows.slice(1).map((r, a) => <tr key={a}>{r.map((c, j) => <td key={j}>{inline(c, `td${a}${j}`)}</td>)}</tr>)}</tbody></table></div>); continue;
    }
    if (l.startsWith('>')) { const q: string[] = []; while (i < lines.length && lines[i].startsWith('>')) q.push(lines[i++].replace(/^>\s?/, '')); blocks.push(<blockquote key={k++}>{inline(q.join(' '), 'q' + k)}</blockquote>); continue; }
    if (!l.trim()) { i++; continue; }
    const p: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|```|\s*[-*•]\s|\s*\d+[.)]\s|>|\s*\|)/.test(lines[i])) p.push(lines[i++]);
    if (!p.length) { p.push(lines[i++]); }
    blocks.push(<p key={k++}>{p.map((t, j) => <Fragment key={j}>{j > 0 && <br />}{inline(t, `p${k}${j}`)}</Fragment>)}</p>);
  }
  return <div className="md">{blocks}</div>;
}

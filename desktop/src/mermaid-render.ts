// Offline Mermaid SVG renderer loaded on demand when a chat reply or artifact contains a Mermaid diagram.
// Runs with securityLevel='strict' and htmlLabels=false so untrusted model diagrams never execute JS or inject HTML.
import mermaid from 'mermaid';

let counter = 0;
let queue: Promise<unknown> = Promise.resolve();
let configuredTheme: 'dark' | 'default' | null = null;

function sanitizeSvg(svg: string) {
  return svg
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript\s*:/gi, '');
}

function quoteFlowchartLabels(source: string) {
  const start = source.search(/^[ \t]*(?:flowchart|graph)\b/m);
  if (start < 0) return source;
  const body = source
    .slice(start)
    .replace(/^[ \t]*%%[^\r\n]*|"(?:\\.|[^"\\\r\n])*"|\b([A-Za-z_][\w-]*)\[([^\[\]"\r\n]+)\]/gm, (match, id, label) => {
      // These delimiters mark cylinders and slanted nodes rather than literal label characters.
      if (!label || !/[()]/.test(label) || /^(?:\(.*\)|[\\/].*[\\/])$/.test(label.trim())) return match;
      return `${id}["${label}"]`;
    });
  return source.slice(0, start) + body;
}

/** Renders a Mermaid diagram to a clean SVG string, or returns null when the diagram is incomplete or invalid. */
export function renderMermaidSvg(source: string, dark: boolean): Promise<string | null> {
  const trimmed = source.trim();
  if (!trimmed || trimmed.length > 50_000) return Promise.resolve(null);
  const run = async (): Promise<string | null> => {
    const theme = dark ? 'dark' : 'default';
    if (configuredTheme !== theme) {
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        theme,
        htmlLabels: false,
        suppressErrorRendering: true,
        flowchart: { useMaxWidth: true },
        sequence: { useMaxWidth: true },
      });
      configuredTheme = theme;
    }
    let id = '';
    try {
      let diagram = trimmed;
      if (!(await mermaid.parse(diagram, { suppressErrors: true }))) {
        if (!mermaid.detectType(diagram).startsWith('flowchart')) return null;
        diagram = quoteFlowchartLabels(diagram);
        if (diagram === trimmed || !(await mermaid.parse(diagram, { suppressErrors: true }))) return null;
      }
      id = `step-mmd-${++counter}`;
      const rendered = await mermaid.render(id, diagram);
      return rendered?.svg ? sanitizeSvg(rendered.svg) : null;
    } catch {
      return null;
    } finally {
      // Always remove any orphaned temp container Mermaid creates on document.body (even after render errors).
      if (id) document.getElementById(`d${id}`)?.remove();
    }
  };
  const next = queue.then(run, run);
  queue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

// The little of markdown that is shown: code set apart, and bold. Everything else stays as the model wrote it.

export type Block = { code: boolean, text: string };
export type Span = { bold: boolean, text: string };

/** Paragraphs and pieces of code, so that a long answer still arriving redraws only its last. */
export function blocks(text: string): Block[] {
  const out: Block[] = [];
  let lines: string[] = [];
  let code = false;
  const end = () => {
    const block = lines.join('\n');
    if (block.trim()) out.push({ code, text: block });
    lines = [];
  };
  for (const line of text.split('\n')) {
    if (code ? /^\s*```\s*$/.test(line) : /^\s*```[^`]*$/.test(line)) {
      end();
      code = !code;
    } else if (!code && !line.trim()) end();
    else lines.push(line);
  }
  end();
  return out;
}

export const spans = (text: string): Span[] =>
  text.split(/\*\*(?=\S)([^*\n]*[^*\s])\*\*/).map((t, i) => ({ bold: i % 2 === 1, text: t })).filter((s) => s.text);

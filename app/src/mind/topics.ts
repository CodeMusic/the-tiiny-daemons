// T-831: what a chat was about, as MEMORY-LIT FEELINGS tags it: a few of its own words, found by pattern, never by a
// model, and the senses it names (music, picture, colour). A tag is a short plain word, kept only on this phone, in the
// daemon's memory beside its mind; it is never shown and never sent.

const SENSE: [RegExp, string][] = [
  [/\b(song|songs|sing|sings|singing|sang|music|tune|melody|play(?:ed|ing)? (?:a|the|some) (?:song|tune))\b/i, 'music'],
  [/\b(picture|pictures|photo|photos|painting|paint|drawing|draw|image)\b/i, 'picture'],
  [/\b(colou?r|colou?rs|red|blue|green|yellow|purple|orange)\b/i, 'colour'],
];

// the commonest words, which say nothing of what a talk was about (DRAFT)
const PLAIN = new Set(('about above after again against also always another anything around because been before being '
  + 'below between both could didn does doing done down during each else even ever every from have having here hers '
  + 'herself himself into itself just know like little make many maybe more most much must myself never only other '
  + 'ours over really same should since some something still such than that their theirs them then there these they '
  + 'thing things think this those though through today together tomorrow very want well were what when where which '
  + 'while will with would yesterday your yours yourself okay yeah thanks thank please sure right good great nice').split(' '));

/** At most `most` tags: the senses named, then the longest of its own words of four letters or more. */
export function topicsOf(said: string, most = 6): string[] {
  const text = typeof said === 'string' ? said : '';
  const senses = SENSE.filter(([re]) => re.test(text)).map(([, tag]) => tag);
  const words = [...new Set((text.toLowerCase().match(/\p{L}{4,}/gu) ?? []).filter((w) => !PLAIN.has(w)))]
    .sort((a, b) => b.length - a.length || a.localeCompare(b));
  return [...new Set([...senses, ...words])].slice(0, most);
}

// What is said aloud of an answer, in pieces short enough that the first can be playing while the next is made. Every one has passed
// sayable(): DAEMONS is said DAY-mons.
import { sayable as respelled } from '../../vendor/companion/src/machine/say';
import { blocks } from '../chat/blocks';

const MOST = 240; // letters in a piece: about fifteen seconds of speech
const FIRST = 100; // in the first, unless its first sentence is longer

export const piecesOf = (text: string): string[] => grouped(sentences(sayable(plain(text))).flatMap(short)).filter((p) => WORDS.test(p));

/** The companion's sayable(), which knows a word only where it stands alone: so it is made to. Nothing is given to a voice but through this. */
export const sayable = (text: string): string => respelled(text.replace(UNSEEN, '').replace(/_+/g, ' ').replace(JOINED, '$& '));

const UNSEEN = /[\u00ad\u200b\u200c\u2060\ufeff]/g; // may stand inside a word
const JOINED = /(?:[Dd]aemon|[Dd]aemicom|[Ss]hew-?[Ss]tone)s?(?=[A-Z\d])|(?:DAEMON|DAEMICOM|SHEW-?STONE)S?(?=\d)/g; // daemonCore, DAEMON2

const WORDS = /[0-9A-Za-zÀ-῿Ⰰ-ⷿ぀-퟿豈-﷿０-ￜ]/;
const ENDED = /[.!?…:;,。！？]["'”’)\]」』）]*$/;

/** The words of it: no code, and no markdown, links or emoji to be read out as they are written. */
export function plain(text: string): string {
  const paragraphs = blocks(text).filter((b) => !b.code).map((b) => b.text.split('\n').map(line).filter(Boolean).join(' '));
  return paragraphs.filter(Boolean).map(ended).join(' ');
}

const ended = (words: string): string => (ENDED.test(words) ? words : `${words}.`);

function line(raw: string): string {
  if (/^[\s|:*_=-]*$/.test(raw)) return ''; // a rule, or one in a table
  const quoted = raw.replace(/^\s*(?:>\s*)+/, '');
  if (/^\s*\|.*\|\s*$/.test(quoted)) return ended(quoted.split('|').map(inline).filter(Boolean).join(', '));
  const words = quoted.replace(/^\s*(?:#{1,6}\s+|[-*+•]\s+(?:\[[ xX]\]\s+)?)/, '').replace(/^\s*(\d{1,3})[.)]\s+/, '$1, ');
  const said = inline(words);
  return words !== quoted && said ? ended(said) : said; // a heading, or one of a list, is said by itself
}

const LINK = /(?:https?:\/\/|www\.)[^\s<>]*[^\s<>.,;:!?)\]'"*_]/gi;
// By number, since the phone's JavaScript may not know \p{Emoji}: signs and arrows too, which a voice would name.
const EMOJI = /[\u{1f000}-\u{1faff}\u{2190}-\u{21ff}\u{2300}-\u{23ff}\u{25a0}-\u{27bf}\u{2900}-\u{297f}\u{2b00}-\u{2bff}\u{fe0f}\u{200d}\u{20e3}\u{e0020}-\u{e007f}]/gu;
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function inline(raw: string): string {
  let text = raw
    .replace(/`+([^`]+)`+/g, (_, code: string) => (/^[\w .'-]{1,30}$/.test(code) ? code : ''))
    .replace(/\[\^[^\]]+\]/g, '')
    .replace(/!?\[([^\]]*)\](?:\((?:[^()]|\([^()]*\))*\)|\[[^\]]*\])/g, '$1')
    .replace(/<((?:https?:\/\/|www\.)[^<>]*)>/gi, '$1')
    .replace(LINK, 'a link')
    .replace(/<\/?[a-z][^<>]*>/gi, ' ')
    .replace(/&(\w+);/g, (all, name: string) => ENTITIES[name] ?? all)
    .replace(EMOJI, ' ');
  for (let was = ''; was !== text;) {
    was = text;
    text = text.replace(/(\*{1,3})(?=\S)([^*]*[^*\s])\1/g, '$2').replace(/(^|\W)(_{1,3})(?=\S)([^_]*[^_\s])\2(?!\w)/g, '$1$3').replace(/~~([^~]+)~~/g, '$1');
  }
  return text.replace(/\*{2,}|__+|~~+|`/g, ' ').replace(/\\([*_#~[\]()>-])/g, '$1').replace(/\s+/g, ' ').replace(/ ([,.!?;:])/g, '$1').trim();
}

function sentences(text: string): string[] {
  const out: string[] = [];
  let from = 0;
  for (const end of text.matchAll(/[.!?…]+["'”’)\]]*\s+|[。！？]+[”’」』）]*\s*/g)) {
    const to = end.index + end[0].length;
    out.push(text.slice(from, to).trim());
    from = to;
  }
  return [...out, text.slice(from).trim()].filter(Boolean);
}

/** One that is too long, broken where a breath might be. */
function short(sentence: string): string[] {
  const out: string[] = [];
  let left = sentence;
  while (left.length > MOST) {
    const start = left.slice(0, MOST);
    const breath = Math.max(...[', ', '; ', ': ', ' — '].map((b) => start.lastIndexOf(b)));
    const space = start.lastIndexOf(' ');
    const at = breath > MOST / 2 ? breath + 1 : space > 0 ? space : MOST;
    out.push(left.slice(0, at).trim());
    left = left.slice(at).trim();
  }
  return [...out, left].filter(Boolean);
}

function grouped(all: string[]): string[] {
  const pieces: string[] = [];
  let now = '';
  for (const s of all) {
    if (now && now.length + 1 + s.length > (pieces.length ? MOST : FIRST)) {
      pieces.push(now);
      now = s;
    } else now = now ? `${now} ${s}` : s;
  }
  return now ? [...pieces, now] : pieces;
}

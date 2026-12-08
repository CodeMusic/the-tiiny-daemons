// How a daemon sounds: a description, which the voice model makes a voice from. The companion's, until a person writes or asks for another.
// What is asked of a model here is DRAFT, and nobody else sees it.
import { voiceRecipe } from '../../vendor/companion/src/psyche/voices';
import type { Daemon } from '../daemons/catalog';
import { askOnce, type AskMind } from '../minds/ask';
import type { Sql } from '../store/chats';
import { plain } from './words';

type Who = Pick<Daemon, 'id' | 'types' | 'category'>;

export const RECIPE_MOST = 600; // letters
const RECIPE_LEAST = 20;

/** For an answer that is no daemon's: the model won't speak without any. */
export const PLAIN_VOICE = 'A warm, clear, gentle voice, speaking at an easy pace.';

/** The companion's. */
export const originalVoice = ({ id, types, category }: Who): string => voiceRecipe({ types, category, species: id });

/** The voices that aren't the companion's, kept on this phone. */
export class Voices {
  readonly #sql: Sql;
  readonly #told = new Set<() => void>();

  constructor(sql: Sql) {
    this.#sql = sql;
    sql.exec('CREATE TABLE IF NOT EXISTS voices (daemon INTEGER PRIMARY KEY, recipe TEXT NOT NULL)');
  }

  recipe = (daemon: Who): string => this.own(daemon)?.trim() || originalVoice(daemon);

  /** The one written for it here; null if none was. */
  own({ id }: Pick<Who, 'id'>): string | null {
    return this.#sql.all<{ recipe: string }>('SELECT recipe FROM voices WHERE daemon = ?', id)[0]?.recipe ?? null;
  }

  save(daemon: Who, recipe: string): void {
    if (!recipe.trim() || recipe.trim() === originalVoice(daemon)) return this.forget(daemon);
    this.#sql.run('INSERT OR REPLACE INTO voices (daemon, recipe) VALUES (?, ?)', daemon.id, recipe.slice(0, RECIPE_MOST));
    this.#tell();
  }

  /** Back to the companion's. */
  forget({ id }: Pick<Who, 'id'>): void {
    this.#sql.run('DELETE FROM voices WHERE daemon = ?', id);
    this.#tell();
  }

  subscribe = (tell: () => void): (() => void) => {
    this.#told.add(tell);
    return () => { this.#told.delete(tell); };
  };

  #tell(): void {
    for (const tell of [...this.#told]) tell();
  }
}

const SYSTEM = 'You write descriptions of voices for a model that makes a voice from a description alone. You answer with the description and nothing else.';
const MAX_TOKENS = 400;

/** Asks for another voice for it, and keeps that. False if none came: then nothing is changed. Throws only if this phone can't keep it. */
export async function newVoice(daemon: Daemon, { ask, model, thinking, voices }: { ask: AskMind, model: string, thinking?: boolean, voices: Voices }): Promise<boolean> {
  const content = [
    `Describe a voice for ${daemon.name}, a small living creature: ${daemon.types.join(' and ')} by kind, and known as the ${daemon.category.toLowerCase()} one. It is not a human adult.`,
    `What is told of it: ${daemon.entry} What it says of itself: ${daemon.said}`,
    `It sounds like this now, so make it clearly different: ${voices.recipe(daemon)}`,
    'Say first how high or low the voice is and its texture, then its pace, then its character and one small habit of speech. Two or three plain sentences, at most 60 words, about the sound only: none of its story, and not its name.',
  ].join('\n');
  const said = await askOnce(ask, { system: SYSTEM, shortSystem: SYSTEM, messages: [{ role: 'user', content }], model, thinking, task: 'think', maxTokens: MAX_TOKENS }, { most: 6000 });
  const recipe = within(plain(said?.text ?? '').replace(/^["'“”\s]+|["'“”\s]+$/g, ''));
  if (recipe.length < RECIPE_LEAST) return false;
  voices.save(daemon, recipe);
  return true;
}

/** As many of its sentences as may be sent. */
function within(text: string): string {
  if (text.length <= RECIPE_MOST) return text;
  const start = text.slice(0, RECIPE_MOST);
  const end = start.lastIndexOf('. ');
  return end > 0 ? start.slice(0, end + 1) : start;
}

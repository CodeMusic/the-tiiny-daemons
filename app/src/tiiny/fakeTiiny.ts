// For the tests only: a gateway with a Tiiny whose list is set by hand, noting everything asked of it.
import { GatewayError, type Model } from '../net/gateway';

export class FakeTiiny {
  rows: Model[] = [];
  asked: string[] = [];
  /** What the next call of this name does instead, until it is taken away. */
  instead: Record<string, (id?: string) => void> = {};
  /** What a call of this name does to the list. */
  does: Record<string, (id: string) => void> = {};

  set(id: string, status: string, progress?: number, more: Partial<Model> = {}): void {
    const row = { id, status, ...(progress === undefined ? {} : { progress }), ...more };
    this.rows = [...this.rows.filter((m) => m.id !== id), row];
  }

  drop(id: string): void {
    this.rows = this.rows.filter((m) => m.id !== id);
  }

  /** How many times this was asked. */
  count = (name: string): number => this.asked.filter((a) => a.split(' ')[0] === name).length;

  models = async (): Promise<Model[]> => {
    this.#note('models');
    return this.rows;
  };
  download = async (id: string): Promise<void> => this.#note('download', id);
  load = async (id: string): Promise<void> => this.#note('load', id);
  unload = async (id: string): Promise<void> => this.#note('unload', id);
  remove = async (id: string): Promise<void> => this.#note('remove', id);

  #note(name: string, id?: string): void {
    this.asked.push(id === undefined ? name : `${name} ${id}`);
    if (id !== undefined) this.does[name]?.(id);
    this.instead[name]?.(id);
  }
}

export const refusal = (status: number) => () => { throw new GatewayError(status, 'no'); };

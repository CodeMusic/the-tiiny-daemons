// What an owner's phone may ask of the Tiiny's models, each done only once the Tiiny's own list says so. Nothing here chooses what to
// unload. All words DRAFT.
import { whatWentWrong } from '../minds/ask';
import { GatewayError, type Gateway, type Model, type Npu } from '../net/gateway';
import { listOf, type ModelList } from './list';
import { stateIn, stateOf } from './models';

/** It wasn't done; its message says why. */
export class NotDone extends Error {
  override name = 'NotDone';
}

const WAIT_MS = 180_000;

const LOADED = 'It is loaded, so it was not deleted. Unload it first.';
const COMING = 'It is still downloading, so it was not deleted.';
const SLOW = "Your Tiiny hasn't said it's done yet. Look again in a while.";
const NOT_LOADED = "Your Tiiny couldn't load it.";
const ONLY_CHAT = 'This phone can only chat. Ask whoever set up the gateway to make it an owner phone.';
const NO_SUCH = "Your Tiiny doesn't have that model any more.";
const NOT_NOW = "Your Tiiny couldn't do that now. It may not have room.";
const ODD = "That didn't work. Try again.";

/** May or may not have been done: no answer came. */
export const unsure = (e: unknown): boolean => e instanceof GatewayError && [0, 502, 504].includes(e.status);

export async function loadModel(gateway: Pick<Gateway, 'models' | 'load'>, id: string): Promise<void> {
  await settle(listOf(gateway), () => gateway.load(id), (models) => {
    const row = models.find((m) => m.id === id);
    if (row && stateOf(row) === 'failed') throw new NotDone(NOT_LOADED);
    return !!row && stateOf(row) === 'loaded';
  });
}

export async function unloadModel(gateway: Pick<Gateway, 'models' | 'unload'>, id: string): Promise<void> {
  await settle(listOf(gateway), () => gateway.unload(id), (models) => !['loaded', 'leaving'].includes(stateIn(models, id)));
}

/** Deletes a model, unless by now it is loaded or downloading. */
export async function removeModel(gateway: Pick<Gateway, 'models' | 'remove'>, id: string): Promise<void> {
  const list = listOf(gateway);
  const state = stateIn(await list.fresh(), id);
  if (state === 'coming') throw new NotDone(COMING);
  if (state === 'loaded' || state === 'loading' || state === 'leaving') throw new NotDone(LOADED);
  if (state !== 'absent') await gateway.remove(id);
  await list.fresh().catch(() => {});
}

/** Whether this model is in the middle of answering somebody. */
export const answering = (npu: Npu, id: string): boolean =>
  !!npu.occupants?.some((o) => o.activate_model?.some((m) => m.model_name === id && (m.active_request_count ?? 0) > 0));

export function whyNot(e: unknown): string {
  if (e instanceof NotDone) return e.message;
  if (!(e instanceof GatewayError)) return ODD;
  if (e.status === 403) return ONLY_CHAT;
  if (e.status === 404) return NO_SUCH;
  return e.status === 503 ? NOT_NOW : whatWentWrong(e);
}

/** Asks, then waits until the list says it is so. */
async function settle(list: ModelList, ask: () => Promise<void>, done: (models: Model[]) => boolean): Promise<void> {
  let doubt: unknown;
  await ask().catch((e) => {
    if (!unsure(e)) throw e;
    doubt = e;
  });
  let off = () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await new Promise<void>((ok, fail) => {
      timer = setTimeout(() => fail(doubt ?? new NotDone(SLOW)), WAIT_MS);
      off = list.look(() => {
        const { models, wrong } = list.now();
        if (wrong) return doubt ? fail(doubt) : undefined;
        try {
          if (done(models!)) ok();
        } catch (e) {
          fail(e);
        }
      }, true);
    });
  } finally {
    off();
    clearTimeout(timer);
  }
}

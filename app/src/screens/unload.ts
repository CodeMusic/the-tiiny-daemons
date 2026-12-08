// DRAFT words.
import type { Gateway } from '../net/gateway';
import { answering, unloadModel } from '../tiiny/actions';
import { confirm } from './parts';

/** Unloads a model, as a person has said to; asking again first if it is, or may be, answering somebody. */
export async function unloadAsking(gateway: Gateway, id: string, name: string): Promise<void> {
  const full = await gateway.npu().catch(() => null);
  if (!full || answering(full, id)) {
    const what = full ? 'It is in the middle of answering. Unloading it will cut that answer off.' : "Your Tiiny couldn't say whether it is answering now. Unloading it would cut an answer off.";
    if (!await confirm(`Unload ${name}?`, what, 'Unload', true)) return;
  }
  await unloadModel(gateway, id);
}

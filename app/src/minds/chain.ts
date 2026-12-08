// Who answers: the gateway, which tries the Tiiny and then the owner's other minds; failing that, this iPhone's own AI.
// Each question starts from the beginning again, and once there are words of an answer it is never begun again elsewhere.
import type { PhoneMind } from '../../modules/phone-mind';
import { GatewayError, type Allow, type Gateway } from '../net/gateway';
import { CutOff } from '../net/sse';
import type { Settings } from '../store/settings';
import { askGateway, type AskMind, type Heard } from './ask';
import { askPhone, PhoneFault } from './phone';

export function askMinds(gateway: Gateway, away: Settings['away'], phone: PhoneMind | null): AskMind {
  const home = askGateway(gateway, allowed(away));
  if (!away.phone) return home;
  const here = askPhone(phone);

  return async (question, onDelta, signal) => {
    let begun = false;
    let by: string | undefined;
    // Who it is goes with the first words: one that is asked and says nothing is not who answered.
    const heard = (d: Heard) => {
      if (d.by !== undefined) by = d.by;
      if (!d.text && !d.thinking && !d.wasThinking) return;
      if (!begun) onDelta({ by });
      begun = true;
      onDelta(d);
    };
    try {
      return await home(question, heard, signal);
    } catch (e) {
      if (begun || signal.aborted || !nobodyHome(e)) throw e;
      return await here(question, heard, signal).catch((p) => {
        throw p instanceof PhoneFault && !begun && (p.kind === 'unable' || p.kind === 'failed') ? e : p;
      });
    }
  };
}

/** How far a question may go. */
export const allowed = ({ home, world }: Settings['away']): Allow => (world ? 'world' : home ? 'home' : 'tiiny');

/** Home couldn't be reached, or nobody there could answer: not that the question was at fault, or stopped. */
function nobodyHome(e: unknown): boolean {
  if (e instanceof GatewayError) return e.status < 400 || e.status >= 500;
  return e instanceof CutOff && e.kind !== 'stopped';
}

/** Who answered, for under an answer; nothing, if that was the Tiiny. DRAFT words. */
export function byline(by: string): string | null {
  if (!by || by === 'tiiny') return null;
  return by === 'phone' ? 'Answered by this iPhone' : `Answered by ${by}, not your Tiiny`;
}

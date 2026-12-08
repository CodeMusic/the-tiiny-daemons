import { trouble } from '../store/db';
import { TROUBLE } from '../store/open';
import { Notice, Page, Title } from './parts';

/** All there is of the app, when what it keeps can't be opened. */
export function CantOpen() {
  const { title, what } = TROUBLE[trouble ?? 'unopened'];
  return (
    <Page>
      <Title>Tiiny Daemons</Title>
      <Notice title={title}>{what}</Notice>
    </Page>
  );
}

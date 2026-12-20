import preview from '../../../.storybook/preview';
import { Section } from '../Section';
import { Surface } from '../Surface';
import { Page } from './Page';

const meta = preview.meta({
  title: 'Primitives/Page',
  component: Page,
});

const SHELL =
  'jb:min-h-screen jb:bg-surface-shell jb:font-sans jb:text-text-primary';

function PageBody() {
  return (
    <>
      <Section
        level="page"
        title="Roles"
        count={27}
        description="Remote and hybrid design roles, worldwide with a Europe focus."
      />
      <Surface tone="well" className="jb:mt-(--jb-stack-block) jb:p-(--jb-inset-card)">
        <p className="jb:m-[0px] jb:text-ui jb:text-text-secondary">
          The body is a raised panel. The gutter is 20 px, and 16 px below 760 px.
        </p>
      </Surface>
    </>
  );
}

export const Full = meta.story({
  render: () => (
    <div className={SHELL}>
      <Page width="full">
        <PageBody />
      </Page>
    </div>
  ),
});

export const Reading = meta.story({
  render: () => (
    <div className={SHELL}>
      <Page width="reading">
        <PageBody />
      </Page>
    </div>
  ),
});

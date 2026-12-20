import preview from '../../../.storybook/preview';
import { TextLink } from './TextLink';

const meta = preview.meta({
  title: 'Primitives/TextLink',
  component: TextLink,
});

export const Default = meta.story({
  render: () => (
    <div className="jb:min-h-screen jb:bg-surface-shell jb:p-24 jb:font-sans jb:text-text-primary">
      <div className="jb:flex jb:flex-col jb:gap-24">
        <section className="jb:rounded-card jb:border jb:border-border-hairline jb:bg-surface-panel jb:p-24">
          <h2 className="jb:mb-8 jb:text-page-title jb:font-medium">TextLink</h2>
          <p className="jb:mb-16 jb:text-ui jb:text-text-secondary">
            Inline links in primary text, underlined. The outward variant adds the ↗ icon,
            opens in a new tab and adds rel noopener noreferrer.
          </p>
          <div className="jb:flex jb:flex-col jb:gap-12">
            <div className="jb:flex jb:items-center jb:gap-16">
              <code className="jb:w-(--jb-col-lg) jb:text-xs jb:font-medium">inline</code>
              <p className="jb:m-[0px] jb:text-ui">
                Read the <TextLink href="#website">company website</TextLink> or{' '}
                <TextLink href="#all-roles">see all roles</TextLink>.
              </p>
            </div>
            <div className="jb:flex jb:items-center jb:gap-16 jb:border-t jb:border-border-hairline jb:pt-12">
              <code className="jb:w-(--jb-col-lg) jb:text-xs jb:font-medium">leaves</code>
              <p className="jb:m-[0px] jb:text-ui">
                Also in Amsterdam{' '}
                <TextLink href="https://example.com/amsterdam" leaves>
                  open
                </TextLink>{' '}
                · Reviews on{' '}
                <TextLink href="https://example.com/glassdoor" leaves>
                  Glassdoor
                </TextLink>
              </p>
            </div>
          </div>
        </section>
        <section className="jb:flex jb:flex-wrap jb:items-center jb:gap-16">
          <span className="jb:text-xs jb:text-text-secondary">On the ground:</span>
          <p className="jb:m-[0px] jb:text-ui">
            <TextLink href="https://example.com" leaves>
              Also in Amsterdam
            </TextLink>
            {' · '}
            <TextLink href="#website">website</TextLink>
          </p>
        </section>
      </div>
    </div>
  ),
});

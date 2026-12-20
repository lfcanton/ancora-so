import preview from '../../../.storybook/preview';
import { Tabs } from './Tabs';

const meta = preview.meta({
  title: 'Primitives/Tabs',
  component: Tabs,
});

export const Default = meta.story({
  render: () => (
    <div className="jb:min-h-screen jb:bg-surface-shell jb:p-24 jb:font-sans jb:text-text-primary">
      <div className="jb:flex jb:flex-col jb:gap-24">
        <section className="jb:flex jb:flex-col jb:gap-16">
          <h2 className="jb:text-page-title jb:font-medium">Tabs on the ground</h2>
          <p className="jb:text-ui jb:text-text-secondary">
            Links in a nav: the current tab is selected on the ground (surface-chosen with
            a border-hairline ring); the rest are ghost pills. Hover and focus work on
            every tab.
          </p>
          <div className="jb:flex jb:flex-wrap jb:items-center jb:gap-16">
            <Tabs
              label="Primary"
              items={[
                { label: 'Roles', active: true, link: '#roles', count: 27 },
                { label: 'Companies', active: false, link: '#companies', count: 12 },
                { label: 'About', active: false, link: '#about' },
              ]}
            />
          </div>
          <div className="jb:flex jb:flex-wrap jb:items-center jb:gap-16">
            <Tabs
              label="Companies current"
              items={[
                { label: 'Roles', active: false, link: '#roles' },
                { label: 'Companies', active: true, link: '#companies' },
                { label: 'About', active: false, link: '#about' },
              ]}
            />
          </div>
        </section>
        <section className="jb:rounded-card jb:border jb:border-border-hairline jb:bg-surface-panel jb:p-24">
          <h2 className="jb:mb-8 jb:text-page-title jb:font-medium">Tabs in a panel</h2>
          <Tabs
            label="Panel tabs"
            items={[
              { label: 'Roles', active: true, link: '#roles', count: 27 },
              { label: 'Companies', active: false, link: '#companies', count: 0 },
              { label: 'About', active: false, link: '#about' },
            ]}
          />
        </section>
      </div>
    </div>
  ),
});

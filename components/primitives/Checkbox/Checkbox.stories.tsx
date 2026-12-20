import preview from '../../../.storybook/preview';
import { Checkbox } from './Checkbox';

const meta = preview.meta({
  title: 'Primitives/Checkbox',
  component: Checkbox,
});

export const Default = meta.story({
  render: () => (
    <div className="jb:min-h-screen jb:bg-surface-shell jb:p-24 jb:font-sans jb:text-text-primary">
      <div className="jb:flex jb:flex-col jb:gap-24">
        <section className="jb:rounded-card jb:border jb:border-border-hairline jb:bg-surface-panel jb:p-24">
          <h2 className="jb:mb-8 jb:text-page-title jb:font-medium">Checkbox</h2>
          <p className="jb:mb-16 jb:text-ui jb:text-text-secondary">
            14 px box with a 1 px border, neutral when on (primary fill with a
            primary-foreground check), a dash when indeterminate, and a visible focus ring
            on the box. The whole label is clickable.
          </p>
          <div className="jb:flex jb:flex-col jb:gap-16">
            <div className="jb:flex jb:items-center jb:gap-24">
              <code className="jb:w-(--jb-col-sm) jb:text-xs jb:font-medium">off</code>
              <Checkbox label="Off" />
            </div>
            <div className="jb:flex jb:items-center jb:gap-24 jb:border-t jb:border-border-hairline jb:pt-16">
              <code className="jb:w-(--jb-col-sm) jb:text-xs jb:font-medium">on</code>
              <Checkbox label="On" defaultChecked />
            </div>
            <div className="jb:flex jb:items-center jb:gap-24 jb:border-t jb:border-border-hairline jb:pt-16">
              <code className="jb:w-(--jb-col-sm) jb:text-xs jb:font-medium">
                indeterminate
              </code>
              <Checkbox label="Indeterminate" indeterminate />
            </div>
            <div className="jb:flex jb:items-center jb:gap-24 jb:border-t jb:border-border-hairline jb:pt-16">
              <code className="jb:w-(--jb-col-sm) jb:text-xs jb:font-medium">focus</code>
              <Checkbox label="Focus" defaultChecked data-state="focus" />
            </div>
            <div className="jb:flex jb:items-center jb:gap-24 jb:border-t jb:border-border-hairline jb:pt-16">
              <code className="jb:w-(--jb-col-sm) jb:text-xs jb:font-medium">disabled</code>
              <Checkbox label="Disabled off" disabled />
              <Checkbox label="Disabled on" defaultChecked disabled />
            </div>
          </div>
        </section>
        <section className="jb:flex jb:items-center jb:gap-24">
          <span className="jb:text-xs jb:text-text-secondary">No label:</span>
          <Checkbox aria-label="Standalone checkbox" />
          <Checkbox aria-label="Standalone checked checkbox" defaultChecked />
        </section>
      </div>
    </div>
  ),
});

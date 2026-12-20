import preview from '../../../.storybook/preview';
import { Count } from './Count';

const meta = preview.meta({
  title: 'Primitives/Count',
  component: Count,
});

export const Default = meta.story({
  render: () => (
    <div className="jb:min-h-screen jb:bg-surface-shell jb:p-24 jb:font-sans jb:text-text-primary">
      <div className="jb:flex jb:flex-col jb:gap-24">
        <section className="jb:rounded-card jb:border jb:border-border-hairline jb:bg-surface-panel jb:p-24">
          <h2 className="jb:mb-8 jb:text-page-title jb:font-medium">Count</h2>
          <p className="jb:mb-16 jb:text-ui jb:text-text-secondary">
            Numbers use tabular figures and text-tertiary. The dot form carries an optional
            screen-reader label.
          </p>
          <div className="jb:flex jb:flex-col jb:gap-12">
            <div className="jb:flex jb:items-center jb:gap-16">
              <code className="jb:w-(--jb-col-lg) jb:text-xs jb:font-medium">number</code>
              <span className="jb:flex jb:items-center jb:gap-16">
                <Count>0</Count>
                <Count>1</Count>
                <Count>12</Count>
                <Count>27</Count>
                <Count>1,234</Count>
              </span>
            </div>
            <div className="jb:flex jb:items-center jb:gap-16 jb:border-t jb:border-border-hairline jb:pt-12">
              <code className="jb:w-(--jb-col-lg) jb:text-xs jb:font-medium">
                number + label
              </code>
              <Count label="Roles">27</Count>
            </div>
            <div className="jb:flex jb:items-center jb:gap-16 jb:border-t jb:border-border-hairline jb:pt-12">
              <code className="jb:w-(--jb-col-lg) jb:text-xs jb:font-medium">dot</code>
              <span className="jb:flex jb:items-center jb:gap-16">
                <Count as="dot" />
                <Count as="dot" label="New" />
              </span>
            </div>
          </div>
        </section>
        <section className="jb:flex jb:items-center jb:gap-16">
          <span className="jb:text-xs jb:text-text-secondary">On the ground:</span>
          <Count>27</Count>
          <Count as="dot" label="New" />
        </section>
      </div>
    </div>
  ),
});

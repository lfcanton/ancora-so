import preview from '../../../.storybook/preview';
import { Tag, TAG_TONES, type TagTone } from './Tag';

const meta = preview.meta({
  title: 'Primitives/Tag',
  component: Tag,
});

const SAMPLES: Record<TagTone, string> = {
  default: 'Seen Dec 18',
  quiet: 'First seen',
  overdue: 'Posted 60+ days ago',
  moment: 'New',
};

export const Default = meta.story({
  render: () => (
    <div className="jb:min-h-screen jb:bg-surface-shell jb:p-24 jb:font-sans jb:text-text-primary">
      <div className="jb:flex jb:flex-col jb:gap-24">
        <section className="jb:rounded-card jb:border jb:border-border-hairline jb:bg-surface-panel jb:p-24">
          <h2 className="jb:mb-8 jb:text-page-title jb:font-medium">Tag</h2>
          <p className="jb:mb-16 jb:text-ui jb:text-text-secondary">
            Small meta text, 20 px high, no fill. Four tones: default, quiet, overdue with
            a status-amber dot, and moment in accent-moment.
          </p>
          <div className="jb:flex jb:flex-col jb:gap-12">
            {TAG_TONES.map((tone) => (
              <div
                key={tone}
                className="jb:flex jb:items-center jb:gap-16 jb:border-t jb:border-border-hairline jb:pt-12"
              >
                <code className="jb:w-(--jb-col-lg) jb:text-xs jb:font-medium">
                  {tone}
                </code>
                <Tag tone={tone}>{SAMPLES[tone]}</Tag>
              </div>
            ))}
          </div>
        </section>
        <section className="jb:flex jb:flex-wrap jb:items-center jb:gap-16">
          <span className="jb:text-xs jb:text-text-secondary">On the ground:</span>
          {TAG_TONES.map((tone) => (
            <Tag key={tone} tone={tone}>
              {SAMPLES[tone]}
            </Tag>
          ))}
        </section>
      </div>
    </div>
  ),
});

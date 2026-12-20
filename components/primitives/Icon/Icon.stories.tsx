import preview from '../../../.storybook/preview';
import { ICON_NAMES, ICON_SIZES, Icon } from './Icon';

const meta = preview.meta({
  title: 'Primitives/Icon',
  component: Icon,
  args: { name: 'search', size: 16 },
  argTypes: {
    name: { control: 'select', options: ICON_NAMES },
    size: { control: 'select', options: ICON_SIZES },
  },
});

export const Default = meta.story({});

export const AllIconsAndSizes = meta.story({
  render: () => (
    <div className="jb:bg-surface-panel jb:text-text-primary jb:p-8 jb:font-sans">
      <table className="jb:border-collapse">
        <thead>
          <tr>
            <th className="jb:text-left jb:text-xs jb:text-text-secondary jb:p-4">
              Icon
            </th>
            {ICON_SIZES.map((size) => (
              <th
                key={size}
                className="jb:text-left jb:text-xs jb:text-text-secondary jb:p-4"
              >
                {size} px
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {ICON_NAMES.map((name) => (
            <tr key={name}>
              <td className="jb:text-ui jb:p-4 jb:border-t jb:border-border-hairline">
                {name}
              </td>
              {ICON_SIZES.map((size) => (
                <td
                  key={size}
                  className="jb:align-middle jb:p-4 jb:border-t jb:border-border-hairline"
                >
                  <Icon name={name} size={size} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ),
});

export const Labelled = meta.story({
  args: { name: 'search', size: 16, label: 'Search roles' },
});

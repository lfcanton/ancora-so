import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { TextLink } from './TextLink';

describe('TextLink', () => {
  test('renders an inline underlined primary link', () => {
    const html = renderToStaticMarkup(
      <TextLink href="/roles">see all roles</TextLink>,
    );
    expect(html).toContain('<a ');
    expect(html).toContain('href="/roles"');
    expect(html).toContain('jb:text-link');
    expect(html).toContain('jb:underline');
    expect(html).toContain('see all roles');
    expect(html).not.toContain('target=');
    expect(html).not.toContain('<svg');
    expect(html).not.toContain('jb:sr-only');
    expect(html).not.toContain('(opens in a new tab)');
  });

  test('leaves adds the outward arrow, target and safe rel', () => {
    const html = renderToStaticMarkup(
      <TextLink href="https://example.com" leaves>
        Also in Amsterdam
      </TextLink>,
    );
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('Also in Amsterdam');
    expect(html).toContain('jb:sr-only');
    expect(html).toContain('(opens in a new tab)');
    expect(html).toContain('<svg');
    expect(html).toContain('width="12"');
    expect(html).toContain('height="12"');
  });

  test('keeps existing rel tokens when leaves is set', () => {
    const html = renderToStaticMarkup(
      <TextLink href="https://example.com" leaves rel="external">
        Glassdoor
      </TextLink>,
    );
    expect(html).toContain('rel="external noopener noreferrer"');
  });
});

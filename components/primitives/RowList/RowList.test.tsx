// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test } from 'vitest';
import { Row } from '../Row';
import { RowList } from './RowList';

afterEach(() => {
  cleanup();
});

describe('RowList', () => {
  test('renders a list and list items by default', () => {
    render(
      <RowList in="panel">
        <Row title="One" />
        <Row title="Two" />
      </RowList>,
    );
    expect(screen.getByRole('list')).toBeTruthy();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });

  test('accepts a role override for a table or grid later', () => {
    render(
      <RowList role="grid">
        <Row title="One" />
        <Row title="Two" />
      </RowList>,
    );
    expect(screen.getByRole('grid')).toBeTruthy();
    expect(screen.getAllByRole('row')).toHaveLength(2);
  });

  test('group=key builds a Section header per key with its count', () => {
    render(
      <RowList
        in="panel"
        group="key"
        groups={[
          {
            key: 'unreachable',
            label: 'Unreachable',
            count: 2,
            items: (
              <>
                <Row title="Atlas Forge" />
                <Row title="Bluebird Labs" />
              </>
            ),
          },
          {
            key: 'checking',
            label: 'Checking',
            count: 1,
            items: <Row title="Cinder Health" />,
          },
          {
            key: 'checked',
            label: 'Checked',
            count: 12,
            items: <Row title="Dovetail Works" />,
          },
        ]}
      />,
    );
    expect(screen.getByRole('heading', { level: 2, name: /Unreachable.*2/ })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: /Checking.*1/ })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: /Checked.*12/ })).toBeTruthy();
    expect(document.querySelectorAll('[data-row-group]')).toHaveLength(3);
    expect(document.querySelectorAll('[data-row-group-list]')).toHaveLength(3);
  });
});

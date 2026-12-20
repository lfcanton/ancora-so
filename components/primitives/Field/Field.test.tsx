// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { Field } from './Field';

afterEach(() => {
  cleanup();
});

describe('Field', () => {
  test('wires Label htmlFor, Hint and Error ids, aria-describedby and aria-invalid', () => {
    render(
      <Field
        as="inline"
        label="Careers page"
        hint="Paste the URL"
        error="That doesn't look like a web address."
        defaultValue="jobs.acme"
      />,
    );
    const input = screen.getByLabelText('Careers page') as HTMLInputElement;
    const label = screen.getByText('Careers page');
    const hint = screen.getByText('Paste the URL');
    const error = screen.getByText("That doesn't look like a web address.");

    expect(label.tagName.toLowerCase()).toBe('label');
    expect(label.getAttribute('for')).toBe(input.id);
    expect(input.id).toBeTruthy();
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const describedBy = (input.getAttribute('aria-describedby') ?? '').split(' ');
    expect(describedBy).toContain(hint.id);
    expect(describedBy).toContain(error.id);
    expect(error.id).toBe(`${input.id}-error`);
    expect(hint.id).toBe(`${input.id}-hint`);
  });

  test('omits aria-invalid and the error id when there is no error', () => {
    render(<Field as="inline" label="Careers page" hint="Paste the URL" />);
    const input = screen.getByLabelText('Careers page');
    const hint = screen.getByText('Paste the URL');
    expect(input.getAttribute('aria-invalid')).toBeNull();
    expect(input.getAttribute('aria-describedby')).toBe(hint.id);
  });

  test('wires the select trigger: htmlFor, aria-expanded, hint and error without aria-haspopup', () => {
    render(
      <Field
        as="select"
        label="Country"
        value="Germany"
        hint="Pick one"
        error="Choose a country."
      />,
    );
    const trigger = screen.getByRole('button', { name: /Country Germany/ });
    const hint = screen.getByText('Pick one');
    const error = screen.getByText('Choose a country.');
    const label = document.querySelector('label');
    expect(label?.getAttribute('for')).toBe(trigger.id);
    expect(trigger.getAttribute('aria-haspopup')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.getAttribute('aria-invalid')).toBe('true');
    const describedBy = (trigger.getAttribute('aria-describedby') ?? '').split(' ');
    expect(describedBy).toContain(hint.id);
    expect(describedBy).toContain(error.id);
    expect(trigger.textContent).toContain('Germany');
    expect(trigger.querySelector('svg')).not.toBeNull();
  });

  test('passthrough aria-expanded true matches the Menu state', () => {
    render(
      <Field as="select" label="Country" value="Germany" aria-expanded={true} />,
    );
    const trigger = screen.getByRole('button', { name: /Country Germany/ });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
  });

  test('inline search is a pill on fill-soft with a clear button only when it has text', async () => {
    const user = userEvent.setup();
    render(
      <Field
        as="inline"
        type="search"
        label="Search roles"
        lead={<span data-testid="search-lead" />}
        placeholder="Search or describe a role…"
      />,
    );
    const input = screen.getByRole('searchbox', { name: 'Search roles' }) as HTMLInputElement;
    const control = input.closest('[data-field-control]') as HTMLElement;
    expect(control.className).toContain('jb:rounded-pill');
    expect(control.className).toContain('jb:bg-surface-well');
    expect(control.className).toContain('jb:h-(--jb-control-height-large)');
    expect(screen.getByTestId('search-lead')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();

    await user.type(input, 'Design');
    expect(input.value).toBe('Design');
    const clear = screen.getByRole('button', { name: 'Clear' });
    await user.click(clear);

    expect(input.value).toBe('');
    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();
    expect(document.activeElement).toBe(input);
  });

  test('inline text is not a search field and never shows the clear button', async () => {
    const user = userEvent.setup();
    render(
      <Field as="inline" label="Careers page" defaultValue="https://jobs.example.com" />,
    );
    const input = screen.getByLabelText('Careers page') as HTMLInputElement;
    const control = input.closest('[data-field-control]') as HTMLElement;
    expect(input.type).toBe('text');
    expect(control.className).toContain('jb:border-border-field');
    expect(control.className).toContain('jb:rounded-pill');
    expect(control.className).toContain('jb:h-(--jb-control-height-large)');
    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();

    await user.clear(input);
    await user.type(input, 'jobs.example.com');
    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();
  });

  test('size sm uses 28 (control-height) and size md uses 36 (control-height-large)', () => {
    render(
      <>
        <Field as="inline" size="md" label="Md text" />
        <Field as="inline" size="sm" label="Sm text" />
        <Field as="inline" type="search" size="md" label="Md search" />
        <Field as="inline" type="search" size="sm" label="Sm search" />
        <Field as="select" size="md" label="Md select" placeholder="Any" />
        <Field as="select" size="sm" label="Sm select" placeholder="Any" />
      </>,
    );
    const controls = Array.from(
      document.querySelectorAll<HTMLElement>('[data-field-control]'),
    );
    expect(controls).toHaveLength(6);
    expect(controls[0].className).toContain('jb:h-(--jb-control-height-large)');
    expect(controls[1].className).toContain('jb:h-(--jb-control-height)');
    expect(controls[2].className).toContain('jb:h-(--jb-control-height-large)');
    expect(controls[3].className).toContain('jb:h-(--jb-control-height)');
    expect(controls[4].className).toContain('jb:h-(--jb-control-height-large)');
    expect(controls[5].className).toContain('jb:h-(--jb-control-height)');
  });

  test('disabled and error apply their looks and native attributes', () => {
    render(
      <>
        <Field as="inline" label="Disabled" disabled />
        <Field as="inline" type="search" label="Disabled search" disabled />
        <Field as="inline" label="Error" error="Broken" />
        <Field as="select" label="Select disabled" placeholder="Any" disabled />
        <Field as="select" label="Select error" value="Germany" error="Broken" />
      </>,
    );
    const disabledInput = screen.getByLabelText('Disabled') as HTMLInputElement;
    expect(disabledInput.disabled).toBe(true);
    const disabledControl = disabledInput.closest('[data-field-control]') as HTMLElement;
    expect(disabledControl.className).toContain('jb:opacity-56');
    expect(disabledControl.className).not.toMatch(/jb:(?:[a-z-]+:)*hover:/);
    expect(disabledControl.className).not.toContain('data-[state=hover]');

    const disabledSearch = screen.getByLabelText('Disabled search') as HTMLInputElement;
    const disabledSearchControl = disabledSearch.closest(
      '[data-field-control]',
    ) as HTMLElement;
    expect(disabledSearchControl.className).toContain('jb:opacity-56');
    expect(disabledSearchControl.className).not.toMatch(/jb:(?:[a-z-]+:)*hover:/);
    expect(disabledSearchControl.className).not.toContain('data-[state=hover]');

    const errorInput = screen.getByLabelText('Error') as HTMLInputElement;
    expect(errorInput.getAttribute('aria-invalid')).toBe('true');
    expect(
      (errorInput.closest('[data-field-control]') as HTMLElement).className,
    ).toContain('jb:border-text-destructive');

    const selectDisabled = screen.getByRole('button', { name: /Select disabled/ });
    expect((selectDisabled as HTMLButtonElement).disabled).toBe(true);
    expect(selectDisabled.className).toContain('jb:disabled:opacity-56');
    expect(selectDisabled.className).not.toMatch(/jb:(?:[a-z-]+:)*hover:/);
    expect(selectDisabled.className).not.toContain('data-[state=hover]');

    const selectError = screen.getByRole('button', { name: /Select error/ });
    expect(selectError.className).toContain('jb:ring-text-destructive');
  });

  test('exposes the Label, Hint and Error parts', () => {
    expect(typeof Field.Label).toBe('function');
    expect(typeof Field.Hint).toBe('function');
    expect(typeof Field.Error).toBe('function');
  });

  test('clicking Clear does not fire the input blur-commit and invokes onClear/onValueChange', async () => {
    const user = userEvent.setup();
    const onBlur = vi.fn();
    const onClear = vi.fn();
    const onValueChange = vi.fn();
    render(
      <Field
        as="inline"
        type="search"
        label="Search roles"
        defaultValue="Design"
        onBlur={onBlur}
        onClear={onClear}
        onValueChange={onValueChange}
      />,
    );
    const input = screen.getByRole('searchbox', { name: 'Search roles' }) as HTMLInputElement;
    await user.click(input);
    expect(document.activeElement).toBe(input);
    await user.click(screen.getByRole('button', { name: 'Clear' }));

    expect(onBlur).not.toHaveBeenCalled();
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(onClear).toHaveBeenCalledWith('');
    expect(onValueChange).toHaveBeenLastCalledWith('');
    expect(input.value).toBe('');
    expect(document.activeElement).toBe(input);
  });

  test('Tab then Enter on Clear does not fire the input blur-commit', async () => {
    const user = userEvent.setup();
    const onBlur = vi.fn();
    const onClear = vi.fn();
    render(
      <Field
        as="inline"
        type="search"
        label="Search roles"
        defaultValue="Design"
        onBlur={onBlur}
        onClear={onClear}
      />,
    );
    const input = screen.getByRole('searchbox', { name: 'Search roles' }) as HTMLInputElement;
    await user.click(input);
    await user.tab();
    const clear = screen.getByRole('button', { name: 'Clear' });
    expect(document.activeElement).toBe(clear);
    expect(onBlur).not.toHaveBeenCalled();

    await user.keyboard('{Enter}');
    expect(onBlur).not.toHaveBeenCalled();
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(input.value).toBe('');
    expect(document.activeElement).toBe(input);
  });

  test('Tab from the input to Clear fires no blur, then Tab from Clear to outside fires one blur with the current value', async () => {
    const user = userEvent.setup();
    const onBlur = vi.fn();
    render(
      <>
        <Field
          as="inline"
          type="search"
          label="Search roles"
          defaultValue="Design"
          onBlur={onBlur}
        />
        <button type="button">Outside</button>
      </>,
    );
    const input = screen.getByRole('searchbox', { name: 'Search roles' }) as HTMLInputElement;
    const outside = screen.getByRole('button', { name: 'Outside' });
    await user.click(input);
    await user.tab();
    const clear = screen.getByRole('button', { name: 'Clear' });
    expect(document.activeElement).toBe(clear);
    expect(onBlur).not.toHaveBeenCalled();

    await user.tab();
    expect(document.activeElement).toBe(outside);
    expect(onBlur).toHaveBeenCalledTimes(1);
    const event = onBlur.mock.calls[0][0] as {
      target: HTMLInputElement;
      currentTarget: HTMLInputElement;
    };
    expect(event.target).toBe(input);
    expect(event.currentTarget).toBe(input);
    expect(event.target.value).toBe('Design');
  });

  test('moving focus from the search input straight to an outside control reports one blur with the current value', async () => {
    const user = userEvent.setup();
    const onBlur = vi.fn();
    render(
      <>
        <Field
          as="inline"
          type="search"
          label="Search roles"
          defaultValue="Design"
          onBlur={onBlur}
        />
        <button type="button">Outside</button>
      </>,
    );
    const input = screen.getByRole('searchbox', { name: 'Search roles' }) as HTMLInputElement;
    expect(screen.getByRole('button', { name: 'Clear' })).toBeTruthy();
    await user.click(input);
    await user.click(screen.getByRole('button', { name: 'Outside' }));

    expect(onBlur).toHaveBeenCalledTimes(1);
    const event = onBlur.mock.calls[0][0] as { target: HTMLInputElement };
    expect(event.target).toBe(input);
    expect(event.target.value).toBe('Design');
  });

  test('a real blur outside the compound control still fires the input blur-commit', async () => {
    const user = userEvent.setup();
    const onBlur = vi.fn();
    render(
      <>
        <Field
          as="inline"
          label="Careers page"
          defaultValue="https://jobs.example.com"
          onBlur={onBlur}
        />
        <button type="button">Outside</button>
      </>,
    );
    const input = screen.getByLabelText('Careers page') as HTMLInputElement;
    await user.click(input);
    await user.click(screen.getByRole('button', { name: 'Outside' }));

    expect(onBlur).toHaveBeenCalledTimes(1);
    expect((onBlur.mock.calls[0][0].target as HTMLInputElement).value).toBe(
      'https://jobs.example.com',
    );
  });

  test('an uncontrolled Field honours form.reset() and reports the default value (backlog 41)', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(
      <form>
        <Field
          as="inline"
          label="Careers page"
          defaultValue="https://jobs.example.com"
          onValueChange={onValueChange}
        />
        <button type="reset">Reset form</button>
      </form>,
    );
    const input = screen.getByLabelText('Careers page') as HTMLInputElement;
    expect(input.value).toBe('https://jobs.example.com');
    await user.clear(input);
    await user.type(input, 'https://other.example');
    expect(input.value).toBe('https://other.example');
    onValueChange.mockClear();
    await user.click(screen.getByRole('button', { name: 'Reset form' }));
    await waitFor(() => expect(input.value).toBe('https://jobs.example.com'));
    expect(onValueChange).toHaveBeenLastCalledWith('https://jobs.example.com');
  });
});

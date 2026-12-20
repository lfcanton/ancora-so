import { useState, type ReactNode } from 'react';
import preview from '../../../.storybook/preview';
import {
  SuggestForm,
  SUGGEST_URL_INVALID,
  type SuggestFormStatus,
  type SuggestFormValues,
} from './SuggestForm';

const meta = preview.meta({
  title: 'Product/SuggestForm',
  component: SuggestForm,
});

const SHELL =
  'jb:min-h-screen jb:bg-surface-shell jb:font-sans jb:text-text-primary';
const PEEK_WIDTH = 'jb:mx-auto jb:w-[calc(420*1px)] jb:max-w-full jb:p-16';
const NARROW = 'jb:mx-auto jb:w-[calc(390*1px)] jb:max-w-full';

function FormFrame({ children }: { children: ReactNode }) {
  return (
    <div className={SHELL}>
      <div className={PEEK_WIDTH}>{children}</div>
    </div>
  );
}

function IdleDemo() {
  const [status, setStatus] = useState<SuggestFormStatus>('idle');
  const [submissions, setSubmissions] = useState(0);
  return (
    <>
      <SuggestForm
        status={status}
        onSubmit={() => {
          setSubmissions((count) => count + 1);
          setStatus('success');
        }}
        onCancel={() => {}}
        onDone={() => {}}
        onSuggestAnother={() => setStatus('idle')}
      />
      <output data-suggest-submissions="" className="jb:sr-only">
        {submissions}
      </output>
    </>
  );
}

export const Idle = meta.story({
  render: () => (
    <FormFrame>
      <IdleDemo />
    </FormFrame>
  ),
});

export const Invalid = meta.story({
  render: () => (
    <FormFrame>
      <SuggestForm
        status="idle"
        initialUrl="http://jobs.example.com"
        initialUrlError={SUGGEST_URL_INVALID}
        onSubmit={() => {}}
      />
    </FormFrame>
  ),
});

function HoneypotDemo() {
  const [status, setStatus] = useState<SuggestFormStatus>('idle');
  const [counts, setCounts] = useState({ submitted: 0, blocked: 0 });
  return (
    <>
      <SuggestForm
        status={status}
        initialUrl="https://jobs.example.com"
        initialNote="Bot-filled note"
        initialHoneypot="https://spam.example"
        onSubmit={(values: SuggestFormValues) => {
          if (values.honeypot.trim().length > 0) {
            setCounts((current) => ({ ...current, blocked: current.blocked + 1 }));
          } else {
            setCounts((current) => ({
              ...current,
              submitted: current.submitted + 1,
            }));
          }
          setStatus('success');
        }}
        onCancel={() => {}}
        onDone={() => {}}
        onSuggestAnother={() => setStatus('idle')}
      />
      <output data-suggest-counts="" className="jb:sr-only">
        {JSON.stringify(counts)}
      </output>
    </>
  );
}

export const HoneypotFilled = meta.story({
  render: () => (
    <FormFrame>
      <HoneypotDemo />
    </FormFrame>
  ),
});

export const Sending = meta.story({
  render: () => (
    <FormFrame>
      <SuggestForm
        status="sending"
        initialUrl="https://jobs.example.com"
        onSubmit={() => {}}
      />
    </FormFrame>
  ),
});

export const Success = meta.story({
  render: () => (
    <FormFrame>
      <SuggestForm
        status="success"
        onSubmit={() => {}}
        onCancel={() => {}}
        onDone={() => {}}
        onSuggestAnother={() => {}}
      />
    </FormFrame>
  ),
});

export const RateLimited = meta.story({
  render: () => (
    <FormFrame>
      <SuggestForm
        status="rate-limited"
        initialUrl="https://jobs.example.com"
        onSubmit={() => {}}
      />
    </FormFrame>
  ),
});

export const Error = meta.story({
  render: () => (
    <FormFrame>
      <SuggestForm
        status="error"
        initialUrl="https://jobs.example.com"
        onSubmit={() => {}}
      />
    </FormFrame>
  ),
});

export const Dark = meta.story({
  globals: { theme: 'dark' },
  render: () => (
    <FormFrame>
      <SuggestForm
        status="idle"
        initialUrl="https://jobs.example.com"
        onSubmit={() => {}}
      />
    </FormFrame>
  ),
});

export const Width390 = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={NARROW}>
        <SuggestForm
          status="idle"
          initialUrl="https://jobs.example.com"
          initialNote="They hire product designers in Lisbon."
          onSubmit={() => {}}
        />
      </div>
    </div>
  ),
});
